import type { CallRow, CallsApi, CallTarget, MyCall } from "@/data/calls-api";
import { OpsError } from "@/lib/errors";

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

export function myCall(overrides: Partial<MyCall> = {}): MyCall {
  return {
    id: "call-1",
    direction: "outbound",
    state: "answered",
    endReason: null,
    startedAt: ago(70),
    answeredAt: ago(65),
    endedAt: null,
    partyType: "shipper",
    partyId: "shipper-1",
    partyName: "Om Steel Works",
    contactName: "Priya",
    masked: "+91 •••••• 3210",
    language: "hi",
    bookingId: null,
    bookings: [
      {
        id: "booking-1",
        ref: "TB-BK-000001",
        status: "in_transit",
        from_city: "Pune",
        to_city: "Thane",
      },
    ],
    dispositions: [
      { key: "update", label: "Update given" },
      { key: "callback", label: "Call back later" },
      { key: "no_answer", label: "No answer" },
    ],
    ...overrides,
  };
}

export function callRow(id: string, overrides: Partial<CallRow> = {}): CallRow {
  return {
    id,
    direction: "outbound",
    state: "ended",
    startedAt: ago(3600),
    durationSeconds: 125,
    staffName: "Asha Rao",
    partyType: "shipper",
    partyId: "shipper-1",
    partyName: "Om Steel Works",
    contactName: "Priya",
    masked: "+91 •••••• 3210",
    bookingId: null,
    bookingRef: null,
    disposition: "update",
    note: "Truck reaches at 4",
    callbackAt: null,
    hasRecording: true,
    target: "shipper",
    targetId: "shipper-1",
    ...overrides,
  };
}

/** One agent's phone: a call connects at once, and an outcome is needed before the next. */
export function createFakeCallsApi() {
  const state = {
    call: null as MyCall | null,
    started: [] as { target: CallTarget; id: string; bookingId: string | null }[],
    outcomes: [] as Parameters<CallsApi["setCallOutcome"]>[0][],
    rows: {
      mine: [callRow("c-1")],
      callback: [
        callRow("c-2", {
          direction: "inbound",
          disposition: "missed",
          durationSeconds: 0,
          note: null,
          hasRecording: false,
          partyName: "Transport Co 1",
          partyType: "transporter",
          partyId: "tr-1",
          target: "transporter",
          targetId: "tr-1",
        }),
      ],
      team: [callRow("c-1"), callRow("c-3", { staffName: "Ravi" })],
    } as Record<string, CallRow[]>,
    phones: {} as Record<string, string>,
    /** Pushes a change the way Realtime does. */
    notify: () => {},
  };
  const api: CallsApi = {
    startCall: (target, id, bookingId) => {
      if (state.call) return Promise.reject(new OpsError("invalid", "You are already on a call"));
      state.started.push({ target, id, bookingId: bookingId ?? null });
      state.call = myCall({ startedAt: ago(0), answeredAt: ago(0) });
      return Promise.resolve();
    },
    endCall: () => {
      if (state.call)
        state.call = { ...state.call, state: "ended", endReason: "completed", endedAt: ago(0) };
      return Promise.resolve();
    },
    myCall: () => Promise.resolve(state.call),
    setCallOutcome: (input) => {
      state.outcomes.push(input);
      state.call = null;
      return Promise.resolve();
    },
    listCalls: (_account, scope) => Promise.resolve(state.rows[scope] ?? []),
    callRecordingUrl: () => Promise.resolve({ url: "about:blank" }),
    subscribeMyCalls: (_staff, onChange) => {
      state.notify = onChange;
      return () => {};
    },
    agentPhones: () => Promise.resolve({ ...state.phones }),
    setAgentPhone: (staffId, phone) => {
      if (phone) state.phones[staffId] = `+91 •••••• ${phone.slice(-4)}`;
      else delete state.phones[staffId];
      return Promise.resolve();
    },
  };
  return { api, state };
}
