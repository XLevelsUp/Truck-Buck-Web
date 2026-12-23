/**
 * Phase 5: dispatch desk. Every write goes through an `ops_*` database
 * function that checks the caller's permission, audits with a reason and
 * enforces the rules (one acceptance per booking, margin rule, valid truck
 * and driver). The browser only reads and calls those functions.
 */

export type BookingDispatchStatus = "confirmed" | "offered" | "accepted";

export interface DispatchQueueItem {
  id: string;
  ref: string;
  status: BookingDispatchStatus;
  pickupWindowStart: string;
  pickupWindowEnd: string | null;
  truckTypeSlug: string;
  shipperName: string | null;
  fromCity: string | null;
  toCity: string | null;
  farePaise: number;
  targetPaise: number | null;
  slaDueAt: string | null;
  offersPending: number;
  offersTotal: number;
  transporterName: string | null;
  transporterCostPaise: number | null;
  autoCascade: boolean;
  escalatedAt: string | null;
  material: string | null;
  weightTonnes: number | null;
}

/** A booking opened on the desk, including assigned ones (for a truck change). */
export interface DispatchBooking {
  id: string;
  ref: string;
  status: string;
  pickupWindowStart: string;
  truckTypeSlug: string;
  shipperName: string | null;
  fromCity: string | null;
  toCity: string | null;
  farePaise: number;
  transporterCostPaise: number | null;
  transporterId: string | null;
  transporterName: string | null;
  truckId: string | null;
  vehicleNumber: string | null;
  driverId: string | null;
  driverName: string | null;
}

export interface ScorePart {
  key: string;
  label: string;
  points: number;
  max: number;
  detail: string;
}

export interface DispatchCandidate {
  transporterId: string;
  ref: string;
  name: string;
  homeCity: string | null;
  score: number;
  breakdown: ScorePart[];
  trucksReady: number;
  laneTrips: number;
  declaredLane: boolean;
  acceptancePct: number | null;
  onTimePct: number | null;
  rating: number | null;
  lastTripAt: string | null;
  activeTrips: number;
  preferred: boolean;
  avgCostPaise: number | null;
  homeKm: number | null;
  /** Status of this transporter's latest offer on the booking, if any. */
  offerStatus: string | null;
  phoneMasked: string | null;
}

export type OfferStatus =
  "pending" | "accepted" | "declined" | "countered" | "expired" | "withdrawn";
export type OfferChannel = "whatsapp" | "call";
export type OfferOutcome = "accepted" | "declined" | "countered" | "no_answer" | "call_back";

export interface BookingOffer {
  id: string;
  transporterId: string;
  transporterName: string;
  transporterRef: string;
  phoneMasked: string | null;
  offeredRatePaise: number;
  counterRatePaise: number | null;
  acceptedRatePaise: number | null;
  channel: string;
  status: OfferStatus;
  declineReason: string | null;
  callOutcome: "no_answer" | "call_back" | null;
  callBackAt: string | null;
  expiresAt: string | null;
  respondedAt: string | null;
  createdAt: string;
  score: number | null;
  batch: number;
  approvalStatus: "pending" | "approved" | "rejected" | null;
}

export interface OfferInput {
  bookingId: string;
  transporterIds: string[];
  ratePaise: number;
  channel: OfferChannel;
  autoCascade: boolean;
}

export interface OfferResponseInput {
  offerId: string;
  outcome: OfferOutcome;
  reason?: string;
  counterPaise?: number;
  callBackAt?: string;
}

export interface AssignableTruck {
  id: string;
  vehicleNumber: string;
  truckTypeSlug: string;
  status: string;
  ok: boolean;
  reason: string | null;
}

export interface AssignableDriver {
  id: string;
  name: string;
  phoneMasked: string | null;
  languages: string[];
  licenceExpiry: string | null;
  ok: boolean;
  reason: string | null;
}

export interface Assignable {
  trucks: AssignableTruck[];
  drivers: AssignableDriver[];
}

export interface CounterApproval {
  id: string;
  offerId: string;
  bookingId: string | null;
  bookingRef: string | null;
  transporterName: string | null;
  requestedByName: string | null;
  counterPaise: number;
  /** Highest cost allowed without approval (fare minus the minimum margin). */
  maxPaise: number;
  targetPaise: number;
  reason: string;
  createdAt: string;
}

export interface DispatchMetricsRow {
  day: string;
  assigned: number;
  avgMinutesToAssign: number | null;
  avgOffersPerAssignment: number | null;
  avgMarginPct: number | null;
}

/** A booking on the truck owners' load board (Phase 6). */
export interface LoadBoardState {
  open: boolean;
  /** null: follows the account setting (auto_open). */
  setting: boolean | null;
  autoOpen: boolean;
  /** The rate owners see: the board rate if set, else the target cost. */
  ratePaise: number | null;
  rateSet: boolean;
  targetPaise: number | null;
  acceptedOnPortal: boolean;
}

export interface DispatchApi {
  dispatchQueue: (accountId: string) => Promise<DispatchQueueItem[]>;
  dispatchBooking: (accountId: string, bookingId: string) => Promise<DispatchBooking | null>;
  dispatchCandidates: (bookingId: string) => Promise<DispatchCandidate[]>;
  bookingOffers: (bookingId: string) => Promise<BookingOffer[]>;
  offerBooking: (input: OfferInput) => Promise<number>;
  recordOfferResponse: (input: OfferResponseInput) => Promise<void>;
  acceptCounter: (offerId: string) => Promise<void>;
  requestCounterApproval: (offerId: string, reason: string) => Promise<string>;
  withdrawOffer: (offerId: string, reason: string) => Promise<void>;
  assignable: (bookingId: string) => Promise<Assignable>;
  assignTruck: (
    bookingId: string,
    truckId: string,
    driverId: string,
    eta?: string,
  ) => Promise<void>;
  changeAssignment: (
    bookingId: string,
    truckId: string,
    driverId: string,
    reason: string,
  ) => Promise<void>;
  listCounterApprovals: (accountId: string) => Promise<CounterApproval[]>;
  dispatchMetrics: (accountId: string, from: string, to: string) => Promise<DispatchMetricsRow[]>;
  loadBoard: (bookingId: string) => Promise<LoadBoardState>;
  /** ratePaise null: owners see the target cost. */
  setLoadBoard: (
    bookingId: string,
    open: boolean,
    ratePaise: number | null,
  ) => Promise<LoadBoardState>;
}
