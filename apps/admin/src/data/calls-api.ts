/** Calls inside the console (phase 7 F5). Phone numbers never reach the browser. */

/** "trip" is a booking's driver; its id is the booking's. */
export type CallTarget =
  "shipper" | "transporter" | "driver" | "trip" | "enquiry" | "lead" | "conversation";

export type CallState = "starting" | "ringing" | "answered" | "ended";

/** The signed-in agent's call: live, or finished and waiting for its outcome. */
export interface MyCall {
  id: string;
  direction: "outbound" | "inbound";
  state: CallState;
  endReason: string | null;
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  partyType: "shipper" | "transporter" | "driver" | "unknown";
  partyId: string | null;
  partyName: string | null;
  contactName: string | null;
  masked: string | null;
  language: "en" | "hi" | "ta";
  bookingId: string | null;
  bookings: {
    id: string;
    ref: string;
    status: string;
    from_city: string | null;
    to_city: string | null;
  }[];
  dispositions: { key: string; label: string }[];
}

export type CallScope = "mine" | "team" | "callback";

export interface CallRow {
  id: string;
  direction: "outbound" | "inbound";
  state: CallState;
  startedAt: string;
  durationSeconds: number | null;
  staffName: string | null;
  partyType: MyCall["partyType"];
  partyId: string | null;
  partyName: string | null;
  contactName: string | null;
  masked: string | null;
  bookingId: string | null;
  bookingRef: string | null;
  disposition: string | null;
  note: string | null;
  callbackAt: string | null;
  hasRecording: boolean;
  /** Who to ring to call them back; null when there is no contact behind the call. */
  target: CallTarget | null;
  targetId: string | null;
}

export interface CallsApi {
  /** Rings the agent's phone, then the other side. */
  startCall(target: CallTarget, id: string, bookingId?: string | null): Promise<void>;
  endCall(callId: string): Promise<void>;
  myCall(accountId: string): Promise<MyCall | null>;
  setCallOutcome(input: {
    callId: string;
    disposition: string;
    note: string | null;
    bookingId: string | null;
    callbackAt: string | null;
  }): Promise<void>;
  listCalls(accountId: string, scope: CallScope): Promise<CallRow[]>;
  /** A 10-minute link to a recording (each play is audited). */
  callRecordingUrl(callId: string): Promise<{ url: string }>;
  /** Calls back when one of this agent's calls changes. Returns an unsubscribe. */
  subscribeMyCalls(staffId: string, onChange: () => void): () => void;
  /** Masked number each staff member's calls ring on, by staff id (staff managers only). */
  agentPhones(accountId: string): Promise<Record<string, string>>;
  /** An empty number removes it. */
  setAgentPhone(staffId: string, phone: string): Promise<void>;
}
