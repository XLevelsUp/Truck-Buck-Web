import { unwrap, unwrapRequired } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";

import { camel } from "./supabase-finance-api";
import type { Score, TicketsApi } from "./tickets-api";

export function createSupabaseTicketsApi(supabase: OpsSupabase): TicketsApi {
  return {
    async listTickets(accountId, scope, text) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_tickets", {
            p_account: accountId,
            p_scope: scope,
            ...(text ? { p_text: text } : {}),
          }),
        ),
      );
    },

    async getTicket(id) {
      return camel(unwrapRequired(await supabase.rpc("ops_ticket", { p_id: id })));
    },

    async createTicket(t) {
      return camel(
        unwrapRequired(
          await supabase.rpc("ops_create_ticket", {
            p: {
              client_account_id: t.accountId,
              category: t.category,
              priority: t.priority,
              side: t.side,
              subject: t.subject,
              description: t.description,
              party_id: t.partyId ?? null,
              booking_id: t.bookingId ?? null,
              call_id: t.callId ?? null,
              conversation_id: t.conversationId ?? null,
              exception_id: t.exceptionId ?? null,
              take: t.take,
              notify: t.notify,
            },
          }),
        ),
      );
    },

    async assignTicket(id, staffId, reason) {
      unwrap(
        await supabase.rpc("ops_assign_ticket", {
          p_id: id,
          // Null puts it back in the unassigned list; the generated type does not know it may be null.
          p_staff: staffId as string,
          ...(reason ? { p_reason: reason } : {}),
        }),
      );
    },

    async updateTicket(id, { priority, category, bookingId }, reason) {
      unwrap(
        await supabase.rpc("ops_update_ticket", {
          p_id: id,
          p: {
            ...(priority ? { priority } : {}),
            ...(category ? { category } : {}),
            ...(bookingId !== undefined ? { booking_id: bookingId } : {}),
          },
          ...(reason ? { p_reason: reason } : {}),
        }),
      );
    },

    async addTicketNote(id, { body, told, mentions }) {
      unwrap(
        await supabase.rpc("ops_ticket_note", {
          p_id: id,
          p_body: body,
          p_told: told,
          p_mentions: mentions,
        }),
      );
    },

    async escalateTicket(id, reason) {
      return unwrapRequired(
        await supabase.rpc("ops_escalate_ticket", { p_id: id, p_reason: reason }),
      );
    },

    async proposeAdjustment(ticketId, kind, amountPaise, reason) {
      unwrapRequired(
        await supabase.rpc("ops_propose_adjustment", {
          p_ticket: ticketId,
          p_kind: kind,
          p_amount_paise: amountPaise,
          p_reason: reason,
        }),
      );
    },

    async decideAdjustment(id, approve, reason) {
      unwrap(
        await supabase.rpc("ops_decide_adjustment", {
          p_id: id,
          p_approve: approve,
          p_note: reason,
        }),
      );
    },

    async withdrawAdjustment(id, reason) {
      unwrap(await supabase.rpc("ops_withdraw_adjustment", { p_id: id, p_reason: reason }));
    },

    async recordScore(target, score, comment) {
      unwrap(
        await supabase.rpc("ops_record_score", {
          // One of the two is null; the generated type does not know it may be.
          p_ticket: (target.ticketId ?? null) as string,
          p_booking: (target.bookingId ?? null) as string,
          p_score: score,
          ...(comment ? { p_comment: comment } : {}),
        }),
      );
    },

    async getTripScore(bookingId) {
      const { data, error } = await supabase
        .from("ratings")
        .select("score, source, comment, updated_at")
        .eq("booking_id", bookingId)
        .eq("rater_type", "shipper")
        .eq("ratee_type", "transporter")
        .maybeSingle();
      if (error) throw error;
      return data
        ? {
            score: data.score,
            source: data.source as Score["source"],
            comment: data.comment,
            at: data.updated_at,
          }
        : null;
    },

    async moveTicket(id, to, note, code) {
      unwrap(
        await supabase.rpc("ops_move_ticket", {
          p_id: id,
          p_to: to,
          ...(note ? { p_note: note } : {}),
          ...(code ? { p_code: code } : {}),
        }),
      );
    },
  };
}
