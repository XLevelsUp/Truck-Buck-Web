/**
 * Pure helpers for the trip tower: board lanes, labels and the check-call
 * form's allowed moves. Kept free of React so unit tests cover them directly.
 */
import type { TripBoardItem, TripDetail, TripMove } from "@/data/trips-api";

export type LaneKey =
  | "overdue"
  | "exception"
  | "to_pickup"
  | "at_pickup"
  | "loaded"
  | "in_transit"
  | "at_drop"
  | "pod_pending"
  | "pod_to_verify";

export interface Lane {
  key: LaneKey;
  label: string;
  trips: TripBoardItem[];
}

const LANE_OF_STATE: Record<string, LaneKey> = {
  assigned: "to_pickup",
  reached_pickup: "at_pickup",
  loaded: "loaded",
  in_transit: "in_transit",
  reached_drop: "at_drop",
  unloaded: "pod_pending",
  pod_collected: "pod_to_verify",
  exception: "exception",
};

export const LANE_LABELS: Record<LaneKey, string> = {
  overdue: "Overdue",
  exception: "Stopped (exception)",
  to_pickup: "To pickup",
  at_pickup: "At pickup, loading",
  loaded: "Loaded",
  in_transit: "In transit",
  at_drop: "At drop, unloading",
  pod_pending: "POD pending",
  pod_to_verify: "POD to verify",
};

const LANE_ORDER: LaneKey[] = [
  "overdue",
  "exception",
  "to_pickup",
  "at_pickup",
  "loaded",
  "in_transit",
  "at_drop",
  "pod_pending",
  "pod_to_verify",
];

/** Most urgent first: overdue first, then the next check-call due, then pickup time. */
function byUrgency(a: TripBoardItem, b: TripBoardItem): number {
  const due = (t: TripBoardItem) => (t.nextCheckDueAt ? Date.parse(t.nextCheckDueAt) : Infinity);
  return due(a) - due(b) || Date.parse(a.pickupWindowStart) - Date.parse(b.pickupWindowStart);
}

/**
 * Groups the board into lanes. An overdue trip (and one stopped by an
 * exception) sits only in its own lane at the top, so nothing shows twice.
 * Empty lanes are kept so the counts read the same every time.
 */
export function groupTrips(trips: readonly TripBoardItem[]): Lane[] {
  const lanes = new Map<LaneKey, TripBoardItem[]>(LANE_ORDER.map((k) => [k, []]));
  for (const trip of trips) {
    const key: LaneKey =
      trip.status === "exception"
        ? "exception"
        : trip.overdue
          ? "overdue"
          : (LANE_OF_STATE[trip.status] ?? "in_transit");
    lanes.get(key)?.push(trip);
  }
  return LANE_ORDER.map((key) => ({
    key,
    label: LANE_LABELS[key],
    trips: [...(lanes.get(key) ?? [])].sort(byUrgency),
  }));
}

/** The flat order j / k walk through: lane by lane, as shown. */
export function flattenLanes(lanes: readonly Lane[]): TripBoardItem[] {
  return lanes.flatMap((lane) => lane.trips);
}

/** My check-call queue: trips I own (or nobody owns) with a check-call, due soonest first. */
export function myCheckCalls(trips: readonly TripBoardItem[], staffId: string): TripBoardItem[] {
  return trips
    .filter((t) => t.nextCheckDueAt && (t.ownerId === staffId || t.ownerId === null))
    .sort((a, b) => Date.parse(a.nextCheckDueAt ?? "") - Date.parse(b.nextCheckDueAt ?? ""));
}

const STATE_LABELS: Record<string, string> = {
  assigned: "Assigned",
  reached_pickup: "Reached pickup",
  loaded: "Loaded",
  in_transit: "In transit",
  reached_drop: "Reached drop",
  unloaded: "Unloaded",
  pod_collected: "POD collected",
  pod_verified: "POD verified",
  exception: "Exception",
};

export function stateLabel(state: string): string {
  return STATE_LABELS[state] ?? state.replaceAll("_", " ");
}

const RULE_LABELS: Record<string, string> = {
  before_pickup: "Before pickup",
  loading_end: "Loading should be done",
  transit: "In-transit check",
  before_eta: "Before ETA",
  unloading_end: "Unloading should be done",
  pod_chase: "Chase the POD",
  retry: "Retry (no answer)",
};

export function ruleLabel(rule: string | null): string {
  if (!rule) return "—";
  return RULE_LABELS[rule] ?? rule.replaceAll("_", " ");
}

/** Moves the check-call form offers: only the ones this person may make. */
export function allowedMoves(moves: readonly TripMove[]): TripMove[] {
  return moves.filter((m) => m.allowed && m.to !== "pod_collected");
}

export const OUTCOMES = [
  { value: "reached", label: "Reached / done" },
  { value: "on_the_way", label: "On the way" },
  { value: "delayed", label: "Delayed" },
  { value: "issue", label: "Issue (raise an exception)" },
  { value: "not_reachable", label: "Not reachable" },
] as const;

/** Text tone for delay risk; the words carry the meaning, colour only reinforces. */
export function riskTone(risk: string): "danger" | "warning" | "muted" {
  if (risk === "high") return "danger";
  if (risk === "medium" || risk === "low") return "warning";
  return "muted";
}

export const SOURCE_LABELS: Record<string, string> = {
  call: "Call",
  whatsapp: "WhatsApp",
  agent: "Agent",
  gps: "GPS",
  fastag: "FASTag",
  driver_app: "Driver app",
  system: "System",
};

/** Who sent a POD in (pods.source). */
export const POD_SOURCE_LABELS: Record<string, string> = {
  agent: "our team",
  whatsapp: "WhatsApp",
  driver_app: "the driver app",
  shipper: "the customer portal",
  owner: "the truck owner portal",
};

/** Can a POD be added now: unloaded, or the last one was rejected. */
export function podOpen(detail: TripDetail): boolean {
  return (
    detail.booking.status === "unloaded" ||
    (detail.booking.status === "pod_collected" && detail.pods[0]?.status === "rejected")
  );
}

/** Booking states that have (or had) a running trip. */
export const TRIP_STATES = new Set([
  "assigned",
  "reached_pickup",
  "loaded",
  "in_transit",
  "reached_drop",
  "unloaded",
  "pod_collected",
  "pod_verified",
  "invoiced",
  "paid",
  "settled",
  "closed",
  "exception",
]);

/** Trip moves are made in the trip tower, which logs the event, check-call and shipper message. */
export const TRIP_MOVES = new Set([
  "reached_pickup",
  "loaded",
  "in_transit",
  "reached_drop",
  "unloaded",
  "pod_collected",
  "pod_verified",
  "exception",
]);
