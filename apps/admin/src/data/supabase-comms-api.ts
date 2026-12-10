import { toOpsError, unwrap, unwrapRows } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";

import type { CommsApi, MessageRow, MessageStatus } from "./comms-api";

export function createSupabaseCommsApi(supabase: OpsSupabase): CommsApi {
  return {
    async listMessages(accountId, scope) {
      const rows = unwrapRows(
        await supabase.rpc("ops_messages", {
          p_account: accountId,
          ...("bookingId" in scope
            ? { p_booking: scope.bookingId }
            : { p_party_type: scope.partyType, p_party_id: scope.partyId }),
        }),
      );
      return rows.map((r): MessageRow => ({
        id: r.id,
        occurredAt: r.occurred_at,
        channel: r.channel as MessageRow["channel"],
        direction: r.direction as MessageRow["direction"],
        templateKey: r.template_key,
        language: r.language as MessageRow["language"],
        summary: r.summary,
        status: r.delivery_status as MessageStatus | null,
        lastError: r.last_error,
        attempts: r.attempts,
        sentAt: r.sent_at,
        recipientMasked: r.recipient_masked,
        bookingId: r.booking_id,
        bookingRef: r.booking_ref,
        staffName: r.staff_name,
        hasMedia: r.has_media,
      }));
    },

    async retryMessage(id, reason) {
      return unwrap(
        await supabase.rpc("ops_retry_message", { p_id: id, p_reason: reason }),
      ) as MessageStatus;
    },

    async cancelMessage(id, reason) {
      unwrap(await supabase.rpc("ops_cancel_message", { p_id: id, p_reason: reason }));
    },

    async sendMessageNow(id) {
      const result = await supabase.functions.invoke<{
        results?: { id: string; status: string }[];
        error?: string;
      }>("comms-send", { body: { interaction_id: id } });
      if (result.error || result.data?.error) {
        throw toOpsError({ message: result.data?.error ?? "Could not send the message now." });
      }
      return (result.data?.results?.[0]?.status as MessageStatus | undefined) ?? null;
    },

    async messageMediaUrl(id) {
      const result = await supabase.functions.invoke<{
        url?: string;
        mime_type?: string | null;
        error?: string;
      }>("document-url", { body: { interaction_id: id } });
      const data = result.data;
      if (result.error || !data?.url) {
        throw toOpsError({ message: data?.error ?? "Could not open the attachment." });
      }
      return { url: data.url, mimeType: data.mime_type ?? null };
    },
  };
}
