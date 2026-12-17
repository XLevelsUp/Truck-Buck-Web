import type { Ticket, TicketAdjustment, TicketRow, TicketsApi } from "@/data/tickets-api";

const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

export function ticketRow(overrides: Partial<TicketRow> = {}): TicketRow {
  return {
    id: "ticket-1",
    ref: "TB-TK-000001",
    subject: "Two bags short",
    category: "damage_shortage",
    priority: "high",
    side: "shipper",
    party: "Om Steel Works",
    bookingRef: "TB-BK-000001",
    bookingId: "booking-1",
    status: "new",
    ownerId: null,
    owner: null,
    dueAt: inMinutes(480),
    replyDueAt: inMinutes(20),
    firstRepliedAt: null,
    late: false,
    escalationLevel: 0,
    updatedAt: inMinutes(-5),
    ...overrides,
  };
}

export function adjustment(overrides: Partial<TicketAdjustment> = {}): TicketAdjustment {
  return {
    id: "adjustment-1",
    kind: "credit_shipper",
    amountPaise: 400_000,
    reason: "Two of 100 bags missing",
    status: "proposed",
    proposedBy: "Asha",
    decidedBy: null,
    decisionNote: null,
    withFinance: false,
    canApprove: true,
    canReject: true,
    canWithdraw: true,
    ...overrides,
  };
}

export function ticket(overrides: Partial<Ticket> = {}): Ticket {
  const { bookingRef: _ref, ...row } = ticketRow();
  return {
    ...row,
    subCategory: null,
    description: "The consignee counted 98 of 100 bags.",
    source: "agent",
    partyId: "shipper-1",
    pausedLeft: null,
    resolutionCode: null,
    resolutionNote: null,
    resolvedAt: null,
    reopenedCount: 0,
    score: null,
    scoreSource: null,
    scoreComment: null,
    scoredAt: null,
    createdAt: inMinutes(-5),
    openedBy: "Asha",
    mine: false,
    canEdit: true,
    canWork: false,
    canNote: true,
    canLead: false,
    booking: {
      id: "booking-1",
      ref: "TB-BK-000001",
      status: "unloaded",
      route: "Erode to Chennai",
      shipper: "Om Steel Works",
      transporter: "Sri Murugan Roadlines",
      pickupAt: inMinutes(-2000),
    },
    money: {
      farePaise: 2_500_000,
      costPaise: 2_000_000,
      creditRoomPaise: 2_499_999,
      deductRoomPaise: 2_000_000,
      invoice: null,
      payables: [{ kind: "balance", amountPaise: 1_400_000, deductionsPaise: 0, status: "open" }],
    },
    adjustments: [],
    staff: [{ id: "staff-2", name: "Ravi", canOwn: true }],
    codes: [
      { key: "fixed", label: "Fixed" },
      { key: "compensated", label: "Compensated" },
    ],
    timeline: [
      {
        id: "event-1",
        at: inMinutes(-5),
        kind: "status",
        body: "Opened",
        internal: true,
        actor: "Asha",
        payload: { to: "new" },
      },
    ],
    ...overrides,
  };
}

/** In-memory TicketsApi: records writes, enforces nothing (the database does that). */
export function createFakeTicketsApi() {
  const state = {
    rows: [ticketRow()],
    ticket: ticket(),
    writes: [] as { name: string; args: unknown[] }[],
  };
  const log = (name: string, ...args: unknown[]) => {
    state.writes.push({ name, args });
    return Promise.resolve();
  };
  const api: TicketsApi = {
    listTickets: () =>
      Promise.resolve({
        counts: { mine: 0, unassigned: 1, late: 0, approval: 0, open: 1 },
        summary: { solved: 10, onTime: 9, ticketScore: 4.2, ticketScores: 5, tripScore: 3.9 },
        rows: state.rows,
      }),
    getTicket: () => Promise.resolve(state.ticket),
    createTicket: async (input) => {
      await log("createTicket", input);
      return { id: "ticket-1", ref: "TB-TK-000001" };
    },
    assignTicket: (...args) => log("assignTicket", ...args),
    updateTicket: (...args) => log("updateTicket", ...args),
    addTicketNote: (...args) => log("addTicketNote", ...args),
    escalateTicket: async (...args) => {
      await log("escalateTicket", ...args);
      return 2;
    },
    proposeAdjustment: (...args) => log("proposeAdjustment", ...args),
    decideAdjustment: (...args) => log("decideAdjustment", ...args),
    withdrawAdjustment: (...args) => log("withdrawAdjustment", ...args),
    recordScore: (...args) => log("recordScore", ...args),
    getTripScore: () => Promise.resolve(null),
    moveTicket: (...args) => log("moveTicket", ...args),
  };
  return { api, state };
}
