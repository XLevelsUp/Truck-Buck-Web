import { type ReactNode, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";

import {
  allowedTransitions,
  type BookingState,
  bookingStateLabel,
} from "@truckbuck/types/booking-states";
import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { CallButton } from "@/calls/call-button";
import { MessagesPanel } from "@/comms/messages-panel";
import { AuditTimeline } from "@/components/audit-timeline";
import { Kbd } from "@/components/kbd";
import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { StatusBadge } from "@/components/status-badge";
import type { RecordRow, RecordScreen } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { BookingTimelinePanel, CancelBookingDialog } from "@/desk/booking-extras";
import { Panel } from "@/directory/form-bits";
import { ShipperBody, TransporterBody, TransporterHeader } from "@/directory/record-bodies";
import { MoneyPanel } from "@/finance/money-panel";
import { usePermission } from "@/hooks/use-permission";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { SCREEN_VIEWS } from "@/records/screens";
import { useActiveMembership } from "@/tenant/tenant-context";
import { BookingTicketsPanel } from "@/tickets/booking-tickets-panel";
import { TripScorePanel } from "@/tickets/score-panel";
import { TicketButton } from "@/tickets/ticket-button";
import { BookingTripPanel } from "@/trips/booking-trip-panel";
import { TRIP_MOVES, TRIP_STATES } from "@/trips/trip-utils";

/** Delivered: the shipper can say how the trip was. */
const SCORED_STATES = new Set([
  "unloaded",
  "pod_collected",
  "pod_verified",
  "invoiced",
  "paid",
  "settled",
  "closed",
]);
/** These follow the invoice, the receipt and the payout (Finance). */
const FINANCE_MOVES = new Set(["invoiced", "paid", "settled"]);
const DISPATCH_MOVES = new Set(["offered", "accepted", "assigned"]);
const DISPATCH_STATES = new Set(["confirmed", "offered", "accepted", "assigned", "reached_pickup"]);

/**
 * The standard record layout: header with key facts, status and actions;
 * details on the left; History (audit timeline) on the right. Used for every
 * entity; bookings also get their allowed state moves.
 */
export function RecordPage({ screen }: { screen: RecordScreen }) {
  const { id = "" } = useParams();
  const view = SCREEN_VIEWS[screen];
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const navigate = useNavigate();

  const record = useQuery({
    queryKey: queryKeys.record(membership.clientAccountId, screen, id),
    queryFn: () => api.getRecord(membership.clientAccountId, screen, id),
  });
  useHotkeys({ Escape: () => void navigate(view.path) });

  if (record.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (record.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        {record.error.message}
      </p>
    );
  }
  if (!record.data) {
    return (
      <>
        <PageHeader title="Not found" />
        <p className="text-sm text-muted-foreground">
          It doesn&apos;t exist in this account, or your role can&apos;t see it.
        </p>
        <Link to={view.path} className="text-sm text-link underline">
          Back to {view.title.toLowerCase()}
        </Link>
      </>
    );
  }
  return <RecordView screen={screen} row={record.data} />;
}

function RecordView({ screen, row }: { screen: RecordScreen; row: RecordRow }) {
  const view = SCREEN_VIEWS[screen];
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const status = typeof row.status === "string" ? row.status : null;

  const history = useQuery({
    queryKey: [...queryKeys.auditAll(membership.clientAccountId), view.table, row.id],
    queryFn: () =>
      api.auditFeed({ accountId: membership.clientAccountId, table: view.table, rowId: row.id }),
  });

  const overview = (
    <>
      <Panel title="Details" id="record-details">
        <dl className="grid grid-cols-[10rem_1fr] gap-x-3 gap-y-1 text-sm">
          {view.facts.map((fact) => (
            <Fact key={fact.label} label={fact.label}>
              {fact.value(row)}
            </Fact>
          ))}
        </dl>
      </Panel>
      {(view.sections ?? []).map((section) => (
        <Panel
          key={section.title}
          title={section.title}
          id={`record-${section.title.toLowerCase()}`}
        >
          {section.render(row)}
        </Panel>
      ))}
    </>
  );

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-base text-muted-foreground">
              {typeof row.ref === "string" ? row.ref : ""}
            </span>
            {view.recordTitle(row)}
            {status ? (
              <StatusBadge
                status={status}
                label={screen === "bookings" ? bookingStateLabel(status) : undefined}
              />
            ) : null}
          </span>
        }
        actions={
          <>
            {screen === "shippers" || screen === "transporters" ? (
              <>
                <TicketButton
                  start={{
                    side: screen === "shippers" ? "shipper" : "transporter",
                    partyId: row.id,
                    partyName: view.recordTitle(row),
                  }}
                />
                <CallButton
                  target={screen === "shippers" ? "shipper" : "transporter"}
                  id={row.id}
                  name={view.recordTitle(row)}
                />
              </>
            ) : null}
            <Link to={view.path} className="text-sm text-link underline">
              Back to {view.title.toLowerCase()} <Kbd keys="Escape" className="ml-1" />
            </Link>
          </>
        }
      />

      {screen === "bookings" && status ? (
        <BookingActions row={row} state={status as BookingState} />
      ) : null}

      {screen === "transporters" ? <TransporterHeader row={row} /> : null}

      <div className="grid gap-3 lg:grid-cols-[1fr_22rem]">
        <div className="grid min-w-0 content-start gap-3">
          {screen === "shippers" ? (
            <ShipperBody row={row} overview={overview} />
          ) : screen === "transporters" ? (
            <TransporterBody row={row} overview={overview} />
          ) : (
            overview
          )}
        </div>
        <div className="grid min-w-0 content-start gap-3">
          {screen === "bookings" && status && TRIP_STATES.has(status) ? (
            <BookingTripPanel bookingId={row.id} />
          ) : null}
          {screen === "bookings" ? <MoneyPanel bookingId={row.id} /> : null}
          {screen === "bookings" ? (
            <BookingTicketsPanel
              bookingId={row.id}
              bookingRef={typeof row.ref === "string" ? row.ref : null}
            />
          ) : null}
          {screen === "bookings" && status && SCORED_STATES.has(status) ? (
            <TripScorePanel bookingId={row.id} />
          ) : null}
          {screen === "bookings" ? <BookingTimelinePanel bookingId={row.id} /> : null}
          {screen === "bookings" ? <MessagesPanel scope={{ bookingId: row.id }} /> : null}
          {screen === "shippers" || screen === "transporters" ? (
            <MessagesPanel
              scope={{
                partyType: screen === "shippers" ? "shipper" : "transporter",
                partyId: row.id,
              }}
            />
          ) : null}
          <Panel title="History" id="record-history">
            {history.isError ? (
              <p className="text-sm text-danger">{history.error.message}</p>
            ) : (
              <AuditTimeline entries={history.data ?? []} />
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

/** Buttons for the state moves this role may make (mirror of booking_transitions). */
function BookingActions({ row, state }: { row: RecordRow; state: BookingState }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const canBook = usePermission("bookings.create");
  const canDispatch = usePermission("dispatch.view");
  const canTrips = usePermission("trips.view");
  const exceptionFrom =
    typeof row.exception_from_state === "string"
      ? (row.exception_from_state as BookingState)
      : null;
  // Offering, accepting and assigning happen on the dispatch desk, which records the offer, the rate and the truck.
  // Trip moves happen in the trip tower, which logs the event, closes the check-call and tells the shipper.
  const moves = allowedTransitions(state, membership.permissions, exceptionFrom).filter(
    (t) => !DISPATCH_MOVES.has(t.to) && !TRIP_MOVES.has(t.to) && !FINANCE_MOVES.has(t.to),
  );

  const move = useMutation({
    mutationFn: ({ to, reason }: { to: string; reason?: string }) =>
      api.transitionBooking(row.id, to, reason),
    onSuccess: async (_data, { to }) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.record(membership.clientAccountId, "bookings", row.id),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.recordsAll(membership.clientAccountId, "bookings"),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.auditAll(membership.clientAccountId) }),
      ]);
      toast({ title: `Moved to ${bookingStateLabel(to).toLowerCase()}`, variant: "success" });
    },
  });

  const dispatchLink =
    canDispatch && DISPATCH_STATES.has(state) ? (
      <Link
        to={`/dispatch?booking=${row.id}`}
        className="inline-flex min-h-8 items-center rounded-md bg-primary px-3 text-sm text-primary-foreground focus-ring hover:bg-primary-hover"
      >
        {state === "assigned" || state === "reached_pickup"
          ? "Change truck (dispatch)"
          : "Open in dispatch"}
      </Link>
    ) : null;
  const tripLink =
    canTrips &&
    TRIP_STATES.has(state) &&
    !["invoiced", "paid", "settled", "closed"].includes(state) ? (
      <Link
        to={`/trips?booking=${row.id}`}
        className="inline-flex min-h-8 items-center rounded-md bg-primary px-3 text-sm text-primary-foreground focus-ring hover:bg-primary-hover"
      >
        Open in trips
      </Link>
    ) : null;
  const bookAgain = canBook ? (
    <Link
      to={`/bookings/new?from=${row.id}`}
      className="inline-flex min-h-8 items-center rounded-md border border-border-strong px-3 text-sm focus-ring hover:bg-surface-muted"
    >
      Book again
    </Link>
  ) : null;
  if (moves.length === 0) {
    return (
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {dispatchLink}
        {tripLink}
        {bookAgain}
        <p className="rounded-md bg-surface-muted px-3 py-2 text-sm text-muted-foreground">
          No state moves for your role at this stage.
        </p>
      </div>
    );
  }
  return (
    <div
      className="mb-3 flex flex-wrap items-center gap-2"
      role="toolbar"
      aria-label="Booking actions"
    >
      {moves.map((t) => {
        const needsFields = t.requiredFields.length > 0;
        return (
          <Button
            key={t.to}
            size="sm"
            variant={t.to === "cancelled" || t.to === "exception" ? "secondary" : "primary"}
            className="min-h-8"
            disabled={needsFields || move.isPending}
            title={needsFields ? `Needs ${t.requiredFields.join(", ")}` : undefined}
            onClick={() => {
              if (t.to === "cancelled") setCancelOpen(true);
              else if (t.requiresReason) setReasonFor(t.to);
              else
                move.mutate(
                  { to: t.to },
                  {
                    onError: (error) =>
                      toast({ title: "Not moved", description: error.message, variant: "danger" }),
                  },
                );
            }}
          >
            {t.to === "cancelled"
              ? "Cancel booking"
              : `Move to ${bookingStateLabel(t.to).toLowerCase()}`}
          </Button>
        );
      })}
      {dispatchLink}
      {tripLink}
      {bookAgain}
      <CancelBookingDialog bookingId={row.id} open={cancelOpen} onOpenChange={setCancelOpen} />
      <ReasonDialog
        open={reasonFor !== null}
        onOpenChange={(open) => {
          if (!open) setReasonFor(null);
        }}
        title={reasonFor ? `Move to ${bookingStateLabel(reasonFor).toLowerCase()}` : "Move booking"}
        description="This move needs a reason. It is stored in the audit log with your name."
        confirmLabel="Move booking"
        onConfirm={async (reason) => {
          if (reasonFor) await move.mutateAsync({ to: reasonFor, reason });
        }}
      />
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}
