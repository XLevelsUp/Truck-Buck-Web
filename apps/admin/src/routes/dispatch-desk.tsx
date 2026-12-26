import { Fragment, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";
import { useToast } from "@truckbuck/ui/toaster";

import { CallButton } from "@/calls/call-button";
import { Kbd } from "@/components/kbd";
import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import type {
  BookingOffer,
  DispatchBooking,
  DispatchCandidate,
  DispatchQueueItem,
  OfferChannel,
  OfferOutcome,
} from "@/data/dispatch-api";
import { queryKeys } from "@/data/query-keys";
import { LoadBoardPanel } from "@/desk/load-board-panel";
import { errorMessage } from "@/directory/directory-utils";
import { INPUT_CLASS, Panel, TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { usePermission } from "@/hooks/use-permission";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { OpsError } from "@/lib/errors";
import { formatAgo, formatRupees, formatShortIST, istLocalToIso, timeToPickup } from "@/lib/format";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";

export function DispatchDeskRoute() {
  return (
    <RequirePermission anyOf={["dispatch.view"]}>
      <DispatchDesk />
    </RequirePermission>
  );
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const rupeesToPaise = (value: string): number | null => {
  const n = Number(value.replace(/[,\s₹]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};

/**
 * The dispatch desk: the queue (pickup soonest first) on the left, the
 * selected booking on the right: ranked candidates with the score explained,
 * the offer form, offers with the transporters' answers, and the truck and
 * driver assignment. `?booking=` opens a booking (links from notifications,
 * approvals and the booking page). j / k move in the queue, o sends the offer.
 */
function DispatchDesk() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const now = useNow();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("booking");

  const queue = useQuery({
    queryKey: queryKeys.dispatchQueue(membership.clientAccountId),
    queryFn: () => api.dispatchQueue(membership.clientAccountId),
    refetchInterval: 20_000,
  });
  const rows = queue.data ?? [];
  const index = rows.findIndex((r) => r.id === selectedId);
  const select = (id: string) => setParams({ booking: id }, { replace: true });

  // Open the first booking when nothing is chosen.
  const first = rows[0]?.id;
  useEffect(() => {
    if (!selectedId && first) setParams({ booking: first }, { replace: true });
  }, [selectedId, first, setParams]);

  useHotkeys({
    j: () => {
      const next = rows[Math.min(rows.length - 1, index + 1)];
      if (next) select(next.id);
    },
    k: () => {
      const prev = rows[Math.max(0, index - 1)];
      if (prev) select(prev.id);
    },
  });

  const escalated = rows.filter((r) => r.escalatedAt).length;
  return (
    <>
      <PageHeader
        title="Dispatch"
        description="Bookings waiting for a truck, pickup soonest first. Offers expire and cascade on their own; team leads are alerted when a pickup is close with no truck."
      />
      <div className="grid gap-3 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <section aria-labelledby="dispatch-queue" className="min-w-0">
          <h2 id="dispatch-queue" className="mb-2 text-sm font-semibold">
            Queue{rows.length ? ` (${rows.length})` : ""}
            {escalated > 0 ? (
              <span className="ml-2 font-medium text-danger">{escalated} escalated</span>
            ) : null}
          </h2>
          {queue.isError ? (
            <p role="alert" className="text-sm text-danger">
              {queue.error.message}
            </p>
          ) : queue.isPending ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing waiting for a truck.</p>
          ) : (
            <ul
              aria-label="Dispatch queue"
              className="grid max-h-[calc(100vh-12rem)] gap-1.5 overflow-y-auto pr-1"
            >
              {rows.map((row) => (
                <QueueCard
                  key={row.id}
                  row={row}
                  now={now}
                  selected={row.id === selectedId}
                  onSelect={() => select(row.id)}
                />
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            <Kbd keys="j" /> <Kbd keys="k" /> move · <Kbd keys="o" /> offer to the ticked
          </p>
        </section>
        <div className="min-w-0">
          {selectedId ? (
            <BookingDispatch
              key={selectedId}
              bookingId={selectedId}
              queueItem={rows.find((r) => r.id === selectedId) ?? null}
              now={now}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Pick a booking from the queue.</p>
          )}
        </div>
      </div>
    </>
  );
}

function QueueCard({
  row,
  now,
  selected,
  onSelect,
}: {
  row: DispatchQueueItem;
  now: Date;
  selected: boolean;
  onSelect: () => void;
}) {
  const left = timeToPickup(row.pickupWindowStart, now);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  return (
    <li>
      <button
        ref={ref}
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
        className={cn(
          "grid w-full gap-0.5 rounded-md border bg-surface px-2.5 py-2 text-left text-sm focus-ring hover:bg-surface-muted",
          selected &&
            "border-primary bg-primary-soft text-primary-soft-foreground hover:bg-primary-soft",
          row.escalatedAt && !selected && "border-danger",
        )}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs">{row.ref}</span>
          <StatusBadge status={row.status} />
        </span>
        <span className="font-medium">
          {row.fromCity ?? "?"} → {row.toCity ?? "?"}
        </span>
        <span className="text-xs text-muted-foreground">
          {row.truckTypeSlug} · {row.shipperName ?? "—"}
        </span>
        <span className="flex flex-wrap items-center justify-between gap-x-2 text-xs">
          <span>{formatShortIST(row.pickupWindowStart)}</span>
          <span
            className={cn(
              "font-medium",
              left.tone === "late" && "text-danger",
              left.tone === "soon" && "text-warning",
            )}
          >
            {left.text}
          </span>
        </span>
        <span className="flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground">
          <span>
            Fare {formatRupees(row.farePaise)}
            {row.targetPaise ? ` · target ${formatRupees(row.targetPaise)}` : ""}
          </span>
          <span>
            {row.status === "accepted"
              ? (row.transporterName ?? "")
              : row.offersTotal > 0
                ? `${row.offersPending} open / ${row.offersTotal} offers`
                : "Not offered"}
          </span>
        </span>
      </button>
    </li>
  );
}

function BookingDispatch({
  bookingId,
  queueItem,
  now,
}: {
  bookingId: string;
  queueItem: DispatchQueueItem | null;
  now: Date;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const booking = useQuery({
    queryKey: queryKeys.dispatchBooking(membership.clientAccountId, bookingId),
    queryFn: () => api.dispatchBooking(membership.clientAccountId, bookingId),
    refetchInterval: 20_000,
  });
  const b = booking.data;
  if (booking.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        {booking.error.message}
      </p>
    );
  }
  if (booking.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!b) return <p className="text-sm text-muted-foreground">Booking not found.</p>;

  const left = timeToPickup(b.pickupWindowStart, now);
  const offering = b.status === "confirmed" || b.status === "offered";
  return (
    <div className="grid gap-3">
      <section
        aria-label="Booking"
        className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-surface p-3"
      >
        <div className="grid gap-0.5">
          <div className="flex items-center gap-2">
            <Link to={`/bookings/${b.id}`} className="font-mono text-sm underline">
              {b.ref}
            </Link>
            <StatusBadge status={b.status} />
            {queueItem?.escalatedAt ? <StatusBadge status="escalated" label="Escalated" /> : null}
          </div>
          <p className="text-base font-semibold">
            {b.fromCity ?? "?"} → {b.toCity ?? "?"}
          </p>
          <p className="text-sm text-muted-foreground">
            {b.truckTypeSlug} · {b.shipperName ?? "—"}
            {queueItem?.material ? ` · ${queueItem.material}` : ""}
            {queueItem?.weightTonnes ? ` · ${queueItem.weightTonnes} t` : ""}
          </p>
        </div>
        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 text-sm">
          <dt className="text-muted-foreground">Pickup</dt>
          <dd>
            {formatShortIST(b.pickupWindowStart)}{" "}
            <span
              className={cn(
                "font-medium",
                left.tone === "late" && "text-danger",
                left.tone === "soon" && "text-warning",
              )}
            >
              ({left.text})
            </span>
          </dd>
          <dt className="text-muted-foreground">Fare</dt>
          <dd>{formatRupees(b.farePaise)}</dd>
          <dt className="text-muted-foreground">Target cost</dt>
          <dd>{queueItem?.targetPaise ? formatRupees(queueItem.targetPaise) : "—"}</dd>
          {b.transporterCostPaise ? (
            <>
              <dt className="text-muted-foreground">Truck cost</dt>
              <dd>
                {formatRupees(b.transporterCostPaise)} (margin{" "}
                {formatRupees(b.farePaise - b.transporterCostPaise)})
              </dd>
            </>
          ) : null}
        </dl>
      </section>

      {offering ? (
        <CandidatesPanel booking={b} targetPaise={queueItem?.targetPaise ?? null} />
      ) : null}
      {offering ? <LoadBoardPanel booking={b} /> : null}
      <OffersPanel booking={b} />
      {b.status === "accepted" ? <AssignPanel booking={b} /> : null}
      {b.status === "assigned" || b.status === "reached_pickup" ? (
        <ChangeAssignmentPanel booking={b} />
      ) : null}
      {!offering && !["accepted", "assigned", "reached_pickup"].includes(b.status) ? (
        <p className="text-sm text-muted-foreground">
          This booking is past dispatch ({b.status.replace(/_/g, " ")}).
        </p>
      ) : null}
    </div>
  );
}

function useInvalidateDispatch() {
  const queryClient = useQueryClient();
  const membership = useActiveMembership();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.dispatchAll(membership.clientAccountId),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.recordsAll(membership.clientAccountId, "bookings"),
      }),
    ]);
}

function CandidatesPanel({
  booking,
  targetPaise,
}: {
  booking: DispatchBooking;
  targetPaise: number | null;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const { toast } = useToast();
  const invalidate = useInvalidateDispatch();
  const canOffer = usePermission("dispatch.create");
  const [picked, setPicked] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  // Starts at the target cost (known once the queue loads) until the agent types a rate.
  const [typedRate, setRate] = useState<string | null>(null);
  const rate = typedRate ?? (targetPaise ? String(targetPaise / 100) : "");
  const [channel, setChannel] = useState<OfferChannel>("whatsapp");
  const [cascade, setCascade] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offerButton = useRef<HTMLButtonElement>(null);

  const candidates = useQuery({
    queryKey: queryKeys.dispatchCandidates(membership.clientAccountId, booking.id),
    queryFn: () => api.dispatchCandidates(booking.id),
  });
  const offer = useMutation({
    mutationFn: (ratePaise: number) =>
      api.offerBooking({
        bookingId: booking.id,
        transporterIds: picked,
        ratePaise,
        channel,
        autoCascade: cascade,
      }),
    onSuccess: async (count) => {
      setPicked([]);
      await invalidate();
      toast({
        title:
          channel === "whatsapp"
            ? `Offered to ${count}: WhatsApp queued`
            : `Offered to ${count}: on your call list`,
        variant: "success",
      });
    },
    onError: (e) => setError(errorMessage(e)),
  });

  function send() {
    const paise = rupeesToPaise(rate);
    if (picked.length === 0) return setError("Tick at least one transporter");
    if (!paise) return setError("Enter the rate to offer");
    if (paise >= booking.farePaise) return setError("The rate must be below the shipper fare");
    setError(null);
    offer.mutate(paise);
  }
  useHotkeys({
    o: () => {
      if (canOffer && picked.length > 0) {
        offerButton.current?.focus();
        send();
      }
    },
  });

  const list = candidates.data ?? [];
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const openOffer = (c: DispatchCandidate) =>
    c.offerStatus === "pending" || c.offerStatus === "countered";
  return (
    <Panel
      title={`Candidates${list.length ? ` (${list.length})` : ""}`}
      id="dispatch-candidates"
      actions={
        <span className="text-xs text-muted-foreground">
          Score out of 100. Select a score to see why.
        </span>
      }
    >
      {candidates.isError ? (
        <p role="alert" className="text-sm text-danger">
          {candidates.error.message}
        </p>
      ) : candidates.isPending ? (
        <p className="text-sm text-muted-foreground">Ranking transporters…</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No eligible transporter: none active with an available {booking.truckTypeSlug} with valid
          documents on the pickup date that serves this lane.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label="Candidates">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-8 px-1 py-1 font-medium">
                  <span className="sr-only">Pick</span>
                </th>
                <th className="px-2 py-1 font-medium">Transporter</th>
                <th className="px-2 py-1 font-medium">Score</th>
                <th className="px-2 py-1 font-medium">Lane</th>
                <th className="px-2 py-1 text-right font-medium">Trucks</th>
                <th className="px-2 py-1 font-medium">Accepts / on time</th>
                <th className="px-2 py-1 font-medium">Offer</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => {
                const expanded = open === c.transporterId;
                return (
                  <Fragment key={c.transporterId}>
                    <tr className="border-t">
                      <td className="px-1 py-1.5">
                        <input
                          type="checkbox"
                          aria-label={`Offer to ${c.name}`}
                          checked={picked.includes(c.transporterId)}
                          disabled={!canOffer || openOffer(c) || c.offerStatus === "accepted"}
                          onChange={() => toggle(c.transporterId)}
                          className="size-4 focus-ring"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <Link to={`/transporters/${c.transporterId}`} className="underline">
                          {c.name}
                        </Link>
                        {c.preferred ? <StatusBadge status="preferred" label="Preferred" /> : null}
                        <span className="block text-xs text-muted-foreground">
                          {c.homeCity ?? "—"}
                          {c.homeKm !== null ? ` · ${c.homeKm} km` : ""} ·{" "}
                          {c.phoneMasked ?? "no contact"}
                        </span>
                        {c.phoneMasked ? (
                          <CallButton
                            target="transporter"
                            id={c.transporterId}
                            name={c.name}
                            bookingId={booking.id}
                          />
                        ) : null}
                      </td>
                      <td className="px-2 py-1.5">
                        <button
                          type="button"
                          aria-expanded={expanded}
                          aria-controls={`why-${c.transporterId}`}
                          onClick={() => setOpen(expanded ? null : c.transporterId)}
                          className="rounded inline-flex items-center gap-1.5 px-1 focus-ring hover:bg-surface-muted"
                        >
                          <span className="font-semibold tabular-nums">{c.score.toFixed(1)}</span>
                          <span className="rounded h-1.5 w-12 overflow-hidden bg-surface-muted">
                            <span
                              className="block h-full bg-primary"
                              style={{ width: `${Math.min(100, c.score)}%` }}
                            />
                          </span>
                          <span className="sr-only">Why this score</span>
                        </button>
                      </td>
                      <td className="px-2 py-1.5 text-xs">
                        {c.laneTrips > 0
                          ? `${c.laneTrips} trips`
                          : c.declaredLane
                            ? "Declared"
                            : "Nearby"}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{c.trucksReady}</td>
                      <td className="px-2 py-1.5 text-xs">
                        {c.acceptancePct !== null ? `${c.acceptancePct}%` : "—"} /{" "}
                        {c.onTimePct !== null ? `${c.onTimePct}%` : "—"}
                      </td>
                      <td className="px-2 py-1.5">
                        {c.offerStatus ? <StatusBadge status={c.offerStatus} /> : null}
                      </td>
                    </tr>
                    {expanded ? (
                      <tr id={`why-${c.transporterId}`}>
                        <td />
                        <td colSpan={6} className="px-2 pb-2">
                          <ul
                            aria-label={`Why ${c.name} scores ${c.score.toFixed(1)}`}
                            className="sm:grid-cols-2 grid gap-0.5 rounded-md bg-surface-muted p-2 text-xs"
                          >
                            {c.breakdown.map((p) => (
                              <li key={p.key} className="flex justify-between gap-2">
                                <span>
                                  <span className="font-medium">{p.label}</span>{" "}
                                  <span className="text-muted-foreground">{p.detail}</span>
                                </span>
                                <span className="tabular-nums">
                                  {p.points} / {p.max}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {canOffer && list.length > 0 ? (
        <form
          className="mt-3 flex flex-wrap items-end gap-2 border-t pt-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <TextField
            id="offer-rate"
            label="Rate to offer (₹)"
            inputMode="numeric"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            className="w-36"
          />
          <div className="grid gap-1">
            <label htmlFor="offer-channel" className="text-sm font-medium">
              How
            </label>
            <SelectField
              id="offer-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value as OfferChannel)}
            >
              <option value="whatsapp">WhatsApp</option>
              <option value="call">Call list</option>
            </SelectField>
          </div>
          <label className="flex h-8 items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={cascade}
              onChange={(e) => setCascade(e.target.checked)}
              className="size-4 focus-ring"
            />
            Next batch if no one accepts in time
          </label>
          <Button
            ref={offerButton}
            type="submit"
            size="sm"
            className="min-h-8"
            disabled={offer.isPending || picked.length === 0}
          >
            Offer to {picked.length || "…"} <Kbd keys="o" className="ml-1" />
          </Button>
          {error ? (
            <p role="alert" className="w-full text-sm text-danger">
              {error}
            </p>
          ) : null}
        </form>
      ) : null}
    </Panel>
  );
}

type ResponseKind = Exclude<OfferOutcome, "accepted" | "no_answer"> | "withdraw" | "approval";

function OffersPanel({ booking }: { booking: DispatchBooking }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const { toast } = useToast();
  const invalidate = useInvalidateDispatch();
  const canEdit = usePermission("dispatch.edit");
  const [dialog, setDialog] = useState<{ kind: ResponseKind; offer: BookingOffer } | null>(null);
  const [needsApproval, setNeedsApproval] = useState<string | null>(null);

  const offers = useQuery({
    queryKey: queryKeys.bookingOffers(membership.clientAccountId, booking.id),
    queryFn: () => api.bookingOffers(booking.id),
    refetchInterval: 20_000,
  });
  const done = async (title: string) => {
    await invalidate();
    toast({ title, variant: "success" });
  };
  const fail = (e: unknown) =>
    toast({ title: "Not saved", description: errorMessage(e), variant: "danger" });

  const respond = useMutation({
    mutationFn: (input: {
      offerId: string;
      outcome: OfferOutcome;
      reason?: string;
      counterPaise?: number;
      callBackAt?: string;
    }) => api.recordOfferResponse(input),
    onSuccess: (_d, { outcome }) =>
      done(
        outcome === "accepted"
          ? "Accepted: the others are told the load is taken"
          : outcome === "no_answer"
            ? "No answer noted"
            : "Saved",
      ),
    onError: fail,
  });
  const acceptCounter = useMutation({
    mutationFn: (offerId: string) => api.acceptCounter(offerId),
    onSuccess: () => done("Counter accepted"),
    onError: (e, offerId) => {
      if (e instanceof OpsError && /minimum margin/.test(e.message)) setNeedsApproval(offerId);
      fail(e);
    },
  });

  const list = offers.data ?? [];
  if (!offers.isPending && list.length === 0 && !offers.isError) return null;
  const open = (o: BookingOffer) => o.status === "pending" || o.status === "countered";
  return (
    <Panel title={`Offers${list.length ? ` (${list.length})` : ""}`} id="dispatch-offers">
      {offers.isError ? (
        <p role="alert" className="text-sm text-danger">
          {offers.error.message}
        </p>
      ) : offers.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label="Offers">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-2 py-1 font-medium">Transporter</th>
                <th className="px-2 py-1 text-right font-medium">Rate</th>
                <th className="px-2 py-1 font-medium">Status</th>
                <th className="px-2 py-1 font-medium">
                  <span className="sr-only">Answer</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((o) => (
                <tr key={o.id} className="border-t align-top">
                  <td className="px-2 py-1.5">
                    {o.transporterName}
                    <span className="block font-mono text-xs text-muted-foreground">
                      {o.phoneMasked ?? "no contact"} ·{" "}
                      {o.channel === "whatsapp" ? "WhatsApp" : "Call"} · batch {o.batch}
                    </span>
                    {o.phoneMasked ? (
                      <CallButton
                        target="transporter"
                        id={o.transporterId}
                        name={o.transporterName}
                        bookingId={booking.id}
                      />
                    ) : null}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {formatRupees(o.acceptedRatePaise ?? o.offeredRatePaise)}
                    {o.counterRatePaise && o.status === "countered" ? (
                      <span className="block text-xs font-medium">
                        Counter {formatRupees(o.counterRatePaise)}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-2 py-1.5">
                    <StatusBadge status={o.status} />
                    <span className="block text-xs text-muted-foreground">
                      {o.declineReason ??
                        (o.callOutcome === "call_back" && o.callBackAt
                          ? `Call back ${formatShortIST(o.callBackAt)}`
                          : o.callOutcome === "no_answer"
                            ? "No answer"
                            : o.status === "pending" && o.expiresAt
                              ? `Expires ${formatShortIST(o.expiresAt)}`
                              : o.respondedAt
                                ? formatAgo(o.respondedAt)
                                : "")}
                      {o.approvalStatus === "pending"
                        ? " · waiting for a team lead"
                        : o.approvalStatus === "approved"
                          ? " · counter approved"
                          : o.approvalStatus === "rejected"
                            ? " · counter rejected"
                            : ""}
                    </span>
                  </td>
                  <td className="px-2 py-1.5">
                    {canEdit && open(o) && booking.status === "offered" ? (
                      <div className="flex flex-wrap justify-end gap-1">
                        {o.status === "countered" ? (
                          <>
                            <Button
                              size="sm"
                              className="min-h-7 px-2"
                              disabled={acceptCounter.isPending || o.approvalStatus === "pending"}
                              onClick={() => acceptCounter.mutate(o.id)}
                            >
                              Accept counter
                            </Button>
                            {needsApproval === o.id || o.approvalStatus === "rejected" ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                className="min-h-7 px-2"
                                onClick={() => setDialog({ kind: "approval", offer: o })}
                              >
                                Ask approval
                              </Button>
                            ) : null}
                          </>
                        ) : (
                          <Button
                            size="sm"
                            className="min-h-7 px-2"
                            disabled={respond.isPending}
                            onClick={() => respond.mutate({ offerId: o.id, outcome: "accepted" })}
                          >
                            Accepted
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          className="min-h-7 px-2"
                          onClick={() => setDialog({ kind: "declined", offer: o })}
                        >
                          Declined
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="min-h-7 px-2"
                          onClick={() => setDialog({ kind: "countered", offer: o })}
                        >
                          Counter
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="min-h-7 px-2"
                          disabled={respond.isPending}
                          onClick={() => respond.mutate({ offerId: o.id, outcome: "no_answer" })}
                        >
                          No answer
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="min-h-7 px-2"
                          onClick={() => setDialog({ kind: "call_back", offer: o })}
                        >
                          Call back
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="min-h-7 px-2"
                          onClick={() => setDialog({ kind: "withdraw", offer: o })}
                        >
                          Withdraw
                        </Button>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ReasonDialog
        open={dialog?.kind === "declined"}
        onOpenChange={(v) => !v && setDialog(null)}
        title={`${dialog?.offer.transporterName ?? "Transporter"} declined`}
        description="Why they declined. It counts in their acceptance rate."
        confirmLabel="Save"
        suggestions={["No truck free", "Rate too low", "Lane not served", "Driver not available"]}
        onConfirm={async (reason) => {
          if (dialog)
            await respond.mutateAsync({ offerId: dialog.offer.id, outcome: "declined", reason });
        }}
      />
      <ReasonDialog
        open={dialog?.kind === "withdraw"}
        onOpenChange={(v) => !v && setDialog(null)}
        title={`Withdraw the offer to ${dialog?.offer.transporterName ?? "the transporter"}`}
        description="Stored in the audit log with your name."
        confirmLabel="Withdraw"
        suggestions={["Offered by mistake", "Rate changed", "Shipper changed the pickup"]}
        onConfirm={async (reason) => {
          if (dialog) {
            await api.withdrawOffer(dialog.offer.id, reason);
            await done("Offer withdrawn");
          }
        }}
      />
      <ReasonDialog
        open={dialog?.kind === "approval"}
        onOpenChange={(v) => !v && setDialog(null)}
        title={`Ask approval for ${dialog?.offer.counterRatePaise ? formatRupees(dialog.offer.counterRatePaise) : "the counter"}`}
        description="The counter leaves less than the minimum margin. A team lead decides; you are notified."
        confirmLabel="Ask approval"
        suggestions={[
          "Only truck free for this pickup",
          "Festival week rates",
          "Repeat shipper, keep the load",
        ]}
        onConfirm={async (reason) => {
          if (dialog) {
            await api.requestCounterApproval(dialog.offer.id, reason);
            setNeedsApproval(null);
            await done("Approval requested");
          }
        }}
      />
      <AmountOrTimeDialog
        kind={dialog?.kind === "countered" || dialog?.kind === "call_back" ? dialog.kind : null}
        offer={dialog?.offer ?? null}
        onClose={() => setDialog(null)}
        onSave={async (value) => {
          if (!dialog) return;
          if (dialog.kind === "countered") {
            await respond.mutateAsync({
              offerId: dialog.offer.id,
              outcome: "countered",
              counterPaise: value as number,
            });
          } else {
            await respond.mutateAsync({
              offerId: dialog.offer.id,
              outcome: "call_back",
              callBackAt: value as string,
            });
          }
        }}
      />
    </Panel>
  );
}

/** Counter amount (₹) or call-back time (IST). */
function AmountOrTimeDialog({
  kind,
  offer,
  onClose,
  onSave,
}: {
  kind: "countered" | "call_back" | null;
  offer: BookingOffer | null;
  onClose: () => void;
  onSave: (value: number | string) => Promise<void>;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [was, setWas] = useState(kind);
  if (was !== kind) {
    setWas(kind);
    setValue("");
    setError(null);
  }
  async function submit() {
    let parsed: number | string | null;
    if (kind === "countered") {
      parsed = rupeesToPaise(value);
      if (!parsed) return setError("Enter the amount they asked for");
    } else {
      parsed = istLocalToIso(value);
      if (!parsed || Date.parse(parsed) < Date.now()) return setError("Pick a time in the future");
    }
    setPending(true);
    try {
      await onSave(parsed);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <FormDialog
      open={kind !== null}
      onOpenChange={(v) => !v && onClose()}
      title={
        kind === "countered"
          ? `Counter from ${offer?.transporterName ?? ""}`
          : `Call ${offer?.transporterName ?? ""} back`
      }
      description={
        kind === "countered"
          ? `Offered ${offer ? formatRupees(offer.offeredRatePaise) : ""}. Inside the margin you can accept it straight away; above it a team lead approves.`
          : "The offer stays open. The time is IST."
      }
      submitLabel="Save"
      pending={pending}
      error={error}
      onSubmit={() => void submit()}
    >
      {kind === "countered" ? (
        <TextField
          id="counter-amount"
          label="Their price (₹)"
          inputMode="numeric"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      ) : (
        <div className="grid gap-1">
          <label htmlFor="call-back-at" className="text-sm font-medium">
            Call back at
          </label>
          <input
            id="call-back-at"
            type="datetime-local"
            className={INPUT_CLASS}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </div>
      )}
    </FormDialog>
  );
}

function AssignPanel({ booking }: { booking: DispatchBooking }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const { toast } = useToast();
  const invalidate = useInvalidateDispatch();
  const canEdit = usePermission("dispatch.edit");
  const [truck, setTruck] = useState("");
  const [driver, setDriver] = useState("");
  const [eta, setEta] = useState("");
  const [error, setError] = useState<string | null>(null);
  const options = useQuery({
    queryKey: queryKeys.assignable(membership.clientAccountId, booking.id),
    queryFn: () => api.assignable(booking.id),
  });
  const assign = useMutation({
    mutationFn: () => api.assignTruck(booking.id, truck, driver, istLocalToIso(eta) ?? undefined),
    onSuccess: async () => {
      await invalidate();
      toast({ title: "Truck assigned: shipper and driver messages queued", variant: "success" });
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Panel
      title={`Assign a truck from ${booking.transporterName ?? "the transporter"}`}
      id="dispatch-assign"
    >
      {options.isError ? (
        <p role="alert" className="text-sm text-danger">
          {options.error.message}
        </p>
      ) : options.isPending ? (
        <p className="text-sm text-muted-foreground">Loading trucks and drivers…</p>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (!truck || !driver) return setError("Pick a truck and a driver");
            setError(null);
            assign.mutate();
          }}
        >
          <TruckDriverSelects
            trucks={options.data.trucks}
            drivers={options.data.drivers}
            truck={truck}
            driver={driver}
            onTruck={setTruck}
            onDriver={setDriver}
            currentTruckId={null}
          />
          <div className="grid gap-1">
            <label htmlFor="assign-eta" className="text-sm font-medium">
              ETA at pickup (optional)
            </label>
            <input
              id="assign-eta"
              type="datetime-local"
              className={cn(INPUT_CLASS, "w-48")}
              value={eta}
              onChange={(e) => setEta(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="sm"
            className="min-h-8"
            disabled={!canEdit || assign.isPending}
          >
            Assign truck
          </Button>
          {error ? (
            <p role="alert" className="w-full text-sm text-danger">
              {error}
            </p>
          ) : null}
        </form>
      )}
    </Panel>
  );
}

function TruckDriverSelects({
  trucks,
  drivers,
  truck,
  driver,
  onTruck,
  onDriver,
  currentTruckId,
}: {
  trucks: {
    id: string;
    vehicleNumber: string;
    truckTypeSlug: string;
    ok: boolean;
    reason: string | null;
  }[];
  drivers: {
    id: string;
    name: string;
    phoneMasked: string | null;
    languages: string[];
    ok: boolean;
    reason: string | null;
  }[];
  truck: string;
  driver: string;
  onTruck: (id: string) => void;
  onDriver: (id: string) => void;
  currentTruckId: string | null;
}) {
  return (
    <>
      <div className="grid gap-1">
        <label htmlFor="assign-truck" className="text-sm font-medium">
          Truck
        </label>
        <SelectField
          id="assign-truck"
          value={truck}
          onChange={(e) => onTruck(e.target.value)}
          className="w-64"
        >
          <option value="">Pick a truck</option>
          {trucks.map((t) => (
            <option key={t.id} value={t.id} disabled={!t.ok && t.id !== currentTruckId}>
              {t.vehicleNumber} · {t.truckTypeSlug}
              {t.id === currentTruckId
                ? " (current)"
                : t.ok
                  ? ""
                  : ` (${t.reason ?? "not usable"})`}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="grid gap-1">
        <label htmlFor="assign-driver" className="text-sm font-medium">
          Driver
        </label>
        <SelectField
          id="assign-driver"
          value={driver}
          onChange={(e) => onDriver(e.target.value)}
          className="w-64"
        >
          <option value="">Pick a driver</option>
          {drivers.map((d) => (
            <option key={d.id} value={d.id} disabled={!d.ok}>
              {d.name} · {d.phoneMasked ?? "no phone"}
              {d.languages.length ? ` · ${d.languages.join(", ")}` : ""}
              {d.ok ? "" : ` (${d.reason ?? "not usable"})`}
            </option>
          ))}
        </SelectField>
      </div>
    </>
  );
}

function ChangeAssignmentPanel({ booking }: { booking: DispatchBooking }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const { toast } = useToast();
  const invalidate = useInvalidateDispatch();
  const canEdit = usePermission("dispatch.edit");
  const [truck, setTruck] = useState(booking.truckId ?? "");
  const [driver, setDriver] = useState(booking.driverId ?? "");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = useQuery({
    queryKey: queryKeys.assignable(membership.clientAccountId, booking.id),
    queryFn: () => api.assignable(booking.id),
    enabled: canEdit,
  });
  const unchanged = truck === booking.truckId && driver === booking.driverId;
  return (
    <Panel title="Truck and driver" id="dispatch-change">
      <p className="mb-2 text-sm">
        {booking.vehicleNumber ?? "—"} · {booking.driverName ?? "—"} (
        {booking.transporterName ?? "—"})
      </p>
      {canEdit && options.data ? (
        <div className="flex flex-wrap items-end gap-2">
          <TruckDriverSelects
            trucks={options.data.trucks}
            drivers={options.data.drivers}
            truck={truck}
            driver={driver}
            onTruck={setTruck}
            onDriver={setDriver}
            currentTruckId={booking.truckId}
          />
          <Button
            size="sm"
            variant="secondary"
            className="min-h-8"
            disabled={unchanged || !truck || !driver}
            onClick={() => setAsking(true)}
          >
            Change
          </Button>
          {error ? (
            <p role="alert" className="w-full text-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
      <ReasonDialog
        open={asking}
        onOpenChange={setAsking}
        title="Change truck or driver"
        description="The shipper and the new driver are told. The reason is stored in the audit log."
        confirmLabel="Change"
        suggestions={["Truck broke down", "Driver not available", "Transporter swapped the truck"]}
        onConfirm={async (reason) => {
          try {
            await api.changeAssignment(booking.id, truck, driver, reason);
            setError(null);
            await invalidate();
            toast({ title: "Changed: shipper and driver messages queued", variant: "success" });
          } catch (e) {
            setError(errorMessage(e));
            throw e;
          }
        }}
      />
    </Panel>
  );
}
