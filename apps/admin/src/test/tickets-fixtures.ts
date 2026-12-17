import type { Ticket, TicketRow, TicketsApi } from "@/data/tickets-api";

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
        counts: { mine: 0, unassigned: 1, late: 0, open: 1 },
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
    moveTicket: (...args) => log("moveTicket", ...args),
  };
  return { api, state };
}
