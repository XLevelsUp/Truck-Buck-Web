import type { CallRow, MyCall } from "@/data/calls-api";
import { humanize } from "@/lib/format";

/** 65 -> "1:05", 3700 -> "1:01:40". */
export function callLength(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** "Cauvery Mills · Priya", or the masked number for a caller we don't know. */
export function callTitle(
  call: Pick<MyCall, "partyName" | "contactName" | "masked"> & { direction?: string },
): string {
  const names = [call.partyName, call.contactName].filter(Boolean).join(" · ");
  return names || call.masked || "Unknown number";
}

/** The page of the shipper or transporter behind a call. */
export function partyPath(call: Pick<MyCall, "partyType" | "partyId">): string | null {
  if (!call.partyId) return null;
  if (call.partyType === "shipper") return `/shippers/${call.partyId}`;
  if (call.partyType === "transporter") return `/transporters/${call.partyId}`;
  return null;
}

/** What a finished call came to. Missed and failed are set by the system, the rest by the agent. */
export function outcomeLabel(row: Pick<CallRow, "state" | "disposition">): string {
  if (row.state !== "ended") return "In progress";
  if (row.disposition === "failed") return "Not connected";
  return row.disposition ? humanize(row.disposition) : "No outcome yet";
}

/** The outcome to start from when the provider already told us why the call ended. */
export function likelyOutcome(call: Pick<MyCall, "endReason" | "dispositions">): string {
  return call.dispositions.some((d) => d.key === call.endReason) ? (call.endReason ?? "") : "";
}
