import type { DocumentType, TransporterStatus } from "@/data/console-api";

/** Pure helpers shared by the directory screens (kept apart from components for fast refresh). */

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "Something went wrong.";

/** 10-digit Indian mobile after dropping +91 / 0 and separators. */
export function normalisePhone(value: string): string | null {
  const digits = value.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function normaliseVehicleNumber(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Label for a document type key, falling back to the key. */
export function docTypeLabel(types: readonly DocumentType[] | undefined, key: string): string {
  return types?.find((t) => t.key === key)?.label ?? key;
}

export interface StatusMove {
  to: TransporterStatus;
  label: string;
}

const MOVES: Record<TransporterStatus, StatusMove[]> = {
  lead: [
    { to: "documents_pending", label: "Waiting for documents" },
    { to: "under_review", label: "Send for review" },
  ],
  documents_pending: [{ to: "under_review", label: "Send for review" }],
  under_review: [
    { to: "active", label: "Activate" },
    { to: "documents_pending", label: "Back to documents pending" },
  ],
  active: [
    { to: "suspended", label: "Suspend" },
    { to: "blacklisted", label: "Blacklist" },
  ],
  suspended: [
    { to: "active", label: "Reactivate" },
    { to: "blacklisted", label: "Blacklist" },
  ],
  blacklisted: [{ to: "active", label: "Lift blacklist and activate" }],
};
const APPROVAL_STATES: readonly TransporterStatus[] = ["active", "suspended", "blacklisted"];

/** The moves the role may make; the database re-checks each one. */
export function transporterMoves(
  from: TransporterStatus,
  permissions: readonly string[],
): (StatusMove & { needsReason: boolean })[] {
  return (MOVES[from] ?? [])
    .filter((move) =>
      permissions.includes(
        APPROVAL_STATES.includes(move.to) || from === "blacklisted"
          ? "transporters.approve"
          : "transporters.edit",
      ),
    )
    .map((move) => ({
      ...move,
      needsReason:
        APPROVAL_STATES.includes(move.to) || from === "suspended" || from === "blacklisted",
    }));
}
