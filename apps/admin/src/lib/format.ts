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

/** Whole rupees from integer paise: `₹20,000`. */
export function formatRupees(paise: number): string {
  return formatINR(paise, { wholeRupees: true });
}

/** SLA text for a deadline: `due in 12 min`, `4 min overdue`, `due 05 Dec, 3:00 pm`. */
export function formatDue(iso: string, now: Date = new Date()): { text: string; overdue: boolean } {
  const minutes = Math.round((Date.parse(iso) - now.getTime()) / 60_000);
  if (minutes < 0) {
    const late = -minutes;
    return {
      text:
        late < 60
          ? `${late} min overdue`
          : late < 1440
            ? `${Math.floor(late / 60)} h ${late % 60} min overdue`
            : `${Math.floor(late / 1440)} d ${Math.floor((late % 1440) / 60)} h overdue`,
      overdue: true,
    };
  }
  if (minutes < 60) return { text: `due in ${minutes} min`, overdue: false };
  return { text: `due ${formatShortIST(iso)}`, overdue: false };
}

/** A `datetime-local` value (read as IST) to a UTC ISO string; null when empty or invalid. */
export function istLocalToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(`${value.length === 16 ? `${value}:00` : value}+05:30`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** A UTC instant as a `datetime-local` value in IST (`2026-12-05T14:30`). */
export function isoToIstLocal(iso: string): string {
  const shifted = new Date(Date.parse(iso) + 330 * 60_000);
  return shifted.toISOString().slice(0, 16);
}

/** `in 3 h 20 min` / `40 min late`, and how urgent it is. */
export function timeToPickup(
  iso: string,
  now: Date,
): { text: string; tone: "late" | "soon" | "ok" } {
  const minutes = Math.round((Date.parse(iso) - now.getTime()) / 60_000);
  const span = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);
  if (minutes < 0) return { text: `${span(-minutes)} late`, tone: "late" };
  return { text: `in ${span(minutes)}`, tone: minutes < 240 ? "soon" : "ok" };
}

/** `last update 2 h ago · call`, or `no update yet`. */
export function sinceText(
  iso: string | null,
  source: string | null,
  now: Date = new Date(),
): string {
  if (!iso) return "no update yet";
  const ago = formatAgo(iso, now);
  return source
    ? `${ago} · ${source === "whatsapp" ? "WhatsApp" : source === "fastag" ? "FASTag" : source.replaceAll("_", " ")}`
    : ago;
}

/** Detention as `1 h 20 min` (or `none`), with the free time it is counted after. */
export function detentionText(minutes: number): string {
  if (minutes <= 0) return "none";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
