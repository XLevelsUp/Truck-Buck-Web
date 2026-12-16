import { OpsError, unwrap, unwrapRequired, unwrapRows } from "@/lib/errors";
import { invokeFunction } from "@/lib/invoke";
import type { OpsSupabase } from "@/lib/supabase";

import type { FinanceApi, InvoiceExtra } from "./finance-api";

/** `total_paise` -> `totalPaise`, all the way down. The finance functions return jsonb shaped like the types. */
export function camel<T>(value: unknown): T {
  if (Array.isArray(value)) return value.map((v) => camel<unknown>(v)) as T;
  if (value === null || typeof value !== "object") return value as T;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [
      key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase()),
      camel<unknown>(v),
    ]),
  ) as T;
}

export function createSupabaseFinanceApi(supabase: OpsSupabase): FinanceApi {
  const draftArgs = (bookingId: string, extras: InvoiceExtra[], place: string | null) => ({
    p_booking: bookingId,
    p_extras: extras.map((e) => ({
      kind: e.kind,
      description: e.description,
      amount_paise: e.amountPaise,
    })),
    ...(place ? { p_place: place } : {}),
  });

  return {
    async gstStates() {
      return unwrapRows(await supabase.from("gst_states").select("code, name").order("name"));
    },

    async invoiceQueue(accountId) {
      return camel(
        unwrapRequired(await supabase.rpc("ops_invoice_queue", { p_account: accountId })),
      );
    },

    async invoicePreview(bookingId, extras, place) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_invoice_preview", draftArgs(bookingId, extras, place)),
        ),
      );
    },

    async issueInvoice(bookingId, extras, place) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_issue_invoice", draftArgs(bookingId, extras, place)),
        ),
      );
    },

    async invoices(accountId, scope, text) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_invoices", {
            p_account: accountId,
            p_scope: scope,
            p_text: text,
          }),
        ),
      );
    },

    async requestCreditNote(invoiceId, amountPaise, reason) {
      unwrap(
        await supabase.rpc("ops_request_credit_note", {
          p_invoice: invoiceId,
          // The generated types do not know that this argument may be null.
          p_amount_paise: amountPaise as number,
          p_reason: reason,
        }),
      );
    },

    async decideCreditNote(id, approve, reason) {
      return unwrap(
        await supabase.rpc("ops_decide_credit_note", {
          p_id: id,
          p_approve: approve,
          p_reason: reason,
        }),
      );
    },

    async invoicePdf(id, send) {
      const data = await invokeFunction<{ number: string; url: string | null }>(
        supabase,
        "invoice-pdf",
        { invoice_id: id, send },
      );
      if (!data.url) throw new OpsError("unknown", "The PDF link could not be made. Try again.");
      return { number: data.number, url: data.url };
    },

    async bookingMoney(bookingId) {
      return camel(
        unwrapRequired(await supabase.rpc("ops_booking_money", { p_booking: bookingId })),
      );
    },

    async financeRules(accountId) {
      const row = unwrapRequired(
        await supabase.rpc("ops_finance_rules", { p_account: accountId }),
      ) as Record<string, unknown>;
      return {
        ...camel<Awaited<ReturnType<FinanceApi["financeRules"]>>>(row),
        // The rules keep their own keys, as stored in settings.
        gstDetails: row.gst_details as Record<string, unknown>,
        gstRules: row.gst_rules as Record<string, unknown>,
        tdsRules: row.tds_rules as Record<string, unknown>,
      };
    },

    async requestRuleConfirmation(accountId, { caName, confirmedOn, note }) {
      unwrap(
        await supabase.rpc("ops_request_rule_confirmation", {
          p_account: accountId,
          p_ca_name: caName,
          p_confirmed_on: confirmedOn,
          p_note: note,
        }),
      );
    },

    async decideRuleConfirmation(id, approve, reason) {
      unwrap(
        await supabase.rpc("ops_decide_rule_confirmation", {
          p_id: id,
          p_approve: approve,
          p_reason: reason,
        }),
      );
    },
  };
}
