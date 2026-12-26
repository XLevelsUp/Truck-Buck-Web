import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@truckbuck/ui/toaster";

import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";
import { INPUT_CLASS, Panel, TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { formatFullIST, formatShortIST } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

const KIND_LABEL: Record<string, string> = {
  enquiry: "Enquiry",
  quote: "Quote",
  approval: "Approval",
  status: "Status",
  call: "Call",
  whatsapp: "WhatsApp",
  sms: "SMS",
  email: "Email",
  note: "Note",
};

/** Everything that happened to a booking, from the enquiry to now, newest last. */
export function BookingTimelinePanel({ bookingId }: { bookingId: string }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const timeline = useQuery({
    queryKey: queryKeys.bookingTimeline(membership.clientAccountId, bookingId),
    queryFn: () => api.bookingTimeline(bookingId),
  });

  return (
    <Panel title="Timeline" id="booking-timeline">
      {timeline.isError ? (
        <p role="alert" className="text-sm text-danger">
          {timeline.error.message}
        </p>
      ) : timeline.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : timeline.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
      ) : (
        <ol className="grid gap-2 border-l border-border-strong pl-3" aria-label="Booking timeline">
          {timeline.data.map((entry, index) => (
            <li key={`${entry.at}-${index}`} className="text-sm">
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="rounded bg-surface-muted px-1 text-xs text-muted-foreground">
                  {KIND_LABEL[entry.kind] ?? entry.kind}
                </span>
                <span className="font-medium">{entry.title}</span>
              </p>
              {entry.detail ? (
                <p className="break-words text-muted-foreground">{entry.detail}</p>
              ) : null}
              <p className="text-xs text-muted-foreground" title={formatFullIST(entry.at)}>
                {formatShortIST(entry.at)}
                {entry.actor ? ` · ${entry.actor}` : ""}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

const CANCEL_REASONS = [
  "Shipper postponed the order",
  "Shipper booked elsewhere",
  "Material not ready",
  "Duplicate booking",
];

/**
 * Cancel with a reason. The charge starts at the slab charge (the figure the
 * customer portal shows); left as is, the server applies the slab itself, so
 * what finance bills matches what the customer saw. Changing it records a
 * charge staff decided.
 */
export function CancelBookingDialog({
  bookingId,
  open,
  onOpenChange,
}: {
  bookingId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const [charge, setCharge] = useState("0");
  const [error, setError] = useState<string | null>(null);

  const quote = useQuery({
    queryKey: ["cancellation-quote", bookingId],
    queryFn: () => api.cancellationQuote(bookingId),
    enabled: open,
    staleTime: 0,
  });
  const quotedRupees =
    quote.data?.allowed && quote.data.chargePaise !== null
      ? String(quote.data.chargePaise / 100)
      : null;
  const [prefilled, setPrefilled] = useState<string | null>(null);

  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setReason("");
      setCharge("0");
      setPrefilled(null);
      setError(null);
    }
  }
  if (open && quotedRupees !== null && prefilled !== quotedRupees) {
    // Only replace a charge staff have not typed over.
    if (charge === (prefilled ?? "0")) setCharge(quotedRupees);
    setPrefilled(quotedRupees);
  }

  const cancel = useMutation({
    mutationFn: (input: { reason: string; chargePaise: number | null }) =>
      api.cancelBooking(bookingId, input.reason, input.chargePaise),
    onSuccess: async () => {
      const account = membership.clientAccountId;
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.record(account, "bookings", bookingId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.recordsAll(account, "bookings") }),
        queryClient.invalidateQueries({ queryKey: queryKeys.bookingTimeline(account, bookingId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.auditAll(account) }),
      ]);
      toast({ title: "Booking cancelled", variant: "success" });
      onOpenChange(false);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  function submit() {
    const rupees = Number(charge || "0");
    if (reason.trim().length < 5) return setError("Give a reason of at least 5 characters");
    if (!Number.isFinite(rupees) || rupees < 0) return setError("Enter the charge in rupees, or 0");
    setError(null);
    const untouched = prefilled !== null && charge === prefilled;
    cancel.mutate({
      reason: reason.trim(),
      chargePaise: untouched ? null : Math.round(rupees * 100),
    });
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Cancel booking"
      description="The reason and any charge are stored in the audit log and shown on the timeline."
      submitLabel="Cancel booking"
      pending={cancel.isPending}
      error={error}
      onSubmit={submit}
    >
      <div className="grid gap-1">
        <label htmlFor="cancel-reason" className="text-sm font-medium">
          Reason
        </label>
        <textarea
          id="cancel-reason"
          rows={2}
          className={`${INPUT_CLASS} h-auto py-1`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <div className="flex flex-wrap gap-1">
          {CANCEL_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              className="rounded border px-1.5 text-xs focus-ring hover:bg-surface-muted"
              onClick={() => setReason(r)}
            >
              {r}
            </button>
          ))}
        </div>
      </div>
      <TextField
        id="cancel-charge"
        label="Cancellation charge (₹)"
        inputMode="numeric"
        value={charge}
        onChange={(e) => setCharge(e.target.value.replace(/[^\d.]/g, ""))}
        hint={
          quote.data?.allowed
            ? `Standard charge ${quote.data.label ? `(${quote.data.label.toLowerCase()})` : ""}: ₹${(quote.data.chargePaise ?? 0) / 100}${quote.data.sample ? " (sample rates)" : ""}. The customer portal shows the same figure. Change it only with a reason.`
            : quote.data
              ? "No standard charge at this stage. Enter the agreed charge, or 0."
              : "Loading the standard charge…"
        }
      />
    </FormDialog>
  );
}
