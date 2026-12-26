import { Badge, type BadgeProps } from "@truckbuck/ui/badge";

import { humanize } from "@/lib/format";

const VARIANTS: Record<string, BadgeProps["variant"]> = {
  // Leads and enquiries
  new: "info",
  contacted: "warning",
  quoted: "warning",
  converted: "success",
  lost: "neutral",
  spam: "danger",
  // Bookings
  confirmed: "info",
  offered: "warning",
  accepted: "warning",
  in_transit: "info",
  pod_verified: "success",
  paid: "success",
  settled: "success",
  closed: "neutral",
  cancelled: "neutral",
  exception: "danger",
  // Directory and tickets
  active: "success",
  credit_hold: "danger",
  inactive: "neutral",
  documents_pending: "warning",
  under_review: "warning",
  suspended: "danger",
  blacklisted: "danger",
  open: "info",
  waiting_customer: "warning",
  waiting_internal: "warning",
  resolved: "success",
  // Documents, KYC checks and bank details
  pending: "warning",
  approved: "success",
  rejected: "danger",
  reupload_requested: "warning",
  expired: "danger",
  verified: "success",
  mismatch: "danger",
  name_mismatch: "danger",
  not_found: "danger",
  failed: "danger",
  not_checked: "neutral",
  pending_approval: "warning",
  replaced: "neutral",
  // Messages (failed and cancelled above)
  queued: "info",
  sent: "info",
  delivered: "success",
  read: "success",
  held: "warning",
  // Invoices, receivables, payables, payouts (draft, cancelled, approved, rejected here too)
  issued: "info",
  credit_noted: "neutral",
  part_paid: "warning",
  written_off: "neutral",
  in_payout: "warning",
  requested: "warning",
  locked: "neutral",
  lock_requested: "warning",
  // Bank transfers into customers' account numbers
  matched: "success",
  unmatched: "warning",
  returned: "neutral",
  // Templates (approved and rejected above)
  draft: "neutral",
  submitted: "warning",
  disabled: "neutral",
};

/** Status label. The text carries the meaning; colour only reinforces it. */
export function StatusBadge({ status, label }: { status: string; label?: string | undefined }) {
  return (
    <Badge
      variant={VARIANTS[status] ?? "neutral"}
      className="px-2 py-0 leading-5 whitespace-nowrap"
    >
      {label ?? humanize(status)}
    </Badge>
  );
}
