import { createClient, FunctionsHttpError } from "@supabase/supabase-js";
import type { z } from "zod";

import { env } from "@/env";

import {
  AccountSchema,
  type Booking,
  type BookingInput,
  BookingMoneySchema,
  BookingSchema,
  CatalogueSchema,
  HelpTicketSchema,
  InviteSchema,
  MeSchema,
  PaymentOrderSchema,
  type PortalApi,
  PortalError,
  PriceSchema,
  type Route,
  TeamSchema,
  TripSchema,
  VirtualAccountSchema,
} from "./api";
import { createOwnerApi } from "./supabase-owner-api";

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

  async function invoke(
    body: Record<string, unknown>,
    fn: "portal-booking" | "trip-documents" | "payments" | "invoice-pdf" = "portal-booking",
  ): Promise<Record<string, unknown>> {
    const { data, error } = (await client.functions.invoke(fn, { body })) as {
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
      throw new PortalError("We could not reach Truck Buck. Check your connection and try again.");
    }
    return data ?? {};
  }

  const parseBooking = (data: unknown): Booking => BookingSchema.parse(data);

  return {
    ...createOwnerApi({
      client,
      call,
      rpc,
      documents: (body) => invoke(body, "trip-documents"),
    }),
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
    async saveDevice({ endpoint, p256dh, auth }) {
      await call("portal_save_device", { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth });
    },
    async removeDevice(endpoint) {
      await call("portal_remove_device", { p_endpoint: endpoint });
    },
    async hasDevice(endpoint) {
      return (await call("portal_has_device", { p_endpoint: endpoint })) === true;
    },
    async reportProblem(message, page) {
      await call("portal_report_problem", {
        p_message: message,
        p_page: page,
        p_device: navigator.userAgent,
      });
    },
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
    async addRole(role) {
      const { error } = (await client.rpc("mobile_add_role", { p_role: role })) as RpcResult;
      if (error) throw new PortalError("We could not update your account. Try again.");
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
    cancelBooking: (ref, reason, expectedChargePaise) =>
      rpc("portal_cancel_booking", BookingSchema, {
        p_ref: ref,
        p_reason: reason,
        p_expected_charge_paise: expectedChargePaise ?? null,
      }),
    answerTruckCheck: (ref, ok, note) =>
      rpc("portal_answer_truck_check", BookingSchema, {
        p_ref: ref,
        p_ok: ok,
        p_note: note ?? null,
      }),
    trip: (ref) => rpc("portal_trip", TripSchema, { p_ref: ref }),
    async shareLink(ref) {
      const data = (await call("portal_share_link", { p_ref: ref })) as {
        url: string;
        expires_at: string;
      };
      return { url: String(data.url), expires_at: String(data.expires_at) };
    },
    openHelp: (ref, topic, message) =>
      rpc("portal_open_help", HelpTicketSchema, { p_ref: ref, p_topic: topic, p_message: message }),
    async saveEwayBill(ref, { number, validUntil, file }) {
      let path: string | null = null;
      if (file) {
        // The server names the file inside this booking's folder and signs a
        // one-time upload; the browser never chooses where it goes.
        const upload = await invoke(
          { action: "eway_upload", ref, mime: file.type },
          "trip-documents",
        );
        path = String(upload.path);
        const { error } = await client.storage
          .from("trip-documents")
          .uploadToSignedUrl(path, String(upload.token), file, { contentType: file.type });
        if (error) throw new PortalError("The file did not upload. Try again.", "upload_failed");
      }
      return rpc("portal_save_eway_bill", TripSchema, {
        p_ref: ref,
        p_number: number,
        p_valid_until: validUntil || null,
        p_path: path,
      });
    },
    async documentUrl(ref, document) {
      const data =
        document.kind === "lr_pdf"
          ? await invoke({ action: "lr_pdf", ref }, "trip-documents")
          : await invoke(
              {
                action: "file",
                ref,
                kind: document.kind,
                ...("id" in document ? { id: document.id } : {}),
              },
              "trip-documents",
            );
      if (typeof data.url !== "string")
        throw new PortalError("The file could not be opened. Try again.");
      return data.url;
    },
    account: () => rpc("portal_account", AccountSchema),
    bookingMoney: (ref) => rpc("portal_booking_money", BookingMoneySchema, { p_ref: ref }),
    async virtualAccount() {
      const data = (await call("portal_virtual_account")) as { available?: boolean };
      return data.available ? VirtualAccountSchema.parse(data) : null;
    },
    async createPaymentOrder(input) {
      const body =
        input.purpose === "invoices"
          ? { purpose: "invoices", invoice_ids: input.invoiceIds }
          : { purpose: input.purpose, booking_ref: input.bookingRef };
      return PaymentOrderSchema.parse(
        await invoke({ action: "create_order", ...body }, "payments"),
      );
    },
    paymentOrder: (ref) => rpc("portal_payment_order", PaymentOrderSchema, { p_ref: ref }),
    async finishTestPayment(ref, outcome) {
      await invoke({ action: "test_result", ref, outcome }, "payments");
    },
    async testBankTransfer(amountPaise) {
      await invoke({ action: "test_bank_transfer", amount_paise: amountPaise }, "payments");
    },
    async payFromWallet(invoiceIds) {
      const data = (await call("portal_pay_from_wallet", {
        p_invoice_ids: invoiceIds?.length ? invoiceIds : null,
      })) as { applied_paise: number };
      return { applied_paise: Number(data.applied_paise) };
    },
    async requestRefund({ amountPaise, holder, accountNumber, ifsc }) {
      const data = (await call("portal_request_refund", {
        p_amount_paise: amountPaise,
        p_holder: holder,
        p_account_number: accountNumber,
        p_ifsc: ifsc,
      })) as { ref: string; due_by: string };
      return { ref: String(data.ref), due_by: String(data.due_by) };
    },
    async cancelRefund(ref) {
      await call("portal_cancel_refund", { p_ref: ref });
    },
    async invoiceUrl(invoiceId) {
      // invoice-pdf checks, as the caller, that the invoice is this company's.
      const data = await invoke({ invoice_id: invoiceId }, "invoice-pdf");
      if (typeof data.url !== "string")
        throw new PortalError("The invoice could not be opened. Try again.");
      return data.url;
    },
    team: () => rpc("portal_team", TeamSchema),
    async inviteMember(phone, role) {
      await call("portal_invite_member", { p_phone: phone, p_role: role });
    },
    async revokeInvite(id) {
      await call("portal_revoke_invite", { p_id: id });
    },
    async setMemberRole(id, role) {
      await call("portal_set_member_role", { p_member: id, p_role: role });
    },
    async myInvites() {
      return InviteSchema.array().parse(await call("portal_my_invites"));
    },
    async answerInvite(id, accept) {
      await call("portal_answer_invite", { p_id: id, p_accept: accept });
    },
  };
}
