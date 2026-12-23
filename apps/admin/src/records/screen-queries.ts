import type { RecordScreen } from "@/data/foundation-api";

/**
 * How each record screen is queried. Columns are listed explicitly: staff
 * have no SELECT on raw phone columns, so `select *` would be refused.
 * Embedded relations use the tables' composite foreign keys.
 */
export interface ScreenQuery {
  table: string;
  /** Permission module (view / export checks, audit history). */
  module: string;
  listSelect: string;
  detailSelect: string;
  /** Columns matched (ILIKE) by the free-text box. */
  textColumns: string[];
  /** Columns that may be filtered by equality from the URL. */
  filterColumns: string[];
  orderBy: { column: string; ascending: boolean };
  /** Lists leave out records merged into another (shippers, transporters). */
  hideMerged?: boolean;
}

export const SCREEN_QUERIES: Record<RecordScreen, ScreenQuery> = {
  enquiries: {
    table: "enquiries",
    module: "enquiries",
    listSelect:
      "id, ref, created_at, source, contact_name, phone_masked, pickup_text, drop_text, truck_type_slug, pickup_date, status, assigned_to, first_contact_due_at, updated_at",
    detailSelect:
      "id, ref, created_at, source, lead_id, contact_name, phone_masked, pickup_text, drop_text, truck_type_slug, pickup_date, material, weight_tonnes, status, lost_reason, assigned_to, first_contact_due_at, updated_at",
    textColumns: ["ref", "contact_name", "pickup_text", "drop_text"],
    filterColumns: ["status", "source"],
    orderBy: { column: "created_at", ascending: false },
  },
  bookings: {
    table: "bookings",
    module: "bookings",
    listSelect:
      "id, ref, status, pickup_window_start, truck_type_slug, material, shipper_fare_paise, margin_paise, sla_due_at, updated_at, shipper:shippers(name), transporter:transporters(name)",
    detailSelect:
      "id, ref, status, status_reason, status_changed_at, sla_due_at, exception_from_state, pickup_window_start, pickup_window_end, truck_type_slug, material, weight_tonnes, packages, loading_by, unloading_by, instructions, payment_terms_days, shipper_fare_paise, transporter_cost_paise, margin_paise, confirmed_via, payment_option, price_basis, price_is_sample, truck_check_due_at, truck_check, truck_check_at, truck_check_note, created_at, updated_at, owner:staff!bookings_owner_staff_id_fkey(full_name), shipper:shippers(id, ref, name), transporter:transporters(id, ref, name), truck:trucks(vehicle_number), driver:drivers(name, phone_masked), booking_stops(seq, kind, address, city, contact_name, contact_phone_masked)",
    textColumns: ["ref", "material"],
    filterColumns: ["status", "truck_type_slug"],
    orderBy: { column: "pickup_window_start", ascending: false },
  },
  shippers: {
    table: "shippers",
    module: "shippers",
    listSelect:
      "id, ref, name, gstin, status, credit_terms_days, credit_limit_paise, preferred_language, tags, updated_at",
    detailSelect:
      "id, ref, name, legal_name, gstin, pan, status, credit_terms_days, credit_limit_paise, preferred_language, tags, notes, usual_lanes, merged_into, created_at, updated_at, shipper_contacts(id, name, designation, phone_masked, whatsapp_opt_in, preferred_language, is_primary), shipper_addresses(id, label, address, city, pincode, landmark)",
    textColumns: ["ref", "name", "legal_name", "gstin"],
    filterColumns: ["status", "preferred_language"],
    orderBy: { column: "name", ascending: true },
    hideMerged: true,
  },
  transporters: {
    table: "transporters",
    module: "transporters",
    listSelect: "id, ref, name, owner_name, home_city, status, fleet_size, rating, updated_at",
    detailSelect:
      "id, ref, name, owner_name, gstin, pan, home_city, status, status_reason, fleet_size, rating, referral_code, notes, merged_into, created_at, updated_at, transporter_contacts(id, name, phone_masked, preferred_language, is_primary), trucks(id, vehicle_number, truck_type_slug, status, blocked_reason, insurance_expiry, permit_expiry, fitness_expiry, rc_expiry), drivers(id, name, phone_masked, licence_expiry, languages, status)",
    textColumns: ["ref", "name", "owner_name", "home_city", "gstin"],
    filterColumns: ["status", "home_city"],
    orderBy: { column: "name", ascending: true },
    hideMerged: true,
  },
  tickets: {
    table: "tickets",
    module: "tickets",
    listSelect: "id, ref, subject, category, priority, side, status, due_at, updated_at",
    detailSelect:
      "id, ref, subject, category, sub_category, priority, side, status, due_at, resolution_code, amount_impact_paise, owner_id, created_at, updated_at",
    textColumns: ["ref", "subject"],
    filterColumns: ["status", "priority", "category"],
    orderBy: { column: "updated_at", ascending: false },
  },
};

/** Escapes a value for a PostgREST `or=(col.ilike.*v*)` filter. */
export function ilikePattern(text: string): string {
  return `*${text.replace(/[,()*%_\\]/g, " ").trim()}*`;
}
