/** One staff membership: the signed-in user's role in one client account (from ops_me). */
export interface Membership {
  staffId: string;
  clientAccountId: string;
  accountSlug: string;
  accountName: string;
  isSandbox: boolean;
  roleId: string;
  /** System role key (e.g. shipper_agent) or a custom role key. */
  roleKey: string;
  roleName: string;
  /** module.action keys this role grants (from role_permissions). */
  permissions: readonly string[];
  fullName: string;
  email: string;
  teamId: string | null;
  /** Sign out after this many minutes without input (account setting). */
  idleTimeoutMinutes: number;
}

export type AuthState =
  | { status: "loading" }
  | { status: "signed_out"; error?: string }
  /** Signed in. `memberships` is empty when the user is not (or no longer) active staff. */
  | {
      status: "signed_in";
      user: { id: string; email: string };
      memberships: readonly Membership[];
    };

/**
 * Auth backend abstraction. The app only talks to this interface; the
 * Supabase implementation is the real one, the mock serves unit tests.
 *
 * Members are function-typed properties (not methods) because they are passed
 * around unbound — to useSyncExternalStore, event handlers. Implement them as
 * arrow functions.
 */
export interface AuthProvider {
  /** Synchronous snapshot, for useSyncExternalStore. Must return a stable reference. */
  getState: () => AuthState;
  subscribe: (listener: () => void) => () => void;
  /** Redirects to Google; returns when the redirect starts. */
  signInWithGoogle: () => Promise<void>;
  /** Sends a 6-digit code to the email. */
  sendEmailCode: (email: string) => Promise<void>;
  verifyEmailCode: (email: string, code: string) => Promise<void>;
  /** Development and E2E only (VITE_AUTH_PASSWORD). */
  signInWithPassword: (email: string, password: string) => Promise<void>;
  /** Records the session event (sign_out by default, or idle_timeout), then signs out. */
  signOut: (event?: "sign_out" | "idle_timeout") => Promise<void>;
  /** Re-reads memberships (after a role change, or to retry). */
  refresh: () => Promise<void>;
}
