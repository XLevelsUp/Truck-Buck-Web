/**
 * What the portal reads and writes. The app only talks to this interface: the
 * Supabase version (supabase-api.ts) in the browser, an in-memory one
 * (fake-api.ts) in tests and local development.
 *
 * Nothing here carries cost, margin or transporter data: the database's
 * portal_* functions never return them, and these schemas would drop them.
 */
import { z } from "zod";

export const MeSchema = z.object({
  phone_masked: z.string().nullable(),
  profile: z
    .object({
      full_name: z.string(),
      roles: z.array(z.string()),
      status: z.string(),
    })
    .nullable(),
  company: z
    .object({
      name: z.string(),
      gstin: z.string().nullable(),
      city: z.string().nullable(),
      ref: z.string(),
      role: z.string(),
    })
    .nullable(),
  next: z.enum(["sign_up", "blocked", "company", "truck_owner", "ready"]),
});
export type Me = z.infer<typeof MeSchema>;

export const CatalogueSchema = z.object({
  cities: z.array(z.object({ slug: z.string(), name: z.string(), state: z.string() })),
  trucks: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      payload_tonnes: z.coerce.number().nullable(),
      length_ft: z.coerce.number().nullable().optional(),
      body_type: z.string().nullable().optional(),
    }),
  ),
});
export type Catalogue = z.infer<typeof CatalogueSchema>;

export const PriceSchema = z.object({
  truck: z.object({ slug: z.string(), name: z.string() }),
  from: z.object({ slug: z.string(), name: z.string() }),
  to: z.object({ slug: z.string(), name: z.string() }),
  distance_km: z.number(),
  basis: z.enum(["market", "estimate"]),
  is_sample: z.boolean(),
  rate_paise: z.number().int(),
  low_paise: z.number().int(),
  high_paise: z.number().int(),
  pre_tax_paise: z.number().int(),
  gst_pct: z.number(),
  trip_count: z.number().int(),
  transit_hours: z.object({ min: z.number(), max: z.number() }),
  includes: z.array(z.string()),
  excludes: z.array(z.string()),
});
export type Price = z.infer<typeof PriceSchema>;

export const PICKUP_SLOTS = ["morning", "afternoon", "evening"] as const;
export const PAYMENT_OPTIONS = ["after_loading", "on_delivery"] as const;

export interface BookingInput {
  pickup_date: string;
  pickup_slot: (typeof PICKUP_SLOTS)[number];
  pickup_address: string;
  drop_address: string;
  material: string;
  weight_tonnes: number;
  payment_option: (typeof PAYMENT_OPTIONS)[number];
  contact_name?: string;
  contact_phone?: string;
  drop_contact_name?: string;
  drop_contact_phone?: string;
  instructions?: string;
}

export interface Route {
  from: string;
  to: string;
  truck: string;
}

export const BookingSchema = z.object({
  ref: z.string(),
  status: z.string(),
  status_changed_at: z.string().nullable(),
  created_at: z.string(),
  online: z.boolean(),
  truck_type: z.object({ slug: z.string().nullable(), name: z.string().nullable() }),
  from: z.object({ slug: z.string().nullable(), name: z.string().nullable() }),
  to: z.object({ slug: z.string().nullable(), name: z.string().nullable() }),
  pickup_address: z.string().nullable(),
  drop_address: z.string().nullable(),
  pickup_contact_name: z.string().nullable(),
  pickup_contact_phone: z.string().nullable(),
  drop_contact_name: z.string().nullable(),
  drop_contact_phone: z.string().nullable(),
  pickup_window_start: z.string().nullable(),
  pickup_window_end: z.string().nullable(),
  material: z.string().nullable(),
  weight_tonnes: z.coerce.number().nullable(),
  instructions: z.string().nullable(),
  payment_option: z.enum(PAYMENT_OPTIONS).nullable(),
  fare_paise: z.number().int().nullable(),
  gst_pct: z.coerce.number().nullable(),
  price_basis: z.string().nullable(),
  price_is_sample: z.boolean(),
  cancellation_charge_paise: z.number().int().nullable(),
  agent: z.object({ name: z.string() }).nullable(),
  truck: z
    .object({ vehicle_number: z.string().nullable(), driver: z.string().nullable() })
    .nullable(),
  truck_check: z
    .object({
      due_at: z.string(),
      answer: z.enum(["confirmed", "change_requested"]).nullable(),
      answered_at: z.string().nullable(),
      open: z.boolean(),
    })
    .nullable(),
  can_cancel: z.boolean(),
});
export type Booking = z.infer<typeof BookingSchema>;

/** A refusal the customer can act on: `code` is the database's hint. */
export class PortalError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
  ) {
    super(message);
    this.name = "PortalError";
  }
}

export interface PortalApi {
  /** True when a customer session exists (it may still need sign-up). */
  isSignedIn(): Promise<boolean>;
  onSignOut(listener: () => void): () => void;
  sendOtp(phoneE164: string, captchaToken?: string): Promise<void>;
  verifyOtp(phoneE164: string, code: string): Promise<void>;
  signOut(): Promise<void>;
  me(): Promise<Me>;
  signUp(input: { fullName: string; role: "shipper" | "transporter" }): Promise<void>;
  registerCompany(input: { company: string; city: string; gstin?: string }): Promise<Me>;
  catalogue(): Promise<Catalogue>;
  price(route: Route): Promise<Price>;
  createBooking(route: Route, booking: BookingInput): Promise<{ ref: string }>;
  bookings(): Promise<Booking[]>;
  booking(ref: string): Promise<Booking>;
  cancelBooking(ref: string, reason: string): Promise<Booking>;
  answerTruckCheck(ref: string, ok: boolean, note?: string): Promise<Booking>;
}
