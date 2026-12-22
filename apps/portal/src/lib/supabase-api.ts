import { createClient, FunctionsHttpError } from "@supabase/supabase-js";
import type { z } from "zod";

import { env } from "@/env";

import {
  type Booking,
  type BookingInput,
  BookingSchema,
  CatalogueSchema,
  MeSchema,
  type PortalApi,
  PortalError,
  PriceSchema,
  type Route,
} from "./api";

/**
 * The browser's Supabase client. It holds only the PUBLISHABLE key: every call
 * runs as the signed-in customer, and the portal_* functions decide what they
 * may see. Prices and bookings go through the portal-booking Edge Function, so
 * the fare is worked out on the server, never sent by the browser.
 */
function createPortalSupabase() {
  return createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: "tb.portal.auth",
    },
    global: {
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (!headers.has("x-request-id")) headers.set("x-request-id", crypto.randomUUID());
        return fetch(input, { ...init, headers });
      },
    },
  });
}

const AUTH_MESSAGES: Record<string, string> = {
  otp_expired: "That code has expired or is wrong. Ask for a new one.",
  over_sms_send_rate_limit: "Too many codes sent. Wait a minute and try again.",
  over_request_rate_limit: "Too many tries. Wait a few minutes and try again.",
  captcha_failed: "The bot check failed. Reload the page and try again.",
  sms_send_failed: "We could not send the SMS. Check the number and try again.",
  phone_provider_disabled: "Mobile sign-in is not switched on yet. Call us to book.",
};

function authError(error: { message: string; code?: string | undefined }): PortalError {
  const code = error.code ?? null;
  return new PortalError((code && AUTH_MESSAGES[code]) || error.message, code);
}

export type PortalSupabase = ReturnType<typeof createPortalSupabase>;

/** The database's answer, untyped: the portal_* functions are not in the generated types. */
interface RpcResult {
  data: unknown;
  error: { message: string; hint?: string | null } | null;
}

export function createSupabaseApi(client: PortalSupabase = createPortalSupabase()): PortalApi {
  async function call(name: string, args?: Record<string, unknown>): Promise<unknown> {
    const { data, error } = (await client.rpc(name, args)) as RpcResult;
    if (error) throw new PortalError(error.message, error.hint || null);
    return data;
  }
  const rpc = async <T>(name: string, schema: z.ZodType<T>, args?: Record<string, unknown>) =>
    schema.parse(await call(name, args));

  async function invoke(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { data, error } = (await client.functions.invoke("portal-booking", { body })) as {
      data: Record<string, unknown> | null;
      error: unknown;
    };
    if (error) {
      if (error instanceof FunctionsHttpError) {
        const payload = (await (error.context as Response).json().catch(() => null)) as {
          error?: string;
          code?: string | null;
        } | null;
        throw new PortalError(payload?.error ?? "Something went wrong. Try again.", payload?.code);
      }
      throw new PortalError("We could not reach TruckBuck. Check your connection and try again.");
    }
    return data ?? {};
  }

  const parseBooking = (data: unknown): Booking => BookingSchema.parse(data);

  return {
    async isSignedIn() {
      const { data } = await client.auth.getSession();
      return data.session !== null;
    },
    onSignOut(listener) {
      const { data } = client.auth.onAuthStateChange((event) => {
        if (event === "SIGNED_OUT") listener();
      });
      return () => data.subscription.unsubscribe();
    },
    async sendOtp(phone, captchaToken) {
      const { error } = await client.auth.signInWithOtp({
        phone,
        options: { channel: "sms", ...(captchaToken ? { captchaToken } : {}) },
      });
      if (error) throw authError(error);
    },
    async verifyOtp(phone, token) {
      const { error } = await client.auth.verifyOtp({ phone, token, type: "sms" });
      if (error) throw authError(error);
    },
    async signOut() {
      await client.auth.signOut();
    },
    me: () => rpc("portal_me", MeSchema),
    async signUp({ fullName, role }) {
      const consents = [
        { kind: "terms", granted: true, version: env.VITE_TERMS_VERSION },
        { kind: "privacy", granted: true, version: env.VITE_TERMS_VERSION },
      ];
      const { error } = (await client.rpc("mobile_complete_sign_up", {
        p_full_name: fullName,
        p_role: role,
        p_consents: consents,
        p_language: "en",
      })) as RpcResult;
      // Signed up already (another tab, or the mobile app): carry on.
      if (error && error.message !== "already_signed_up") {
        throw new PortalError(
          error.message === "invalid_name" ? "Enter your full name" : error.message,
          error.message,
        );
      }
    },
    registerCompany: ({ company, city, gstin }) =>
      rpc("portal_register_shipper", MeSchema, {
        p_company: company,
        p_city: city,
        p_gstin: gstin || null,
      }),
    catalogue: () => rpc("portal_catalogue", CatalogueSchema),
    async price(route: Route) {
      const data = await invoke({ action: "price", ...route });
      return PriceSchema.parse(data.price);
    },
    async createBooking(route: Route, booking: BookingInput) {
      const data = await invoke({ action: "create", ...route, booking });
      return { ref: String(data.ref) };
    },
    async bookings() {
      const data = await call("portal_bookings", { p_limit: 50, p_offset: 0 });
      return (data as unknown[]).map(parseBooking);
    },
    booking: (ref) => rpc("portal_booking", BookingSchema, { p_ref: ref }),
    cancelBooking: (ref, reason) =>
      rpc("portal_cancel_booking", BookingSchema, { p_ref: ref, p_reason: reason }),
    answerTruckCheck: (ref, ok, note) =>
      rpc("portal_answer_truck_check", BookingSchema, {
        p_ref: ref,
        p_ok: ok,
        p_note: note ?? null,
      }),
  };
}
