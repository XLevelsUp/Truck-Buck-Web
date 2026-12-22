/**
 * Booking state machine, mirrored from public.booking_states and
 * public.booking_transitions (supabase/migrations/20261203090400_ops_bookings.sql;
 * 'requested' from 20261222090000_portal_shipper_booking.sql).
 *
 * The database is the enforcer: ops_transition_booking() is the only way a
 * booking changes status. This mirror lets the console show the next actions
 * a role may take and ask for a reason or required fields up front. The unit
 * tests pin it; supabase/tests/rls/ops_blueprint.sql tests every transition in
 * the database.
 */
import { z } from "zod";

export const BOOKING_STATES = [
  {
    // A customer asked for it on the portal; a shipper agent confirms it.
    key: "requested",
    label: "Requested online",
    seq: 5,
    desk: "shipper",
    slaMinutes: 30,
    terminal: false,
  },
  {
    key: "confirmed",
    label: "Confirmed",
    seq: 10,
    desk: "dispatch",
    slaMinutes: 30,
    terminal: false,
  },
  { key: "offered", label: "Offered", seq: 20, desk: "dispatch", slaMinutes: 30, terminal: false },
  {
    key: "accepted",
    label: "Accepted",
    seq: 30,
    desk: "dispatch",
    slaMinutes: 60,
    terminal: false,
  },
  {
    key: "assigned",
    label: "Truck assigned",
    seq: 40,
    desk: "trip",
    slaMinutes: null,
    terminal: false,
  },
  {
    key: "reached_pickup",
    label: "At pickup",
    seq: 50,
    desk: "trip",
    slaMinutes: 180,
    terminal: false,
  },
  { key: "loaded", label: "Loaded", seq: 60, desk: "trip", slaMinutes: 60, terminal: false },
  {
    key: "in_transit",
    label: "In transit",
    seq: 70,
    desk: "trip",
    slaMinutes: null,
    terminal: false,
  },
  {
    key: "reached_drop",
    label: "At drop",
    seq: 80,
    desk: "trip",
    slaMinutes: 180,
    terminal: false,
  },
  { key: "unloaded", label: "Unloaded", seq: 90, desk: "trip", slaMinutes: 2880, terminal: false },
  {
    key: "pod_collected",
    label: "POD collected",
    seq: 100,
    desk: "trip",
    slaMinutes: 1440,
    terminal: false,
  },
  {
    key: "pod_verified",
    label: "POD verified",
    seq: 110,
    desk: "finance",
    slaMinutes: 1440,
    terminal: false,
  },
  {
    key: "invoiced",
    label: "Invoiced",
    seq: 120,
    desk: "finance",
    slaMinutes: null,
    terminal: false,
  },
  {
    key: "paid",
    label: "Paid by shipper",
    seq: 130,
    desk: "finance",
    slaMinutes: 4320,
    terminal: false,
  },
  {
    key: "settled",
    label: "Settled",
    seq: 140,
    desk: "finance",
    slaMinutes: 1440,
    terminal: false,
  },
  { key: "closed", label: "Closed", seq: 150, desk: "any", slaMinutes: null, terminal: true },
  { key: "cancelled", label: "Cancelled", seq: 160, desk: "any", slaMinutes: null, terminal: true },
  {
    key: "exception",
    label: "Exception",
    seq: 170,
    desk: "trip",
    slaMinutes: 120,
    terminal: false,
  },
] as const;

export type BookingState = (typeof BOOKING_STATES)[number]["key"];
export const BookingStateSchema = z.enum(
  BOOKING_STATES.map((s) => s.key) as [BookingState, ...BookingState[]],
);

export interface BookingTransition {
  from: BookingState;
  to: BookingState;
  permission: string;
  requiredFields: readonly string[];
  requiresReason: boolean;
}

const MAIN_PATH: BookingTransition[] = [
  {
    from: "requested",
    to: "confirmed",
    permission: "bookings.edit",
    requiredFields: [],
    requiresReason: false,
  },
  {
    from: "confirmed",
    to: "offered",
    permission: "dispatch.create",
    requiredFields: [],
    requiresReason: false,
  },
  {
    from: "offered",
    to: "accepted",
    permission: "dispatch.edit",
    requiredFields: ["transporter_id"],
    requiresReason: false,
  },
  {
    from: "offered",
    to: "confirmed",
    permission: "dispatch.edit",
    requiredFields: [],
    requiresReason: true,
  },
  {
    from: "accepted",
    to: "assigned",
    permission: "dispatch.edit",
    requiredFields: ["truck_id", "driver_id"],
    requiresReason: false,
  },
  {
    from: "accepted",
    to: "offered",
    permission: "dispatch.edit",
    requiredFields: [],
    requiresReason: true,
  },
  {
    from: "assigned",
    to: "reached_pickup",
    permission: "trips.edit",
    requiredFields: [],
    requiresReason: false,
  },
  {
    from: "reached_pickup",
    to: "loaded",
    permission: "trips.edit",
    requiredFields: [],
    requiresReason: false,
  },
  {
    from: "loaded",
    to: "in_transit",
    permission: "trips.edit",
    requiredFields: [],
    requiresReason: false,
  },
  {
    from: "in_transit",
    to: "reached_drop",
    permission: "trips.edit",
    requiredFields: [],
    requiresReason: false,
  },
  {
    from: "reached_drop",
    to: "unloaded",
    permission: "trips.edit",
    requiredFields: [],
    requiresReason: false,
  },
  {
    from: "unloaded",
    to: "pod_collected",
    permission: "trips.edit",
    requiredFields: [],
    requiresReason: false,
  },
  {
    from: "pod_collected",
    to: "pod_verified",
    permission: "trips.approve",
    requiredFields: [],
    requiresReason: false,
  },
  {
    from: "pod_verified",
    to: "invoiced",
    permission: "finance.create",
    requiredFields: [],
    requiresReason: false,
  },
  {
    from: "invoiced",
    to: "paid",
    permission: "finance.edit",
    requiredFields: [],
    requiresReason: false,
  },
  {
    from: "paid",
    to: "settled",
    permission: "finance.approve",
    requiredFields: [],
    requiresReason: false,
  },
  {
    from: "settled",
    to: "closed",
    permission: "bookings.edit",
    requiredFields: [],
    requiresReason: false,
  },
];

const seqOf = (key: BookingState) => BOOKING_STATES.find((s) => s.key === key)?.seq ?? 0;

const CANCELLABLE: BookingState[] = [
  "requested",
  "confirmed",
  "offered",
  "accepted",
  "assigned",
  "reached_pickup",
  "loaded",
  "exception",
];
const OPERATIONAL = BOOKING_STATES.filter((s) => s.seq >= 10 && s.seq <= 100).map((s) => s.key);

/** Every allowed transition (45). Same rows as public.booking_transitions. */
export const BOOKING_TRANSITIONS: readonly BookingTransition[] = [
  ...MAIN_PATH,
  ...CANCELLABLE.map((from) => ({
    from,
    to: "cancelled" as const,
    permission: seqOf(from) <= 30 ? "bookings.edit" : "bookings.approve",
    requiredFields: [],
    requiresReason: true,
  })),
  ...OPERATIONAL.map((from) => ({
    from,
    to: "exception" as const,
    permission: "trips.edit",
    requiredFields: [],
    requiresReason: true,
  })),
  ...OPERATIONAL.map((to) => ({
    from: "exception" as const,
    to,
    permission: "trips.approve",
    requiredFields: [],
    requiresReason: true,
  })),
];

/** Next states a role may move a booking to (exceptions resume only to their origin). */
export function allowedTransitions(
  from: BookingState,
  permissions: readonly string[],
  exceptionFrom?: BookingState | null,
): BookingTransition[] {
  return BOOKING_TRANSITIONS.filter(
    (t) =>
      t.from === from &&
      permissions.includes(t.permission) &&
      (from !== "exception" || t.to === "cancelled" || t.to === exceptionFrom),
  );
}

export function bookingStateLabel(key: string): string {
  return BOOKING_STATES.find((s) => s.key === key)?.label ?? key;
}

/** Human booking reference parts: `TB-BK-000123`. */
export const REF_PREFIXES = {
  enquiry: "EN",
  quote: "QT",
  booking: "BK",
  shipper: "SH",
  transporter: "TR",
  ticket: "TK",
  invoice: "IN",
  payout: "PO",
} as const;

export function isRef(value: string, kind?: keyof typeof REF_PREFIXES): boolean {
  const prefix = kind ? REF_PREFIXES[kind] : "[A-Z]{2}";
  return new RegExp(`^TB-${prefix}-\\d{6,}$`).test(value);
}
