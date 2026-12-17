import type { Session } from "@supabase/supabase-js";

import { env } from "@/env";
import { toOpsError } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";

import type { AuthProvider, AuthState, Membership } from "./auth-provider";

/**
 * Supabase Auth for staff. Sign-in methods: Google (Workspace domain hint),
 * email one-time code, and password (development/E2E only).
 *
 * Authentication alone grants nothing: after every sign-in the provider calls
 * ops_me(), which binds a pre-provisioned staff row on first sign-in and
 * returns the user's memberships. No membership, no data (RLS).
 */
export class SupabaseAuthProvider implements AuthProvider {
  private state: AuthState = { status: "loading" };
  private readonly listeners = new Set<() => void>();
  private loadedFor: string | null = null;

  constructor(private readonly supabase: OpsSupabase) {
    supabase.auth.onAuthStateChange((event, session) => {
      // Never await inside this callback (supabase-js holds a lock): defer.
      setTimeout(() => void this.onSession(event, session), 0);
    });
  }

  getState = (): AuthState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  signInWithGoogle = async (): Promise<void> => {
    const { error } = await this.supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/login`,
        queryParams: env.VITE_STAFF_GOOGLE_DOMAIN
          ? { hd: env.VITE_STAFF_GOOGLE_DOMAIN, prompt: "select_account" }
          : { prompt: "select_account" },
      },
    });
    if (error) throw toOpsError(error);
  };

  sendEmailCode = async (email: string): Promise<void> => {
    const { error } = await this.supabase.auth.signInWithOtp({
      email,
      // Only provisioned staff should get an account; unknown emails get no code.
      options: { shouldCreateUser: false },
    });
    if (error) throw toOpsError(error);
  };

  verifyEmailCode = async (email: string, code: string): Promise<void> => {
    const { error } = await this.supabase.auth.verifyOtp({ email, token: code, type: "email" });
    if (error) throw toOpsError(error);
  };

  signInWithPassword = async (email: string, password: string): Promise<void> => {
    if (env.VITE_AUTH_PASSWORD !== "true") throw new Error("Password sign-in is disabled.");
    const { error } = await this.supabase.auth.signInWithPassword({ email, password });
    if (error) throw toOpsError(error);
  };

  signOut = async (event: "sign_out" | "idle_timeout" = "sign_out"): Promise<void> => {
    // Best effort: the session log must never block signing out.
    await this.supabase.rpc("ops_record_session", { p_event: event }).then(
      () => undefined,
      () => undefined,
    );
    await this.supabase.auth.signOut();
  };

  refresh = async (): Promise<void> => {
    const { data } = await this.supabase.auth.getSession();
    this.loadedFor = null;
    await this.onSession("TOKEN_REFRESHED", data.session);
  };

  private async onSession(event: string, session: Session | null): Promise<void> {
    if (!session) {
      this.loadedFor = null;
      this.set({ status: "signed_out" });
      return;
    }
    // Token refreshes keep the same user: no need to re-read memberships.
    if (this.loadedFor === session.user.id && event === "TOKEN_REFRESHED") return;
    this.loadedFor = session.user.id;
    try {
      const memberships = await this.loadMemberships();
      if (event === "SIGNED_IN" && memberships.length > 0) {
        // Session and device log (IP and browser are read from the request).
        void this.supabase.rpc("ops_record_session", { p_event: "sign_in" }).then(
          () => undefined,
          () => undefined,
        );
      }
      this.set({
        status: "signed_in",
        user: { id: session.user.id, email: session.user.email ?? "" },
        memberships,
      });
    } catch (error) {
      this.loadedFor = null;
      this.set({ status: "signed_out", error: toOpsError(error).message });
    }
  }

  private async loadMemberships(): Promise<Membership[]> {
    const { data, error } = await this.supabase.rpc("ops_me");
    if (error) throw toOpsError(error);
    return data.map((row) => ({
      staffId: row.staff_id,
      clientAccountId: row.client_account_id,
      accountSlug: row.account_slug,
      accountName: row.account_name,
      isSandbox: row.is_sandbox,
      roleId: row.role_id,
      roleKey: row.role_key,
      roleName: row.role_name,
      permissions: row.permissions,
      fullName: row.full_name,
      email: row.email,
      teamId: row.team_id,
      idleTimeoutMinutes: row.idle_timeout_minutes,
    }));
  }

  private set(next: AuthState): void {
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}
