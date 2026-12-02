/**
 * Display formats for the console. IST everywhere, INR with lakh grouping.
 * Store and transport instants as UTC ISO strings; format only for display.
 */
import { formatINR, IST_TIME_ZONE } from "@truckbuck/utils";

const shortDateTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIME_ZONE,
  day: "2-digit",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const fullDateTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIME_ZONE,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
});

const clock = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** `02 Dec, 2:30 pm` (IST) — dense table cells. */
export function formatShortIST(iso: string): string {
  return shortDateTime.format(new Date(iso));
}

/** `02 Dec 2026, 2:30:05 pm` (IST) — tooltips and audit entries. */
export function formatFullIST(iso: string): string {
  return fullDateTime.format(new Date(iso));
}

/** `14:30` (IST) — the top-bar clock. */
export function formatClockIST(date: Date): string {
  return clock.format(date);
}

/** `5 min ago`, `3 h ago`, `2 d ago`; falls back to the short IST date after a week. */
export function formatAgo(iso: string, now: Date = new Date()): string {
  const seconds = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} d ago`;
  return formatShortIST(iso);
}

/** Fare range from integer paise: `₹8,000 – ₹9,500`, or null when unknown. */
export function formatFareRange(minPaise: number | null, maxPaise: number | null): string | null {
  if (minPaise == null || maxPaise == null) return null;
  return `${formatINR(minPaise, { wholeRupees: true })} – ${formatINR(maxPaise, { wholeRupees: true })}`;
}

/** `transporter_application` -> `Transporter application` for values without a label table. */
export function humanize(value: string): string {
  const text = value.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A before/after value from the audit log, as short text. */
export function formatAuditValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}
