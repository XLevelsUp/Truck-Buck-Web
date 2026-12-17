import { OpsError, unwrap, unwrapRows } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";

import type { CallRow, CallsApi, CallTarget, MyCall } from "./calls-api";

/** The reason an Edge Function gave for refusing; supabase-js keeps it in the raw response. */
async function refusal(error: unknown, fallback: string): Promise<OpsError> {
  const response = (error as { context?: unknown } | null)?.context;
  if (response instanceof Response) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    if (body?.error) return new OpsError("invalid", body.error);
  }
  return new OpsError("network", fallback);
}

export function createSupabaseCallsApi(supabase: OpsSupabase): CallsApi {
  const telephony = async (body: Record<string, unknown>, fallback: string) => {
    const result = await supabase.functions.invoke<unknown>("telephony-call", { body });
    if (result.error) throw await refusal(result.error, fallback);
  };
  return {
    startCall: (target, id, bookingId) =>
      telephony(
        { target, id, booking_id: bookingId ?? null },
        "The call could not be placed. Try again.",
      ),
    endCall: (callId) => telephony({ end: callId }, "The call could not be ended here. Hang up."),

    async myCall(accountId) {
      const c = unwrap(await supabase.rpc("ops_my_call", { p_account: accountId })) as Record<
        string,
        unknown
      > | null;
      if (!c) return null;
      return {
        id: c.id,
        direction: c.direction,
        state: c.state,
        endReason: c.end_reason,
        startedAt: c.started_at,
        answeredAt: c.answered_at,
        endedAt: c.ended_at,
        partyType: c.party_type,
        partyId: c.party_id,
        partyName: c.party_name,
        contactName: c.contact_name,
        masked: c.masked,
        language: c.language,
        bookingId: c.booking_id,
        bookings: c.bookings,
        dispositions: c.dispositions,
      } as MyCall;
    },

    async setCallOutcome({ callId, disposition, note, bookingId, callbackAt }) {
      unwrap(
        await supabase.rpc("ops_set_call_disposition", {
          p_call: callId,
          p_disposition: disposition,
          ...(note ? { p_note: note } : {}),
          ...(bookingId ? { p_booking: bookingId } : {}),
          ...(callbackAt ? { p_callback_at: callbackAt } : {}),
        }),
      );
    },

    async listCalls(accountId, scope) {
      const rows = unwrapRows(
        await supabase.rpc("ops_calls", { p_account: accountId, p_scope: scope }),
      );
      return rows.map((c): CallRow => ({
        id: c.id,
        direction: c.direction as CallRow["direction"],
        state: c.state as CallRow["state"],
        startedAt: c.started_at,
        durationSeconds: c.duration_seconds,
        staffName: c.staff_name,
        partyType: (c.party_type ?? "unknown") as CallRow["partyType"],
        partyId: c.party_id,
        partyName: c.party_name,
        contactName: c.contact_name,
        masked: c.other_masked,
        bookingId: c.booking_id,
        bookingRef: c.booking_ref,
        disposition: c.disposition,
        note: c.note,
        callbackAt: c.callback_at,
        hasRecording: c.has_recording,
        target: c.call_target as CallTarget | null,
        targetId: c.call_target_id,
      }));
    },

    async callRecordingUrl(callId) {
      const result = await supabase.functions.invoke<{ url?: string }>("document-url", {
        body: { call_id: callId },
      });
      const url = result.data?.url;
      if (!url) throw await refusal(result.error, "Could not open the recording.");
      return { url };
    },

    subscribeMyCalls(staffId, onChange) {
      const channel = supabase
        .channel(`calls:${staffId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "call_sessions",
            filter: `staff_id=eq.${staffId}`,
          },
          () => onChange(),
        )
        .subscribe();
      return () => {
        void supabase.removeChannel(channel);
      };
    },

    async agentPhones(accountId) {
      const rows = unwrapRows(await supabase.rpc("ops_agent_phones", { p_account: accountId }));
      return Object.fromEntries(rows.map((p) => [p.staff_id, p.phone_masked]));
    },

    async setAgentPhone(staffId, phone) {
      unwrap(await supabase.rpc("ops_set_agent_phone", { p_staff: staffId, p_phone: phone }));
    },
  };
}
