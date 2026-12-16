import { unwrap, unwrapRequired } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";

import type { FinanceApi } from "./finance-api";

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
  return {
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
