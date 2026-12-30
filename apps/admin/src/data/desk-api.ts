/**
 * Phase 4 (booking desk) data access: enquiries inbox, places and fare
 * quotes (fare-quote Edge Function), shipper context, booking creation,
 * fare approvals, quote sending (quote-pdf Edge Function), board, timeline.
 * Part of ConsoleApi.
 */

import type { City } from "@truckbuck/utils";

export type EnquiryStatus = "new" | "contacted" | "quoted" | "converted" | "lost";
export type EnquirySource = "website" | "call" | "whatsapp" | "manual";
export type InboxScope = "mine" | "queue" | "open";
export type ConfirmedVia = "call" | "whatsapp" | "link";
export type LoadingBy = "shipper" | "transporter" | "truckbuck";

export interface EnquiryRow {
  id: string;
  ref: string;
  source: EnquirySource;
  contactName: string | null;
  phoneMasked: string | null;
  pickupText: string | null;
  dropText: string | null;
  truckTypeSlug: string | null;
  pickupDate: string | null;
  status: EnquiryStatus;
  assignedTo: string | null;
  assigneeName: string | null;
  firstContactDueAt: string | null;
  createdAt: string;
  shipperId: string | null;
}

export interface NewEnquiryInput {
  accountId: string;
  source: Exclude<EnquirySource, "website">;
  contactName: string;
  phoneE164: string | null;
  pickupText: string | null;
  dropText: string | null;
  truckTypeSlug: string | null;
  pickupDate: string | null;
}

export interface PlaceSuggestion {
  placeId: string;
  primary: string;
  secondary: string;
}

export interface Place {
  placeId: string | null;
  label: string;
  city: string;
  lat: number;
  lng: number;
}

export interface QuoteRequest {
  accountId: string;
  truckType: string;
  pickup: Place;
  drop: Place;
  pickupAt: string;
  shipperId?: string | null;
  enquiryId?: string | null;
  weightTonnes?: number | null;
}

export interface FareQuote {
  id: string;
  ref: string | null;
  validUntil: string | null;
  suggestedFarePaise: number;
  /** Lowest fare this agent may save without an approval. */
  floorPaise: number;
  fareLimitPct: number;
  targetCostPaise: number;
  gstPct: number;
  distanceKm: number;
  distanceSource: "google" | "approximate";
  transitHours: { min: number; max: number };
  contract: boolean;
  /** Where the suggested fare came from. */
  basis: "contract" | "market" | "estimate";
  /** What the website shows for this lane and truck, GST included. Null when a city is not served. */
  website: {
    ratePaise: number;
    lowPaise: number;
    highPaise: number;
    basis: "market" | "estimate";
    tripCount: number;
    lastTripDate: string | null;
  } | null;
}

export interface ShipperContext {
  id: string;
  ref: string;
  name: string;
  status: string;
  notes: string | null;
  /** False: no customer gets credit, and the days and limit below are ignored. */
  creditEnabled: boolean;
  creditTermsDays: number;
  creditLimitPaise: number;
  preferredLanguage: string;
  duesPaise: number;
  recent: {
    id: string;
    ref: string;
    status: string;
    pickup: string;
    truck: string;
    farePaise: number;
    fromCity: string | null;
    toCity: string | null;
  }[];
  preferredTransporters: { id: string; name: string; trips: number }[];
  addresses: {
    id: string;
    label: string;
    address: string;
    city: string;
    lat: number | null;
    lng: number | null;
    placeId: string | null;
  }[];
}

export interface StopInput {
  addressId?: string | null;
  address: string;
  city: string;
  lat?: number | null;
  lng?: number | null;
  contactName?: string | null;
  contactPhoneE164?: string | null;
}

export interface BookingDraft {
  accountId: string;
  quoteId: string;
  enquiryId?: string | null;
  shipperId: string;
  truckTypeSlug: string;
  pickupWindowStart: string;
  pickupWindowEnd?: string | null;
  material?: string | null;
  weightTonnes?: number | null;
  packages?: number | null;
  loadingBy?: LoadingBy | null;
  unloadingBy?: LoadingBy | null;
  instructions?: string | null;
  paymentTermsDays?: number;
  farePaise: number;
  quantity: number;
  confirmedVia: ConfirmedVia;
  confirmationRef?: string | null;
  /** Why an approver books for a shipper on hold or over the credit limit. */
  creditReason?: string;
  pickup: StopInput;
  drop: StopInput;
}

export interface FareApproval {
  id: string;
  quoteId: string;
  quoteRef: string | null;
  route: string | null;
  requestedByName: string | null;
  requestedFarePaise: number;
  floorPaise: number;
  suggestedPaise: number;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  decisionNote: string | null;
  createdAt: string;
}

export interface TimelineEntry {
  at: string;
  kind: string;
  title: string;
  detail: string | null;
  actor: string | null;
}

export interface BookingCard {
  id: string;
  ref: string;
  status: string;
  pickupWindowStart: string;
  truckTypeSlug: string;
  shipperName: string | null;
  fromCity: string | null;
  toCity: string | null;
  farePaise: number;
  slaDueAt: string | null;
}

export interface BoardFilters {
  accountId: string;
  truckType?: string;
  pickupFrom?: string;
  pickupTo?: string;
  slaBreachedOnly?: boolean;
}

/** What "Book again" copies from a past booking (everything except the date). */
export interface BookingTemplate {
  shipperId: string;
  shipperName: string | null;
  truckTypeSlug: string;
  material: string | null;
  weightTonnes: number | null;
  packages: number | null;
  loadingBy: LoadingBy | null;
  unloadingBy: LoadingBy | null;
  instructions: string | null;
  paymentTermsDays: number;
  pickup: StopInput | null;
  drop: StopInput | null;
}

export interface TruckTypeOption {
  slug: string;
  name: string;
  payloadTonnes: number | null;
}

export interface CancellationQuote {
  allowed: boolean;
  chargePaise: number | null;
  label: string | null;
  sample: boolean;
}

export interface DeskApi {
  listTruckTypes: () => Promise<TruckTypeOption[]>;
  /** Served cities, A to Z. */
  listCities: () => Promise<City[]>;
  listEnquiryInbox: (
    accountId: string,
    scope: InboxScope,
    staffId: string,
  ) => Promise<EnquiryRow[]>;
  createEnquiry: (input: NewEnquiryInput) => Promise<string>;
  claimEnquiry: (id: string, claim: boolean) => Promise<void>;
  setEnquiryStatus: (
    id: string,
    status: "contacted" | "lost",
    lostReason?: string,
  ) => Promise<void>;
  getEnquiry: (accountId: string, id: string) => Promise<EnquiryRow | null>;

  placeSuggestions: (
    accountId: string,
    query: string,
    session: string,
    signal?: AbortSignal,
  ) => Promise<PlaceSuggestion[]>;
  placeDetails: (accountId: string, placeId: string, session: string) => Promise<Place>;
  priceTrip: (request: QuoteRequest) => Promise<FareQuote>;
  shipperContext: (shipperId: string) => Promise<ShipperContext>;
  createBooking: (draft: BookingDraft) => Promise<string[]>;
  bookingTemplate: (accountId: string, bookingId: string) => Promise<BookingTemplate | null>;

  requestFareApproval: (quoteId: string, farePaise: number, reason: string) => Promise<string>;
  latestFareApproval: (quoteId: string) => Promise<FareApproval | null>;
  listFareApprovals: (accountId: string) => Promise<FareApproval[]>;
  decideFareApproval: (id: string, approve: boolean, note?: string) => Promise<void>;
  sendQuote: (quoteId: string, farePaise: number) => Promise<{ ref: string; url: string | null }>;

  bookingBoard: (filters: BoardFilters) => Promise<BookingCard[]>;
  bookingTimeline: (bookingId: string) => Promise<TimelineEntry[]>;
  /** The slab charge for cancelling now; the same figure the customer portal shows. */
  cancellationQuote: (bookingId: string) => Promise<CancellationQuote>;
  /** chargePaise null: the slab charge applies; a number: the charge staff decided. */
  cancelBooking: (bookingId: string, reason: string, chargePaise: number | null) => Promise<void>;
}
