/**
 * Phase 6: trip control tower, exceptions and POD. Trip tables are read-only
 * for staff; every change goes through an `ops_*` database function that
 * checks the caller's permission, moves the booking through the state machine
 * and writes the audit row with a reason.
 */

/** Booking states a running trip can be in (plus exception). */
export type TripState =
  | "assigned"
  | "reached_pickup"
  | "loaded"
  | "in_transit"
  | "reached_drop"
  | "unloaded"
  | "pod_collected"
  | "exception";

export type TripSource = "call" | "whatsapp" | "agent" | "gps" | "driver_app" | "system";
export type DelayRisk = "none" | "low" | "medium" | "high";
export type Severity = "low" | "medium" | "high" | "critical";
export type CheckCallOutcome = "reached" | "on_the_way" | "delayed" | "issue" | "not_reachable";

export interface TripBoardItem {
  bookingId: string;
  tripId: string;
  ref: string;
  status: TripState;
  exceptionFromState: string | null;
  shipperName: string | null;
  fromCity: string | null;
  toCity: string | null;
  pickupWindowStart: string;
  vehicleNumber: string | null;
  driverName: string | null;
  driverPhoneMasked: string | null;
  transporterName: string | null;
  ownerId: string | null;
  ownerName: string | null;
  eta: string | null;
  delayRisk: DelayRisk;
  lastEventAt: string | null;
  lastSource: string | null;
  lastLocationText: string | null;
  lastLat: number | null;
  lastLng: number | null;
  nextCheckId: string | null;
  nextCheckDueAt: string | null;
  nextCheckRule: string | null;
  overdue: boolean;
  openExceptions: number;
  driverUpdatesToReview: number;
  detentionMinutes: number;
  podStatus: string | null;
}

export interface TripEvent {
  id: string;
  kind: string;
  state: string | null;
  locationText: string | null;
  lat: number | null;
  lng: number | null;
  eta: string | null;
  exceptionType: string | null;
  severity: string | null;
  source: string | null;
  confidence: number | null;
  payload: Record<string, unknown>;
  occurredAt: string;
  reviewedAt: string | null;
  by: string | null;
}

export interface CheckCall {
  id: string;
  dueAt: string;
  rule: string;
  doneAt: string | null;
  outcome: string | null;
  notes: string | null;
  assignedTo: string | null;
  escalatedAt: string | null;
}

export interface ChecklistItem {
  item: string;
  done: boolean;
}

export interface TripException {
  id: string;
  exceptionType: string;
  label: string;
  severity: Severity;
  blocksTrip: boolean;
  ownerId: string | null;
  ownerName: string | null;
  dueAt: string;
  checklist: ChecklistItem[];
  notes: string | null;
  status: "open" | "resolved";
  resolution: string | null;
  resolvedAt: string | null;
  raisedBySystem: boolean;
  ticketId: string | null;
  ticketRef: string | null;
  createdAt: string;
}

export interface PodFile {
  id: string;
  fileName: string;
  mimeType: string | null;
}

export interface Pod {
  id: string;
  status: "pending" | "verified" | "rejected";
  source: string;
  receivedBy: string | null;
  receivedAt: string | null;
  packagesReceived: number | null;
  shortageNotes: string | null;
  damageNotes: string | null;
  rejectionReason: string | null;
  verifiedAt: string | null;
  createdAt: string;
  submittedByMe: boolean;
  files: PodFile[];
}

export interface TrackingLink {
  id: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  views: number;
  lastViewedAt: string | null;
}

export interface TripMove {
  to: string;
  requiresReason: boolean;
  allowed: boolean;
}

export interface TripDetail {
  booking: {
    id: string;
    ref: string;
    /** A trip state, or a later one (pod_verified) once the trip is done. */
    status: string;
    exceptionFromState: string | null;
    statusChangedAt: string | null;
    pickupWindowStart: string;
    pickupWindowEnd: string | null;
    truckTypeSlug: string;
    material: string | null;
    packages: number | null;
    weightTonnes: number | null;
    instructions: string | null;
    shipperName: string | null;
    transporterName: string | null;
    fromCity: string | null;
    toCity: string | null;
    pickupAddress: string | null;
    dropAddress: string | null;
  };
  trip: {
    id: string;
    ownerId: string | null;
    ownerName: string | null;
    vehicleNumber: string | null;
    driverName: string | null;
    driverPhoneMasked: string | null;
    driverLanguages: string[];
    eta: string | null;
    delayRisk: DelayRisk;
    lastEventAt: string | null;
    lastSource: string | null;
    lastLocationText: string | null;
    lastLat: number | null;
    lastLng: number | null;
    startedAt: string | null;
    reachedPickupAt: string | null;
    loadedAt: string | null;
    reachedDropAt: string | null;
    unloadedAt: string | null;
    detentionFreeHours: { pickup: number; drop: number };
    detentionPickupMinutes: number;
    detentionDropMinutes: number;
    detentionRatePaisePerHour: number;
  };
  events: TripEvent[];
  checkCalls: CheckCall[];
  exceptions: TripException[];
  pods: Pod[];
  trackingLinks: TrackingLink[];
  moves: TripMove[];
  canApprove: boolean;
  canEdit: boolean;
}

/** One form for a check-call or any other trip update. */
export interface TripUpdateInput {
  bookingId: string;
  checkCallId?: string;
  outcome?: CheckCallOutcome;
  source?: "call" | "whatsapp" | "agent";
  locationText?: string;
  lat?: number;
  lng?: number;
  eta?: string;
  note?: string;
  stateTo?: string;
  notifyShipper?: boolean;
  issue?: { type: string; severity?: Severity; notes?: string };
  reviewEventId?: string;
}

export interface TripUpdateResult {
  status: string;
  exceptionId: string | null;
}

export interface ExceptionPlaybook {
  exceptionType: string;
  label: string;
  defaultSeverity: Severity;
  slaMinutes: number;
  blocksTrip: boolean;
  checklist: string[];
}

export interface PodInput {
  /** Files go under <account>/<booking>/ in the private POD bucket. */
  accountId: string;
  bookingId: string;
  receivedBy: string;
  receivedAt?: string;
  packagesReceived?: number;
  shortageNotes?: string;
  damageNotes?: string;
  files: File[];
}

export interface PodToVerify {
  podId: string;
  bookingId: string;
  ref: string;
  shipperName: string | null;
  receivedBy: string | null;
  receivedAt: string | null;
  packagesReceived: number | null;
  bookedPackages: number | null;
  shortageNotes: string | null;
  damageNotes: string | null;
  files: number;
  submittedBy: string | null;
  submittedAt: string;
  submittedByMe: boolean;
}

export interface CreatedTrackingLink {
  id: string;
  token: string;
  url: string;
  expiresAt: string;
}

/** The trip's papers: LR, signed LR and e-way bill (ops_trip_papers). */
export interface TripPapers {
  lr: { number: string; issuedAt: string; signed: boolean; signedAt: string | null } | null;
  canIssueLr: boolean;
  ewayBill: {
    number: string | null;
    validUntil: string | null;
    hasFile: boolean;
    at: string | null;
  };
}

export type TripPaperKind = "lr_pdf" | "lr_signed" | "eway_bill";

export type EwayAction = "create" | "vehicle" | "cancel";

/** What can be done through the GST provider, and what the form starts from (ops_eway_draft). */
export interface EwayDraft {
  /** Made by the mock provider: not valid on the road. */
  sample: boolean;
  canCreate: boolean;
  canCancel: boolean;
  canChangeVehicle: boolean;
  lastError: string | null;
  draft: {
    fromGstin: string | null;
    goods: string | null;
    vehicleNumber: string | null;
    fromPlace: string | null;
    toPlace: string | null;
    fromPincode: string | null;
    toPincode: string | null;
  };
}

export interface EwayBillSave {
  accountId: string;
  bookingId: string;
  number: string;
  validUntil?: string;
  file?: File;
}

export interface TripsApi {
  tripBoard: (accountId: string) => Promise<TripBoardItem[]>;
  tripDetail: (bookingId: string) => Promise<TripDetail>;
  updateTrip: (input: TripUpdateInput) => Promise<TripUpdateResult>;
  claimTrip: (bookingId: string, claim: boolean) => Promise<void>;
  rescheduleCheckCall: (id: string, dueAt: string, reason: string) => Promise<void>;
  exceptionPlaybooks: () => Promise<ExceptionPlaybook[]>;
  raiseException: (
    bookingId: string,
    type: string,
    severity: Severity | null,
    notes: string,
  ) => Promise<string>;
  updateException: (
    id: string,
    changes: { checklist?: ChecklistItem[]; ownerId?: string; severity?: Severity; notes?: string },
  ) => Promise<void>;
  resolveException: (id: string, resolution: string) => Promise<void>;
  submitPod: (input: PodInput) => Promise<string>;
  verifyPod: (podId: string, approve: boolean, reason?: string) => Promise<void>;
  podsToVerify: (accountId: string) => Promise<PodToVerify[]>;
  podFileUrl: (fileId: string) => Promise<{ url: string; mimeType: string | null }>;
  createTrackingLink: (bookingId: string, send: boolean) => Promise<CreatedTrackingLink>;
  tripPapers: (bookingId: string) => Promise<TripPapers>;
  /** Issues the LR for a booking loaded before LRs existed; returns its number. */
  issueLr: (bookingId: string) => Promise<string>;
  saveSignedLr: (input: { accountId: string; bookingId: string; file: File }) => Promise<void>;
  /** Saves a number made elsewhere, typed in by hand. */
  saveEwayBill: (input: EwayBillSave) => Promise<void>;
  ewayDraft: (bookingId: string) => Promise<EwayDraft>;
  /** Asks the GST provider; `details` are the fields of ops_begin_eway. */
  requestEwayBill: (
    bookingId: string,
    action: EwayAction,
    details?: Record<string, string>,
  ) => Promise<void>;
  /** A 10-minute link to the LR PDF or an uploaded paper (opening one is audited). */
  tripPaperUrl: (bookingId: string, kind: TripPaperKind) => Promise<string>;
  revokeTrackingLink: (id: string, reason: string) => Promise<void>;
  /** Calls `onChange` when a trip or check-call in the account changes. */
  subscribeTrips: (accountId: string, onChange: () => void) => () => void;
}
