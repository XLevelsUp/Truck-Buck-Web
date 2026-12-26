import type { ReactNode } from "react";

import { BOOKING_STATES, bookingStateLabel } from "@truckbuck/types/booking-states";
import { formatINR } from "@truckbuck/utils";

import { MiniTable } from "@/components/mini-table";
import { StatusBadge } from "@/components/status-badge";
import type { RecordRow, RecordScreen } from "@/data/console-api";
import { formatAgo, formatFullIST, formatShortIST, humanize } from "@/lib/format";

/**
 * What each record screen shows. Queries live in screen-queries.ts; this file
 * is the presentation: list columns, filters, record facts and sections.
 */

export interface ListColumn {
  header: string;
  cell: (row: RecordRow) => ReactNode;
  /** Plain value for CSV export. */
  csv: (row: RecordRow) => string;
  width?: number;
}

export interface ListFilter {
  key: string;
  label: string;
  options: readonly { value: string; label: string }[];
}

export interface Fact {
  label: string;
  value: (row: RecordRow) => ReactNode;
}

export interface Section {
  title: string;
  render: (row: RecordRow) => ReactNode;
}

export interface ScreenView {
  title: string;
  description: string;
  /** Route base, e.g. /bookings. */
  path: string;
  /** audit.log table name for the History tab. */
  table: string;
  columns: ListColumn[];
  filters: ListFilter[];
  recordTitle: (row: RecordRow) => string;
  facts: Fact[];
  sections?: Section[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const str = (value: unknown): string =>
  value === null || value === undefined
    ? ""
    : typeof value === "string"
      ? value
      : JSON.stringify(value);
const get = (row: RecordRow, key: string): unknown => row[key];
const nested = (row: RecordRow, key: string, field: string): unknown => {
  const value = row[key];
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[field]
    : undefined;
};
const list = (row: RecordRow, key: string): Record<string, unknown>[] =>
  Array.isArray(row[key]) ? (row[key] as Record<string, unknown>[]) : [];

const text = (key: string, header: string, width?: number): ListColumn => ({
  header,
  cell: (row) => <span className="block max-w-56 truncate">{str(get(row, key)) || "—"}</span>,
  csv: (row) => str(get(row, key)),
  ...(width ? { width } : {}),
});
const ref = (): ListColumn => ({
  header: "Ref",
  cell: (row) => <span className="font-mono text-xs">{str(row.ref)}</span>,
  csv: (row) => str(row.ref),
  width: 110,
});
const status = (key = "status", label: (v: string) => string = humanize): ListColumn => ({
  header: "Status",
  cell: (row) =>
    get(row, key) ? (
      <StatusBadge status={str(get(row, key))} label={label(str(get(row, key)))} />
    ) : (
      "—"
    ),
  csv: (row) => str(get(row, key)),
  width: 110,
});
const when = (key: string, header: string, mode: "ago" | "short" = "ago"): ListColumn => ({
  header,
  cell: (row) => {
    const value = str(get(row, key));
    if (!value) return "—";
    return (
      <time dateTime={value} title={`${formatFullIST(value)} IST`}>
        {mode === "ago" ? formatAgo(value) : formatShortIST(value)}
      </time>
    );
  },
  csv: (row) => str(get(row, key)),
  width: 110,
});
const money = (key: string, header: string): ListColumn => ({
  header,
  cell: (row) => {
    const value = get(row, key);
    return typeof value === "number" ? (
      <span className="tabular-nums">{formatINR(value, { wholeRupees: true })}</span>
    ) : (
      "—"
    );
  },
  csv: (row) => {
    const value = get(row, key);
    return typeof value === "number" ? String(value / 100) : "";
  },
  width: 100,
});

const factText = (label: string, key: string): Fact => ({
  label,
  value: (row) => str(get(row, key)) || "—",
});
const factWhen = (label: string, key: string): Fact => ({
  label,
  value: (row) => (str(get(row, key)) ? `${formatFullIST(str(get(row, key)))} IST` : "—"),
});
const factMoney = (label: string, key: string): Fact => ({
  label,
  value: (row) => {
    const value = get(row, key);
    return typeof value === "number" ? formatINR(value) : "—";
  },
});
const options = (values: readonly string[], label: (v: string) => string = humanize) =>
  values.map((value) => ({ value, label: label(value) }));

/** For the filter only. The older types are no longer offered but old bookings use them. */
const TRUCK_TYPES = {
  "open-19ft": "Open body 19 ft",
  "mcv-20ft": "20 ft",
  "truck-22ft": "22 ft",
  "truck-24ft": "24 ft",
  "container-32ft-sxl": "32 ft SXL",
  "container-32ft": "32 ft MXL",
  "open-10-tyre": "10 tyre",
  "open-12-tyre": "12 tyre",
  "open-14-tyre": "14 tyre",
  "open-16-tyre": "16 tyre",
  "trailer-40ft": "Trailer 40 ft",
  "mini-truck": "Mini truck (old)",
  "pickup-8ft": "Pickup 8 ft (old)",
  "lcv-14ft": "LCV 14 ft (old)",
  "lcv-17ft": "LCV 17 ft (old)",
  "open-body-22ft": "Open body 22 ft (old)",
  "reefer-20ft": "Refrigerated 20 ft (old)",
};

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

export const SCREEN_VIEWS: Record<RecordScreen, ScreenView> = {
  enquiries: {
    title: "Enquiries",
    description: "Shipper enquiries from the website, calls and WhatsApp. Phones are masked.",
    path: "/enquiries",
    table: "enquiries",
    columns: [
      ref(),
      when("created_at", "Received"),
      text("contact_name", "Contact"),
      { ...text("phone_masked", "Phone"), width: 120 },
      text("source", "Source", 80),
      {
        header: "Route",
        cell: (row) => (
          <span className="block max-w-64 truncate">
            {[str(row.pickup_text), str(row.drop_text)].filter(Boolean).join(" → ") || "—"}
          </span>
        ),
        csv: (row) => [str(row.pickup_text), str(row.drop_text)].filter(Boolean).join(" -> "),
      },
      text("truck_type_slug", "Truck", 100),
      status(),
      when("first_contact_due_at", "Contact by", "short"),
    ],
    filters: [
      {
        key: "status",
        label: "Status",
        options: options(["new", "contacted", "quoted", "converted", "lost"]),
      },
      {
        key: "source",
        label: "Source",
        options: options(["website", "call", "whatsapp", "manual"]),
      },
    ],
    recordTitle: (row) => str(row.contact_name) || str(row.ref),
    facts: [
      factText("Source", "source"),
      factText("Phone", "phone_masked"),
      factText("Pickup", "pickup_text"),
      factText("Drop", "drop_text"),
      factText("Truck", "truck_type_slug"),
      factText("Pickup date", "pickup_date"),
      factText("Material", "material"),
      factText("Weight (t)", "weight_tonnes"),
      factText("Lost reason", "lost_reason"),
      factWhen("Contact by", "first_contact_due_at"),
      factWhen("Received", "created_at"),
    ],
  },
  bookings: {
    title: "Bookings",
    description: "Every booking and its state. Status changes go through the state machine.",
    path: "/bookings",
    table: "bookings",
    columns: [
      ref(),
      {
        header: "Shipper",
        cell: (row) => (
          <span className="block max-w-48 truncate">
            {str(nested(row, "shipper", "name")) || "—"}
          </span>
        ),
        csv: (row) => str(nested(row, "shipper", "name")),
      },
      when("pickup_window_start", "Pickup", "short"),
      text("truck_type_slug", "Truck", 100),
      text("material", "Material"),
      money("shipper_fare_paise", "Fare"),
      money("margin_paise", "Margin"),
      {
        header: "Transporter",
        cell: (row) => (
          <span className="block max-w-40 truncate">
            {str(nested(row, "transporter", "name")) || "—"}
          </span>
        ),
        csv: (row) => str(nested(row, "transporter", "name")),
      },
      status("status", bookingStateLabel),
      when("sla_due_at", "Due", "short"),
    ],
    filters: [
      {
        key: "status",
        label: "State",
        options: BOOKING_STATES.map((s) => ({ value: s.key, label: s.label })),
      },
      {
        key: "truck_type_slug",
        label: "Truck",
        options: Object.entries(TRUCK_TYPES).map(([value, label]) => ({ value, label })),
      },
    ],
    recordTitle: (row) => str(nested(row, "shipper", "name")) || str(row.ref),
    facts: [
      { label: "State", value: (row) => bookingStateLabel(str(row.status)) },
      factText("Reason", "status_reason"),
      factWhen("Due by (SLA)", "sla_due_at"),
      factWhen("Pickup from", "pickup_window_start"),
      factWhen("Pickup until", "pickup_window_end"),
      factText("Truck type", "truck_type_slug"),
      factText("Material", "material"),
      factText("Weight (t)", "weight_tonnes"),
      factText("Packages", "packages"),
      factText("Loading by", "loading_by"),
      factText("Unloading by", "unloading_by"),
      factText("Instructions", "instructions"),
      {
        label: "Booked",
        value: (row) =>
          str(row.confirmed_via) === "portal"
            ? "Online by the customer"
            : humanize(str(row.confirmed_via)) || "—",
      },
      { label: "Owner", value: (row) => str(nested(row, "owner", "full_name")) || "—" },
      factMoney("Shipper fare", "shipper_fare_paise"),
      {
        label: "Fare source",
        value: (row) =>
          [
            humanize(str(row.price_basis)),
            row.price_is_sample === true ? "SAMPLE rate, not a real price" : "",
          ]
            .filter(Boolean)
            .join(" · ") || "—",
      },
      {
        label: "Customer pays",
        value: (row) =>
          ({ after_loading: "After loading", on_delivery: "On delivery" })[
            str(row.payment_option) as "after_loading" | "on_delivery"
          ] ?? "—",
      },
      {
        label: "Truck check",
        value: (row) => {
          const answer = str(row.truck_check);
          if (answer === "confirmed") return "Customer confirmed the truck";
          if (answer === "change_requested")
            return `Customer asked for a change: ${str(row.truck_check_note)}`;
          const due = str(row.truck_check_due_at);
          return due ? `Waiting for the customer until ${formatFullIST(due)} IST` : "—";
        },
      },
      factMoney("Transporter cost", "transporter_cost_paise"),
      factMoney("Margin", "margin_paise"),
      { label: "Transporter", value: (row) => str(nested(row, "transporter", "name")) || "—" },
      { label: "Vehicle", value: (row) => str(nested(row, "truck", "vehicle_number")) || "—" },
      {
        label: "Driver",
        value: (row) =>
          [str(nested(row, "driver", "name")), str(nested(row, "driver", "phone_masked"))]
            .filter(Boolean)
            .join(" · ") || "—",
      },
    ],
    sections: [
      {
        title: "Stops",
        render: (row) => (
          <MiniTable
            rows={list(row, "booking_stops")}
            columns={[
              ["seq", "#"],
              ["kind", "Stop"],
              ["address", "Address"],
              ["city", "City"],
              ["contact_name", "Contact"],
              ["contact_phone_masked", "Phone"],
            ]}
          />
        ),
      },
    ],
  },
  shippers: {
    title: "Shippers",
    description: "Companies that book trucks, with their contacts and addresses.",
    path: "/shippers",
    table: "shippers",
    columns: [
      ref(),
      text("name", "Name"),
      text("gstin", "GSTIN", 140),
      text("preferred_language", "Language", 70),
      status(),
      when("updated_at", "Updated"),
    ],
    filters: [
      { key: "status", label: "Status", options: options(["active", "credit_hold", "inactive"]) },
      {
        key: "preferred_language",
        label: "Language",
        options: options(["en", "hi", "ta"], (v) => v),
      },
    ],
    recordTitle: (row) => str(row.name),
    facts: [
      factText("Legal name", "legal_name"),
      factText("GSTIN", "gstin"),
      factText("PAN", "pan"),
      { label: "Status", value: (row) => humanize(str(row.status)) },
      factText("Language", "preferred_language"),
      {
        label: "Tags",
        value: (row) => (Array.isArray(row.tags) ? (row.tags as string[]).join(", ") : "") || "—",
      },
      factText("Notes", "notes"),
    ],
    sections: [
      {
        title: "Contacts",
        render: (row) => (
          <MiniTable
            rows={list(row, "shipper_contacts")}
            columns={[
              ["name", "Name"],
              ["designation", "Role"],
              ["phone_masked", "Phone"],
              ["preferred_language", "Language"],
            ]}
          />
        ),
      },
      {
        title: "Addresses",
        render: (row) => (
          <MiniTable
            rows={list(row, "shipper_addresses")}
            columns={[
              ["label", "Label"],
              ["address", "Address"],
              ["city", "City"],
              ["pincode", "PIN"],
              ["landmark", "Landmark"],
            ]}
          />
        ),
      },
    ],
  },
  transporters: {
    title: "Transporters",
    description: "The vetted network: owners, trucks and drivers.",
    path: "/transporters",
    table: "transporters",
    columns: [
      ref(),
      text("name", "Name"),
      text("owner_name", "Owner"),
      text("home_city", "Home base", 110),
      text("fleet_size", "Fleet", 60),
      text("rating", "Rating", 60),
      status(),
      when("updated_at", "Updated"),
    ],
    filters: [
      {
        key: "status",
        label: "Status",
        options: options([
          "lead",
          "documents_pending",
          "under_review",
          "active",
          "suspended",
          "blacklisted",
        ]),
      },
    ],
    recordTitle: (row) => str(row.name),
    facts: [
      factText("Owner", "owner_name"),
      factText("GSTIN", "gstin"),
      factText("PAN", "pan"),
      factText("Home base", "home_city"),
      { label: "Status", value: (row) => humanize(str(row.status)) },
      factText("Status reason", "status_reason"),
      factText("Fleet size", "fleet_size"),
      factText("Rating", "rating"),
      factText("Referral code", "referral_code"),
      factText("Notes", "notes"),
    ],
    sections: [
      {
        title: "Contacts",
        render: (row) => (
          <MiniTable
            rows={list(row, "transporter_contacts")}
            columns={[
              ["name", "Name"],
              ["phone_masked", "Phone"],
              ["preferred_language", "Language"],
            ]}
          />
        ),
      },
    ],
  },
  tickets: {
    title: "Tickets",
    description: "Support, disputes and escalations from either side.",
    path: "/tickets",
    table: "tickets",
    columns: [
      ref(),
      text("subject", "Subject"),
      text("category", "Category", 120),
      text("priority", "Priority", 80),
      text("side", "Side", 90),
      status(),
      when("due_at", "Due", "short"),
      when("updated_at", "Updated"),
    ],
    filters: [
      {
        key: "status",
        label: "Status",
        options: options([
          "new",
          "open",
          "waiting_customer",
          "waiting_internal",
          "resolved",
          "closed",
        ]),
      },
      { key: "priority", label: "Priority", options: options(["low", "normal", "high", "urgent"]) },
    ],
    recordTitle: (row) => str(row.subject),
    facts: [
      factText("Category", "category"),
      factText("Sub-category", "sub_category"),
      factText("Priority", "priority"),
      factText("Side", "side"),
      { label: "Status", value: (row) => humanize(str(row.status)) },
      factWhen("Due", "due_at"),
      factText("Resolution", "resolution_code"),
      factMoney("Amount impact", "amount_impact_paise"),
    ],
  },
};
