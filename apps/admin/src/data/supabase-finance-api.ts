import { toISTDateKey } from "@truckbuck/utils";

import { OpsError, unwrap, unwrapRequired, unwrapRows } from "@/lib/errors";
import { invokeFunction } from "@/lib/invoke";
import type { OpsSupabase } from "@/lib/supabase";

import type { AllocationInput, FinanceApi, InvoiceExtra } from "./finance-api";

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

  const allocationJson = (allocations: AllocationInput[]) =>
    allocations.map((a) => ({
      invoice_id: a.invoiceId,
      amount_paise: a.amountPaise,
      tds_paise: a.tdsPaise,
    }));

  return {
    async financeOverview(accountId) {
      return camel(
        unwrapRequired(await supabase.rpc("ops_finance_overview", { p_account: accountId })),
      );
    },

    async disputeMoney(accountId) {
      return camel(
        unwrapRequired(await supabase.rpc("ops_dispute_money", { p_account: accountId })),
      );
    },

    async applyAdjustment(id) {
      return unwrapRequired(await supabase.rpc("ops_apply_adjustment", { p_id: id })) as
        "credit_note" | "deduct";
    },

    async margins(accountId, from, to) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_margins", { p_account: accountId, p_from: from, p_to: to }),
        ),
      );
    },

    async gstRegister(accountId, from, to) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_gst_register", { p_account: accountId, p_from: from, p_to: to }),
        ),
      );
    },

    async tdsRegister(accountId, from, to) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_tds_register", { p_account: accountId, p_from: from, p_to: to }),
        ),
      );
    },

    async tallyExport(accountId, from, to) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_tally_export", { p_account: accountId, p_from: from, p_to: to }),
        ),
      );
    },

    async monthEnd(accountId, month) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_month_end", { p_account: accountId, p_month: month }),
        ),
      );
    },

    async requestMonthLock(accountId, month, note) {
      unwrap(
        await supabase.rpc("ops_request_month_lock", {
          p_account: accountId,
          p_month: month,
          p_note: note,
        }),
      );
    },

    async decideMonthLock(id, approve, reason) {
      unwrap(
        await supabase.rpc("ops_decide_month_lock", {
          p_id: id,
          p_approve: approve,
          p_reason: reason,
        }),
      );
    },

    async reopenMonth(id, reason) {
      unwrap(await supabase.rpc("ops_reopen_month", { p_id: id, p_reason: reason }));
    },

    async payables(accountId) {
      return camel(unwrapRequired(await supabase.rpc("ops_payables", { p_account: accountId })));
    },

    async payoutPreview(accountId, payableIds) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_payout_preview", {
            p_account: accountId,
            p_payables: payableIds,
          }),
        ),
      );
    },

    async preparePayouts(accountId, payableIds) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_prepare_payouts", {
            p_account: accountId,
            p_payables: payableIds,
          }),
        ),
      );
    },

    async payouts(accountId, all) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_payouts", {
            p_account: accountId,
            p_scope: all ? "all" : "open",
          }),
        ),
      );
    },

    async decidePayout(id, approve, reason) {
      unwrap(
        await supabase.rpc("ops_decide_payout", { p_id: id, p_approve: approve, p_reason: reason }),
      );
    },

    async payoutFile(accountId, payoutIds) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_payout_file", { p_account: accountId, p_payouts: payoutIds }),
        ),
      );
    },

    async recordUtr(id, utr, paidOn) {
      unwrap(
        await supabase.rpc("ops_record_payout_result", {
          p_id: id,
          p_paid: true,
          p_utr: utr,
          p_paid_on: paidOn,
          p_reason: "",
        }),
      );
    },

    async failPayout(id, reason) {
      unwrap(
        await supabase.rpc("ops_record_payout_result", {
          p_id: id,
          p_paid: false,
          p_utr: "",
          p_paid_on: toISTDateKey(new Date()),
          p_reason: reason,
        }),
      );
    },

    async setDeduction(payableId, amountPaise, reason) {
      unwrap(
        await supabase.rpc("ops_set_deduction", {
          p_payable: payableId,
          p_amount_paise: amountPaise,
          p_reason: reason,
        }),
      );
    },

    async setTdsDeclaration(transporterId, on, note) {
      unwrap(
        await supabase.rpc("ops_set_tds_declaration", {
          p_transporter: transporterId,
          p_on: on,
          p_note: note,
        }),
      );
    },

    async receivables(accountId) {
      return camel(unwrapRequired(await supabase.rpc("ops_receivables", { p_account: accountId })));
    },

    async refunds(accountId) {
      return camel(unwrapRequired(await supabase.rpc("ops_refunds", { p_account: accountId })));
    },

    async decideRefund(id, approve, reason) {
      unwrap(
        await supabase.rpc("ops_decide_refund", {
          p_id: id,
          p_approve: approve,
          p_reason: reason,
        }),
      );
    },

    async markRefundPaid(id, utr, paidOn) {
      unwrap(
        await supabase.rpc("ops_mark_refund_paid", { p_id: id, p_utr: utr, p_paid_on: paidOn }),
      );
    },

    async bankCredits(accountId) {
      return camel(
        unwrapRequired(await supabase.rpc("ops_bank_credits", { p_account: accountId })),
      );
    },

    async assignBankCredit(id, shipperId) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_assign_bank_credit", { p_id: id, p_shipper: shipperId }),
        ),
      );
    },

    async returnBankCredit(id, utr, reason) {
      unwrap(
        await supabase.rpc("ops_return_bank_credit", { p_id: id, p_utr: utr, p_reason: reason }),
      );
    },

    async findShippers(accountId, text) {
      return unwrapRows(
        await supabase
          .from("shippers")
          .select("id, name")
          .eq("client_account_id", accountId)
          .ilike("name", `%${text.replace(/[%_\\]/g, "\\$&")}%`)
          .order("name")
          .limit(8),
      );
    },

    async shipperAccount(shipperId) {
      return camel(
        unwrapRequired(await supabase.rpc("ops_shipper_account", { p_shipper: shipperId })),
      );
    },

    async recordPayment(input) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_record_payment", {
            p: {
              client_account_id: input.accountId,
              shipper_id: input.shipperId,
              received_on: input.receivedOn,
              mode: input.mode,
              reference: input.reference,
              amount_paise: input.amountPaise,
              notify: input.notify,
              allocations: allocationJson(input.allocations),
            },
          }),
        ),
      );
    },

    async allocatePayment(paymentId, allocations) {
      unwrap(
        await supabase.rpc("ops_allocate_payment", {
          p_payment: paymentId,
          p_allocations: allocationJson(allocations),
        }),
      );
    },

    async unallocatePayment(allocationId, reason) {
      unwrap(
        await supabase.rpc("ops_unallocate_payment", {
          p_allocation: allocationId,
          p_reason: reason,
        }),
      );
    },

    async bouncePayment(paymentId, reason) {
      unwrap(await supabase.rpc("ops_bounce_payment", { p_payment: paymentId, p_reason: reason }));
    },

    async requestWriteOff(invoiceId, amountPaise, reason) {
      unwrap(
        await supabase.rpc("ops_request_write_off", {
          p_invoice: invoiceId,
          p_amount_paise: amountPaise,
          p_reason: reason,
        }),
      );
    },

    async decideWriteOff(id, approve, reason) {
      unwrap(
        await supabase.rpc("ops_decide_write_off", {
          p_id: id,
          p_approve: approve,
          p_reason: reason,
        }),
      );
    },

    async logFinanceExport(accountId, screen, rowCount) {
      unwrap(
        await supabase.rpc("ops_log_export", {
          p_account: accountId,
          p_module: "finance",
          p_screen: screen,
          p_params: {},
          p_row_count: rowCount,
        }),
      );
    },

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
