import type { Database } from "@truckbuck/types/database";

import { toOpsError, unwrap, unwrapRequired, unwrapRows } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";

import type {
  CommsApi,
  Conversation,
  ConversationContext,
  ConversationMessage,
  InboxTemplate,
  MessageRow,
  MessageStatus,
  NotificationRule,
  Template,
} from "./comms-api";
import { safeName } from "./supabase-trips-api";

const OUTBOUND_BUCKET = "outbound-media";

type InboxRow = Database["public"]["Functions"]["ops_inbox"]["Returns"][number];

const toConversation = (r: InboxRow): Conversation => ({
  id: r.id,
  partyType: r.party_type as Conversation["partyType"],
  partyId: r.party_id,
  partyName: r.party_name,
  contactName: r.contact_name,
  fromMasked: r.from_masked,
  language: r.language as Conversation["language"],
  status: r.status as Conversation["status"],
  assignedTo: r.assigned_to,
  assigneeName: r.assignee_name,
  lastInboundAt: r.last_inbound_at,
  lastMessageAt: r.last_message_at,
  windowOpen: r.window_open,
  unreadCount: r.unread_count,
  waitingSince: r.waiting_since,
  replyDueAt: r.reply_due_at,
  bookingId: r.booking_id,
  bookingRef: r.booking_ref,
  lastText: r.last_text,
  lastDirection: r.last_direction as Conversation["lastDirection"],
  closedReason: r.closed_reason,
});

export function createSupabaseCommsApi(supabase: OpsSupabase): CommsApi {
  return {
    async listConversations(accountId, { scope, partyType, language }) {
      const rows = unwrapRows(
        await supabase.rpc("ops_inbox", {
          p_account: accountId,
          p_scope: scope,
          ...(partyType ? { p_party_type: partyType } : {}),
          ...(language ? { p_language: language } : {}),
        }),
      );
      return rows.map(toConversation);
    },

    async getConversation(accountId, id) {
      const rows = unwrapRows(await supabase.rpc("ops_inbox", { p_account: accountId, p_id: id }));
      return rows[0] ? toConversation(rows[0]) : null;
    },

    async conversationMessages(id) {
      const rows = unwrapRows(await supabase.rpc("ops_conversation_messages", { p_id: id }));
      return rows.map((r): ConversationMessage => ({
        id: r.id,
        occurredAt: r.occurred_at,
        channel: r.channel as ConversationMessage["channel"],
        direction: r.direction as ConversationMessage["direction"],
        templateKey: r.template_key,
        body: r.body,
        status: r.delivery_status as MessageStatus | null,
        lastError: r.last_error,
        staffName: r.staff_name,
        bookingRef: r.booking_ref,
        hasMedia: r.has_media,
        canOpenMedia: r.can_open_media,
      }));
    },

    async conversationContext(id) {
      const data = unwrap(
        await supabase.rpc("ops_conversation_context", { p_id: id }),
      ) as unknown as {
        bookings: {
          id: string;
          ref: string;
          status: string;
          from_city: string | null;
          to_city: string | null;
          pickup: string | null;
        }[];
        calls: ConversationContext["calls"];
      };
      return {
        bookings: data.bookings.map(({ from_city, to_city, ...b }) => ({
          ...b,
          fromCity: from_city,
          toCity: to_city,
        })),
        calls: data.calls,
      };
    },

    async markConversationRead(id) {
      unwrap(await supabase.rpc("ops_mark_conversation_read", { p_id: id }));
    },

    async assignConversation(id, staffId, reason) {
      unwrap(
        await supabase.rpc("ops_assign_conversation", {
          p_id: id,
          // SQL null releases the conversation; the generated type can't say so.
          p_staff: staffId as string,
          ...(reason ? { p_reason: reason } : {}),
        }),
      );
    },

    async closeConversation(id, reason) {
      unwrap(await supabase.rpc("ops_close_conversation", { p_id: id, p_reason: reason }));
    },

    async linkConversation(id, bookingId) {
      unwrap(
        await supabase.rpc("ops_link_conversation", { p_id: id, p_booking: bookingId as string }),
      );
    },

    async listInboxTemplates(accountId) {
      const rows = unwrapRows(
        await supabase
          .from("message_templates")
          .select("key, language, body, variables, status")
          .eq("client_account_id", accountId)
          .eq("channel", "whatsapp")
          .order("key"),
      );
      return rows as InboxTemplate[];
    },

    async listTemplates(accountId) {
      const rows = unwrapRows(
        await supabase
          .from("message_templates")
          .select(
            "id, key, channel, language, body, variables, status, provider_template, edited_by, reject_reason, proposed, updated_at",
          )
          .eq("client_account_id", accountId)
          .in("channel", ["whatsapp", "sms"])
          .order("key"),
      );
      return rows.map((r): Template => {
        const p = r.proposed as {
          body: string;
          variables: string[];
          provider_template: string | null;
          status: "draft" | "submitted" | "rejected";
          edited_by: string | null;
          reject_reason?: string;
        } | null;
        return {
          id: r.id,
          key: r.key,
          channel: r.channel as Template["channel"],
          language: r.language as Template["language"],
          body: r.body,
          variables: r.variables,
          status: r.status as Template["status"],
          providerTemplate: r.provider_template,
          editedBy: r.edited_by,
          rejectReason: r.reject_reason,
          updatedAt: r.updated_at,
          proposed: p && {
            body: p.body,
            variables: p.variables,
            providerTemplate: p.provider_template,
            status: p.status,
            editedBy: p.edited_by,
            rejectReason: p.reject_reason ?? null,
          },
        };
      });
    },

    async saveTemplate(accountId, input) {
      return unwrapRequired(
        await supabase.rpc("ops_save_template", {
          p_account: accountId,
          p_key: input.key,
          p_channel: input.channel,
          p_language: input.language,
          p_body: input.body,
          ...(input.providerTemplate ? { p_provider_template: input.providerTemplate } : {}),
        }),
      );
    },

    async setTemplateStatus(id, to, { reason, providerTemplate } = {}) {
      unwrap(
        await supabase.rpc("ops_set_template_status", {
          p_id: id,
          p_to: to,
          ...(reason ? { p_reason: reason } : {}),
          ...(providerTemplate ? { p_provider_template: providerTemplate } : {}),
        }),
      );
    },

    async templateValues(conversationId, key) {
      return unwrap(
        await supabase.rpc("ops_template_values", { p_conversation: conversationId, p_key: key }),
      ) as Record<string, string>;
    },

    async sendReply(accountId, conversationId, reply) {
      let mediaPath: string | null = null;
      if ("text" in reply && reply.file) {
        const path = `${accountId}/${conversationId}/${Date.now().toString(36)}-${safeName(reply.file.name)}`;
        const upload = await supabase.storage
          .from(OUTBOUND_BUCKET)
          .upload(path, reply.file, { contentType: reply.file.type, upsert: false });
        if (upload.error) throw toOpsError({ message: upload.error.message });
        mediaPath = `${OUTBOUND_BUCKET}/${path}`;
      }
      return unwrap(
        await supabase.rpc("ops_send_message", {
          p_conversation: conversationId,
          ...("text" in reply
            ? {
                ...(reply.text ? { p_text: reply.text } : {}),
                ...(mediaPath ? { p_media_path: mediaPath } : {}),
              }
            : {
                p_template_key: reply.templateKey,
                p_language: reply.language,
                p_vars: reply.values,
              }),
        }),
      ) as unknown as { id: string; status: MessageStatus; error: string | null };
    },

    async listNotificationRules(accountId) {
      const rows = unwrapRows(
        await supabase.rpc("ops_notification_rules", { p_account: accountId }),
      );
      return rows.map((n): NotificationRule => ({
        id: n.id,
        templateKey: n.template_key,
        partyType: n.party_type as NotificationRule["partyType"],
        enabled: n.enabled,
        channels: n.channels as NotificationRule["channels"],
        urgent: n.urgent,
        whatsappStatus: n.whatsapp_status as NotificationRule["whatsappStatus"],
        smsStatus: n.sms_status as NotificationRule["smsStatus"],
      }));
    },

    async saveNotificationRule({ id, enabled, channels, urgent }, reason) {
      unwrap(
        await supabase.rpc("ops_save_notification_rule", {
          p_id: id,
          p_enabled: enabled,
          p_channels: channels,
          p_urgent: urgent,
          p_reason: reason,
        }),
      );
    },

    subscribeConversations(accountId, onChange) {
      const channel = supabase
        .channel(`conversations:${accountId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "conversations",
            filter: `client_account_id=eq.${accountId}`,
          },
          () => onChange(),
        )
        .subscribe();
      return () => {
        void supabase.removeChannel(channel);
      };
    },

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
