export type TicketSide = "shipper" | "transporter" | "driver" | "internal";
export type TicketPriority = "low" | "normal" | "high" | "urgent";
export type TicketStatus =
  "new" | "open" | "waiting_customer" | "waiting_internal" | "resolved" | "closed";
export type TicketScope = "mine" | "unassigned" | "late" | "approval" | "open" | "done";

export interface TicketRow {
  id: string;
  ref: string;
  subject: string;
  category: string;
  priority: TicketPriority;
  side: TicketSide;
  party: string | null;
  bookingRef: string | null;
  bookingId: string | null;
  status: TicketStatus;
  ownerId: string | null;
  owner: string | null;
  /** Empty while we wait for the customer: the clock is stopped. */
  dueAt: string | null;
  replyDueAt: string | null;
  firstRepliedAt: string | null;
  late: boolean;
  /** 0 none, 1 owner warned, 2 team leads, 3 ops managers, 4 super admins. */
  escalationLevel: number;
  updatedAt: string;
}

export interface TicketList {
  counts: { mine: number; unassigned: number; late: number; approval: number; open: number };
  /** The last 30 days. */
  summary: {
    solved: number;
    onTime: number;
    ticketScore: number | null;
    ticketScores: number;
    tripScore: number | null;
  };
  rows: TicketRow[];
}

/** What a customer said, 1 to 5. */
export interface Score {
  score: number;
  source: "whatsapp" | "call";
  comment: string | null;
  at: string;
}
export type ScoreTarget =
  { ticketId: string; bookingId?: undefined } | { bookingId: string; ticketId?: undefined };

export type AdjustmentKind = "credit_shipper" | "deduct_transporter";

/** Money agreed on a ticket: proposed, approved by someone else, applied by finance. */
export interface TicketAdjustment {
  id: string;
  kind: AdjustmentKind;
  amountPaise: number;
  reason: string;
  status: "proposed" | "approved" | "rejected" | "withdrawn" | "applied";
  proposedBy: string;
  decidedBy: string | null;
  decisionNote: string | null;
  /** The credit note is asked for and waits for finance's second person. */
  withFinance: boolean;
  canApprove: boolean;
  canReject: boolean;
  canWithdraw: boolean;
}

/** What the trip earned and cost, and how much can still be credited or deducted. */
export interface TicketMoney {
  farePaise: number;
  costPaise: number | null;
  creditRoomPaise: number;
  deductRoomPaise: number;
  invoice: { number: string; totalPaise: number; outstandingPaise: number | null } | null;
  payables: { kind: string; amountPaise: number; deductionsPaise: number; status: string }[];
}

export interface TicketTimelineEntry {
  id: string;
  at: string;
  kind:
    | "note"
    | "status"
    | "assignment"
    | "escalation"
    | "mention"
    | "decision"
    | "call"
    | "whatsapp"
    | "sms"
    | "email"
    | "trip"
    | "pod";
  body: string | null;
  internal: boolean;
  actor: string | null;
  payload: Record<string, unknown>;
}

export interface Ticket extends Omit<TicketRow, "bookingRef"> {
  subCategory: string | null;
  description: string | null;
  source: "agent" | "call" | "whatsapp" | "exception";
  partyId: string | null;
  /** Business minutes left when the clock stopped. */
  pausedLeft: number | null;
  resolutionCode: string | null;
  resolutionNote: string | null;
  resolvedAt: string | null;
  reopenedCount: number;
  score: number | null;
  scoreSource: Score["source"] | null;
  scoreComment: string | null;
  scoredAt: string | null;
  createdAt: string;
  openedBy: string | null;
  mine: boolean;
  canEdit: boolean;
  /** Its owner, or a team lead. */
  canWork: boolean;
  canNote: boolean;
  canLead: boolean;
  booking: {
    id: string;
    ref: string;
    status: string;
    route: string | null;
    shipper: string;
    transporter: string | null;
    pickupAt: string | null;
  } | null;
  /** Null without a booking, or for people who only read tickets. */
  money: TicketMoney | null;
  adjustments: TicketAdjustment[];
  staff: { id: string; name: string; canOwn: boolean }[];
  codes: { key: string; label: string }[];
  timeline: TicketTimelineEntry[];
}

export interface NewTicket {
  accountId: string;
  category: string;
  priority: TicketPriority;
  side: TicketSide;
  subject: string;
  description: string | null;
  partyId?: string | null;
  bookingId?: string | null;
  callId?: string | null;
  conversationId?: string | null;
  exceptionId?: string | null;
  /** Owned by the person opening it. */
  take: boolean;
  /** Tell the customer on WhatsApp. */
  notify: boolean;
}

export interface TicketsApi {
  listTickets: (accountId: string, scope: TicketScope, text: string) => Promise<TicketList>;
  getTicket: (id: string) => Promise<Ticket>;
  createTicket: (input: NewTicket) => Promise<{ id: string; ref: string }>;
  assignTicket: (id: string, staffId: string | null, reason?: string) => Promise<void>;
  updateTicket: (
    id: string,
    changes: { priority?: TicketPriority; category?: string; bookingId?: string | null },
    reason?: string,
  ) => Promise<void>;
  addTicketNote: (
    id: string,
    note: { body: string; told: boolean; mentions: string[] },
  ) => Promise<void>;
  /** Alerts the next level up; returns the level reached. */
  escalateTicket: (id: string, reason: string) => Promise<number>;
  proposeAdjustment: (
    ticketId: string,
    kind: AdjustmentKind,
    amountPaise: number,
    reason: string,
  ) => Promise<void>;
  decideAdjustment: (id: string, approve: boolean, reason: string) => Promise<void>;
  withdrawAdjustment: (id: string, reason: string) => Promise<void>;
  recordScore: (target: ScoreTarget, score: number, comment: string | null) => Promise<void>;
  getTripScore: (bookingId: string) => Promise<Score | null>;
  moveTicket: (id: string, to: TicketStatus, note?: string, code?: string) => Promise<void>;
}
