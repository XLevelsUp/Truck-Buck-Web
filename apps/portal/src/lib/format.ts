import type { TripStatus } from "@truckbuck/ui/status-timeline";
import { formatDateIST, formatINR } from "@truckbuck/utils";

import type { Booking, BookingInput, TeamRole } from "./api";

/** What each console state means to the customer. Our own words, kept short. */
const STATUS_TEXT: Record<string, { label: string; detail: string }> = {
  requested: {
    label: "Waiting for your agent",
    detail: "Your agent will call you within 30 minutes to confirm the trip.",
  },
  confirmed: { label: "Confirmed", detail: "We are lining up a truck for you." },
  offered: { label: "Confirmed", detail: "We are lining up a truck for you." },
  accepted: { label: "Confirmed", detail: "A transporter has taken the trip. Truck details soon." },
  assigned: { label: "Truck assigned", detail: "Check the truck below." },
  reached_pickup: { label: "Truck at pickup", detail: "The truck has reached the pickup point." },
  loaded: { label: "Loaded", detail: "Your goods are loaded." },
  in_transit: { label: "On the way", detail: "Your goods are on the road." },
  reached_drop: { label: "At the drop point", detail: "The truck has reached the drop point." },
  unloaded: { label: "Delivered", detail: "Your goods have been delivered." },
  pod_collected: { label: "Delivered", detail: "Delivered. Proof of delivery collected." },
  pod_verified: { label: "Delivered", detail: "Delivered. Proof of delivery checked." },
  invoiced: { label: "Invoiced", detail: "Your invoice is ready." },
  paid: { label: "Completed", detail: "Paid. Thank you." },
  settled: { label: "Completed", detail: "Paid. Thank you." },
  closed: { label: "Completed", detail: "Trip complete." },
  cancelled: { label: "Cancelled", detail: "This booking was cancelled." },
  exception: {
    label: "Needs attention",
    detail: "Something has come up on this trip. Your agent will call you.",
  },
};

export function statusText(status: string) {
  return STATUS_TEXT[status] ?? { label: status, detail: "" };
}

export function timelineStatus(status: string): TripStatus {
  if (["requested", "confirmed", "offered"].includes(status)) return "requested";
  if (status === "accepted") return "accepted";
  if (["assigned", "reached_pickup", "loaded"].includes(status)) return "driver_assigned";
  if (["in_transit", "reached_drop"].includes(status)) return "in_transit";
  return "delivered";
}

export const PAYMENT_LABELS: Record<BookingInput["payment_option"], string> = {
  after_loading: "Pay after loading",
  on_delivery: "Pay on delivery",
};

export const SLOT_LABELS: Record<BookingInput["pickup_slot"], string> = {
  morning: "Morning (8 am – 12 pm)",
  afternoon: "Afternoon (12 – 4 pm)",
  evening: "Evening (4 – 8 pm)",
};

export const rupees = (paise: number) => formatINR(paise, { wholeRupees: true });

/** Money owed or paid: whole rupees when it is whole, otherwise to the paisa. */
export const amount = (paise: number) => formatINR(paise, { wholeRupees: paise % 100 === 0 });

/** The fare with GST, as the customer will pay it. */
export function fareWithGst(booking: Pick<Booking, "fare_paise" | "gst_pct">): number | null {
  if (booking.fare_paise === null) return null;
  return Math.round((booking.fare_paise * (1 + (booking.gst_pct ?? 0) / 100)) / 100) * 100;
}

export function pickupWhen(booking: Pick<Booking, "pickup_window_start">): string {
  if (!booking.pickup_window_start) return "—";
  const start = new Date(booking.pickup_window_start);
  const hour = Number(
    new Intl.DateTimeFormat("en-IN", {
      hour: "numeric",
      hourCycle: "h23",
      timeZone: "Asia/Kolkata",
    }).format(start),
  );
  const slot = hour < 12 ? "morning" : hour < 16 ? "afternoon" : "evening";
  return `${formatDateIST(start)}, ${SLOT_LABELS[slot].toLowerCase()}`;
}

/** Today's date in India as YYYY-MM-DD, plus `days`. */
export function istDate(days = 0, now = new Date()): string {
  return new Date(now.getTime() + days * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
}

/** `+919876543210` → `919876543210` for wa.me links. */
export const waDigits = (phone: string) => phone.replace(/\D/g, "");

/** Only same-site paths survive a redirect through ?next=. */
export function safeNext(value: string | null, fallback = "/book"): string {
  return value && value.startsWith("/") && !value.startsWith("//") ? value : fallback;
}

/** Where each role starts: accounts users have no booking screens. */
export const homeFor = (role: string | undefined) => (role === "accounts" ? "/payments" : "/book");

export const ROLE_TEXT: Record<TeamRole, { label: string; detail: string }> = {
  owner: { label: "Owner", detail: "Everything, including the team" },
  booker: { label: "Booker", detail: "Books and tracks trucks; no money" },
  accounts: { label: "Accounts", detail: "Invoices, payments and refunds; no booking" },
};

/** Where a truck owner starts: papers until they are checked, then the load board. */
export const ownerHome = (status: string | undefined) =>
  status === "active" ? "/loads" : "/papers";

const OWNER_PATHS = ["/loads", "/trips", "/fleet", "/papers", "/earnings", "/owner"];
/** Is this one of the truck owner pages? */
export const isOwnerPath = (path: string) =>
  OWNER_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

/** Rupees typed by the customer → paise, or null if it is not a plain amount. */
export function toPaise(value: string): number | null {
  const clean = value.replace(/[,\s₹]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}
