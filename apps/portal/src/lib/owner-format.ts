import type { DocType, Load, Owner, OwnerTripRow } from "./api";

/** Files the verification desk and the POD check accept. */
export const UPLOAD_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Checks a picked file before it goes up; null when it is fine. */
export function fileProblem(file: File | null | undefined): string | null {
  if (!file) return "Choose a file";
  if (!UPLOAD_TYPES.includes(file.type)) return "Upload a PDF or a photo (JPG, PNG or WebP)";
  if (file.size > MAX_UPLOAD_BYTES) return "The file is larger than 10 MB";
  return null;
}

export const OWNER_STATUS: Record<string, { label: string; detail: string }> = {
  lead: {
    label: "Papers needed",
    detail: "Add your papers and send them to us to start taking loads.",
  },
  documents_pending: {
    label: "Papers needed",
    detail: "Add your papers and send them to us to start taking loads.",
  },
  under_review: {
    label: "Papers being checked",
    detail: "We check papers within one working day. You can look at loads meanwhile.",
  },
  active: { label: "Verified", detail: "You can accept loads." },
  suspended: { label: "Paused", detail: "Call us. Taking loads is paused until then." },
  blacklisted: { label: "Closed", detail: "Call us about your account." },
};

export const ownerStatus = (status: string) =>
  OWNER_STATUS[status] ?? { label: status, detail: "" };

export const PAPER_LABELS: Record<DocType, string> = {
  pan: "PAN card",
  aadhaar: "Aadhaar",
  gst: "GST certificate",
  bank_proof: "Cancelled cheque or passbook",
  rc: "Registration certificate (RC)",
  insurance: "Insurance",
  permit: "Permit",
  fitness: "Fitness certificate",
  puc: "Pollution (PUC)",
  licence: "Driving licence",
};

/** Papers that carry a "valid until" date. */
export const DATED_PAPERS: DocType[] = ["rc", "insurance", "permit", "fitness", "puc", "licence"];
/** Papers that are needed before review; the rest are optional. */
export const REQUIRED_PAPERS: DocType[] = [
  "pan",
  "bank_proof",
  "rc",
  "insurance",
  "permit",
  "fitness",
  "licence",
];

export const PAPER_STATUS: Record<
  string,
  { label: string; variant: "neutral" | "success" | "warning" | "danger" | "info" }
> = {
  pending: { label: "Being checked", variant: "info" },
  approved: { label: "Approved", variant: "success" },
  rejected: { label: "Rejected", variant: "danger" },
  reupload_requested: { label: "Upload again", variant: "warning" },
  expired: { label: "Expired", variant: "danger" },
};

export const MISSING_TEXT: Record<Owner["missing"][number], string> = {
  pan: "Your PAN card",
  bank: "Your bank account",
  bank_proof: "A cancelled cheque or passbook page",
  truck: "One truck with its RC, insurance, permit and fitness",
  driver: "One driver with their licence",
};

export const MATCH_TEXT: Record<Load["match"], string> = {
  invited: "Invited",
  return_load: "Return load",
  your_lane: "Your route",
  near_you: "Near you",
};

export const TRIP_STATUS: Record<string, string> = {
  accepted: "Pick truck and driver",
  assigned: "Truck assigned",
  reached_pickup: "At pickup",
  loaded: "Loaded",
  in_transit: "On the way",
  reached_drop: "At drop",
  unloaded: "Unloaded",
  pod_collected: "POD sent",
  pod_verified: "POD checked",
  invoiced: "Completed",
  paid: "Completed",
  settled: "Completed",
  closed: "Completed",
  cancelled: "Cancelled",
  exception: "Needs attention",
};

export const tripStatus = (status: string) => TRIP_STATUS[status] ?? status;

export const TO_DO_TEXT: Record<NonNullable<OwnerTripRow["to_do"]>, string> = {
  assign: "Pick the truck and driver",
  signed_lr: "Upload the signed LR",
  pod: "Upload the POD",
};

export const PAYABLE_KIND: Record<string, string> = {
  advance: "Advance",
  balance: "Balance",
  detention: "Halting",
  adjustment: "Adjustment",
};

export const PAYABLE_STATUS: Record<string, string> = {
  open: "Due",
  in_payout: "Being paid",
  paid: "Paid",
};

export const PAYOUT_STATUS: Record<string, string> = {
  processing: "Being paid",
  paid: "Paid",
};

export const routeText = (from: string | null, to: string | null) =>
  `${from ?? "?"} → ${to ?? "?"}`;
