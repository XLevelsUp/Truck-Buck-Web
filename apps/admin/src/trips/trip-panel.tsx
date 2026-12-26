import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";
import { useToast } from "@truckbuck/ui/toaster";

import { CallButton } from "@/calls/call-button";
import { Kbd } from "@/components/kbd";
import { ReasonDialog } from "@/components/reason-dialog";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import type {
  ChecklistItem,
  CreatedTrackingLink,
  PodFile,
  TripDetail,
  TripEvent,
  TripException,
} from "@/data/trips-api";
import { errorMessage } from "@/directory/directory-utils";
import { Panel, TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { detentionText, formatDue, formatShortIST, istLocalToIso, sinceText } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";
import { TicketButton } from "@/tickets/ticket-button";

import { CheckCallDialog } from "./check-call-dialog";
import { PodDialog, PodFileDialog, RaiseExceptionDialog } from "./trip-dialogs";
import { TripPapersPanel } from "./trip-papers";
import {
  allowedMoves,
  POD_SOURCE_LABELS,
  podOpen,
  riskTone,
  ruleLabel,
  SOURCE_LABELS,
  stateLabel,
} from "./trip-utils";
import { useInvalidateTrips } from "./use-invalidate-trips";

type DialogKind = "check" | "exception" | "pod" | "reschedule" | "link" | null;

/**
 * Everything about one trip: who owns it, the next check-call, detention,
 * exceptions with their checklists, POD, the tracking link and the timeline.
 * c logs a check-call, e raises an exception, p adds the POD.
 */
export function TripPanel({ bookingId }: { bookingId: string }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const { toast } = useToast();
  const invalidate = useInvalidateTrips();
  const [dialog, setDialog] = useState<DialogKind>(null);

  const query = useQuery({
    queryKey: queryKeys.tripDetail(membership.clientAccountId, bookingId),
    queryFn: () => api.tripDetail(bookingId),
    refetchInterval: 30_000,
  });
  const detail = query.data;

  const saved = async (message: string) => {
    setDialog(null);
    await invalidate();
    toast({ title: message, variant: "success" });
  };
  const fail = (e: unknown) =>
    toast({ title: "Not saved", description: errorMessage(e), variant: "danger" });

  const claim = useMutation({
    mutationFn: (take: boolean) => api.claimTrip(bookingId, take),
    // Not `saved`: taking the trip must not close a form opened meanwhile (c right after Take it).
    onSuccess: async (_d, take) => {
      await invalidate();
      toast({ title: take ? "The trip is yours" : "Released to the team", variant: "success" });
    },
    onError: fail,
  });

  useHotkeys(
    {
      c: () => detail?.canEdit && setDialog("check"),
      e: () => detail?.canEdit && setDialog("exception"),
      p: () => detail && detail.canEdit && podOpen(detail) && setDialog("pod"),
    },
    dialog === null,
  );

  if (query.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        {query.error.message}
      </p>
    );
  }
  if (!detail) return <p className="text-sm text-muted-foreground">Loading…</p>;

  const { booking: b, trip: t } = detail;
  const mine = t.ownerId === membership.staffId;
  const openCall = detail.checkCalls.find((c) => !c.doneAt) ?? null;
  const due = openCall ? formatDue(openCall.dueAt) : null;
  const tone = riskTone(t.delayRisk);
  const openExceptions = detail.exceptions.filter((x) => x.status === "open");

  return (
    <div className="grid gap-3">
      <section
        aria-label="Trip"
        className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-surface p-3"
      >
        <div className="grid gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/bookings/${b.id}`} className="font-mono text-sm underline">
              {b.ref}
            </Link>
            <StatusBadge status={b.status} label={stateLabel(b.status)} />
            {b.status === "exception" && b.exceptionFromState ? (
              <span className="text-xs text-muted-foreground">
                stopped at {stateLabel(b.exceptionFromState)}
              </span>
            ) : null}
          </div>
          <p className="text-base font-semibold">
            {b.fromCity ?? "?"} → {b.toCity ?? "?"}
          </p>
          <p className="text-sm text-muted-foreground">
            {b.shipperName ?? "—"} · {b.truckTypeSlug}
            {b.material ? ` · ${b.material}` : ""}
          </p>
          <p className="text-sm">
            <span className="font-mono">{t.vehicleNumber ?? "—"}</span> · {t.driverName ?? "—"}{" "}
            <span className="font-mono text-xs text-muted-foreground">
              {t.driverPhoneMasked ?? ""}
            </span>{" "}
            · {b.transporterName ?? "—"}{" "}
            {t.driverPhoneMasked ? (
              <CallButton target="trip" id={b.id} name={t.driverName ?? "the driver"} />
            ) : null}
          </p>
        </div>
        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 text-sm">
          <dt className="text-muted-foreground">Last update</dt>
          <dd>
            {sinceText(t.lastEventAt, t.lastSource)}
            {t.lastLocationText ? ` · ${t.lastLocationText}` : ""}
          </dd>
          <dt className="text-muted-foreground">ETA</dt>
          <dd>{t.eta ? formatShortIST(t.eta) : "—"}</dd>
          <dt className="text-muted-foreground">Delay risk</dt>
          <dd
            className={cn(
              "font-medium",
              tone === "danger" && "text-danger",
              tone === "warning" && "text-warning",
            )}
          >
            {t.delayRisk === "none" ? "None" : t.delayRisk}
          </dd>
          <dt className="text-muted-foreground">Owner</dt>
          <dd className="flex items-center gap-2">
            {t.ownerName ?? "Unassigned"}
            {detail.canEdit ? (
              <Button
                size="sm"
                variant="ghost"
                className="min-h-6 px-1.5"
                disabled={claim.isPending}
                onClick={() => claim.mutate(!mine)}
              >
                {mine ? "Release" : "Take it"}
              </Button>
            ) : null}
          </dd>
        </dl>
        {detail.canEdit ? (
          <div className="flex w-full flex-wrap gap-2">
            <Button size="sm" onClick={() => setDialog("check")}>
              Log check-call <Kbd keys="c" />
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setDialog("exception")}>
              Raise exception <Kbd keys="e" />
            </Button>
            {podOpen(detail) ? (
              <Button size="sm" variant="secondary" onClick={() => setDialog("pod")}>
                Add POD <Kbd keys="p" />
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>

      <div className="grid gap-3 xl:grid-cols-2">
        <Panel
          title="Next check-call"
          id="trip-next-check"
          actions={
            openCall && detail.canEdit ? (
              <Button
                size="sm"
                variant="ghost"
                className="min-h-7"
                onClick={() => setDialog("reschedule")}
              >
                Reschedule
              </Button>
            ) : null
          }
        >
          {openCall && due ? (
            <p className="text-sm">
              {ruleLabel(openCall.rule)} ·{" "}
              <span className={cn("font-medium", due.overdue && "text-danger")}>{due.text}</span>
              {openCall.escalatedAt ? (
                <span className="ml-2 text-xs text-danger">escalated</span>
              ) : null}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              None due. The sweep adds the next one by the rules.
            </p>
          )}
        </Panel>
        <Panel title="Detention" id="trip-detention">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
            <dt className="text-muted-foreground">At pickup</dt>
            <dd className={cn(t.detentionPickupMinutes > 0 && "font-medium text-warning")}>
              {detentionText(t.detentionPickupMinutes)}{" "}
              <span className="text-xs text-muted-foreground">
                (after {t.detentionFreeHours.pickup} h free)
              </span>
            </dd>
            <dt className="text-muted-foreground">At drop</dt>
            <dd className={cn(t.detentionDropMinutes > 0 && "font-medium text-warning")}>
              {detentionText(t.detentionDropMinutes)}{" "}
              <span className="text-xs text-muted-foreground">
                (after {t.detentionFreeHours.drop} h free)
              </span>
            </dd>
          </dl>
        </Panel>
      </div>

      <ExceptionsPanel detail={detail} exceptions={openExceptions} onSaved={saved} onError={fail} />
      <PodPanel detail={detail} onSaved={saved} onError={fail} />
      <TripPapersPanel
        accountId={membership.clientAccountId}
        bookingId={b.id}
        canEdit={detail.canEdit}
      />
      <TrackingPanel detail={detail} onCreate={() => setDialog("link")} onSaved={saved} />
      <Timeline detail={detail} onSaved={saved} onError={fail} />

      {dialog === "check" ? (
        <CheckCallDialog detail={detail} onClose={() => setDialog(null)} onSaved={saved} />
      ) : null}
      {dialog === "exception" ? (
        <RaiseExceptionDialog detail={detail} onClose={() => setDialog(null)} onSaved={saved} />
      ) : null}
      {dialog === "pod" ? (
        <PodDialog detail={detail} onClose={() => setDialog(null)} onSaved={saved} />
      ) : null}
      {dialog === "reschedule" && openCall ? (
        <RescheduleDialog
          checkCallId={openCall.id}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      ) : null}
      {dialog === "link" ? (
        <TrackingLinkDialog
          bookingId={b.id}
          onClose={() => setDialog(null)}
          onCreated={() => invalidate()}
        />
      ) : null}
    </div>
  );
}

function ExceptionsPanel({
  detail,
  exceptions,
  onSaved,
  onError,
}: {
  detail: TripDetail;
  exceptions: TripException[];
  onSaved: (message: string) => Promise<void>;
  onError: (e: unknown) => void;
}) {
  const api = useConsoleApi();
  const [resolving, setResolving] = useState<TripException | null>(null);
  const tick = useMutation({
    mutationFn: ({ id, checklist }: { id: string; checklist: ChecklistItem[] }) =>
      api.updateException(id, { checklist }),
    onSuccess: () => onSaved("Checklist saved"),
    onError,
  });
  const resolved = detail.exceptions.filter((x) => x.status === "resolved");
  if (detail.exceptions.length === 0) return null;
  return (
    <Panel title={`Exceptions (${exceptions.length} open)`} id="trip-exceptions">
      <ul className="grid gap-2">
        {exceptions.map((x) => {
          const due = formatDue(x.dueAt);
          const canResolve = detail.canEdit && (!x.blocksTrip || detail.canApprove);
          return (
            <li key={x.id} className="rounded-md border p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  {x.label}{" "}
                  <span className="text-xs text-muted-foreground">
                    {x.severity}
                    {x.blocksTrip ? " · trip stopped" : ""}
                    {x.raisedBySystem ? " · raised by the system" : ""}
                  </span>
                </p>
                <span className={cn("text-xs", due.overdue && "font-medium text-danger")}>
                  {due.text}
                  {x.ownerName ? ` · ${x.ownerName}` : ""}
                </span>
              </div>
              {x.notes ? <p className="text-sm text-muted-foreground">{x.notes}</p> : null}
              {x.ticketId ? (
                <Link to={`/tickets/${x.ticketId}`} className="text-sm text-link underline">
                  Ticket {x.ticketRef}
                </Link>
              ) : (
                <TicketButton
                  label="Open a ticket"
                  start={{
                    bookingId: detail.booking.id,
                    bookingRef: detail.booking.ref,
                    exceptionId: x.id,
                    subject: `${x.label} on ${detail.booking.ref}`,
                  }}
                />
              )}
              <ul className="mt-1 grid gap-0.5">
                {x.checklist.map((c, i) => (
                  <li key={c.item}>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={c.done}
                        disabled={!detail.canEdit || tick.isPending}
                        onChange={(e) =>
                          tick.mutate({
                            id: x.id,
                            checklist: x.checklist.map((item, j) =>
                              j === i ? { ...item, done: e.target.checked } : item,
                            ),
                          })
                        }
                      />
                      <span className={cn(c.done && "text-muted-foreground line-through")}>
                        {c.item}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              {canResolve ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="mt-2 min-h-7"
                  onClick={() => setResolving(x)}
                >
                  {x.blocksTrip ? "Resolve and resume the trip" : "Resolve"}
                </Button>
              ) : x.blocksTrip ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  A team lead resolves this and resumes the trip.
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {resolved.length ? (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            {resolved.length} resolved
          </summary>
          <ul className="mt-1 grid gap-1">
            {resolved.map((x) => (
              <li key={x.id}>
                {x.label}: {x.resolution ?? "—"}{" "}
                <span className="text-xs text-muted-foreground">
                  {x.resolvedAt ? formatShortIST(x.resolvedAt) : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <ReasonDialog
        open={resolving !== null}
        onOpenChange={(v) => !v && setResolving(null)}
        title={`Resolve: ${resolving?.label ?? ""}`}
        description={
          resolving?.blocksTrip
            ? `The trip resumes at ${stateLabel(detail.booking.exceptionFromState ?? "")}.`
            : "Stored with the exception and in the audit log."
        }
        confirmLabel="Resolve"
        suggestions={[
          "Repaired, trip continues",
          "Shipper informed, new ETA agreed",
          "Driver reached",
        ]}
        onConfirm={async (resolution) => {
          if (!resolving) return;
          await api.resolveException(resolving.id, resolution);
          setResolving(null);
          await onSaved("Exception resolved");
        }}
      />
    </Panel>
  );
}

function PodPanel({
  detail,
  onSaved,
  onError,
}: {
  detail: TripDetail;
  onSaved: (message: string) => Promise<void>;
  onError: (e: unknown) => void;
}) {
  const api = useConsoleApi();
  const [file, setFile] = useState<PodFile | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const verify = useMutation({
    mutationFn: (podId: string) => api.verifyPod(podId, true),
    onSuccess: () => onSaved("POD verified: delivery message queued to the shipper"),
    onError,
  });
  if (detail.pods.length === 0) {
    return podOpen(detail) ? (
      <Panel title="POD" id="trip-pod">
        <p className="text-sm text-muted-foreground">
          Unloaded. Add the POD photos or PDF (press <Kbd keys="p" />
          ).
        </p>
      </Panel>
    ) : null;
  }
  return (
    <Panel title="POD" id="trip-pod">
      <ul className="grid gap-2">
        {detail.pods.map((p) => (
          <li key={p.id} className="rounded-md border p-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <StatusBadge status={p.status} /> Received by {p.receivedBy ?? "—"}
                {p.receivedAt ? `, ${formatShortIST(p.receivedAt)}` : ""}
              </span>
              <span className="text-xs text-muted-foreground">
                Submitted {formatShortIST(p.createdAt)}
                {POD_SOURCE_LABELS[p.source] ? ` by ${POD_SOURCE_LABELS[p.source]}` : ""}
              </span>
            </div>
            <p className="text-muted-foreground">
              Packages {p.packagesReceived ?? "—"}
              {detail.booking.packages ? ` of ${detail.booking.packages}` : ""}
              {p.shortageNotes ? ` · shortage: ${p.shortageNotes}` : ""}
              {p.damageNotes ? ` · damage: ${p.damageNotes}` : ""}
            </p>
            {p.rejectionReason ? (
              <p className="text-danger">Rejected: {p.rejectionReason}</p>
            ) : null}
            <div className="mt-1 flex flex-wrap gap-1">
              {p.files.map((f) => (
                <Button
                  key={f.id}
                  size="sm"
                  variant="ghost"
                  className="min-h-7 px-2"
                  onClick={() => setFile(f)}
                >
                  {f.fileName}
                </Button>
              ))}
            </div>
            {p.status === "pending" && detail.canApprove ? (
              p.submittedByMe ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  You submitted this POD; someone else verifies it.
                </p>
              ) : (
                <div className="mt-2 flex gap-2">
                  <Button
                    size="sm"
                    className="min-h-7"
                    loading={verify.isPending}
                    onClick={() => verify.mutate(p.id)}
                  >
                    Verify
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="min-h-7"
                    onClick={() => setRejecting(p.id)}
                  >
                    Reject
                  </Button>
                </div>
              )
            ) : null}
          </li>
        ))}
      </ul>
      {file ? <PodFileDialog file={file} onClose={() => setFile(null)} /> : null}
      <ReasonDialog
        open={rejecting !== null}
        onOpenChange={(v) => !v && setRejecting(null)}
        title="Reject the POD"
        description="The submitter is told why and asked for a new one."
        confirmLabel="Reject"
        suggestions={["Stamp or signature not readable", "Wrong document", "Packages do not match"]}
        onConfirm={async (reason) => {
          if (!rejecting) return;
          await api.verifyPod(rejecting, false, reason);
          setRejecting(null);
          await onSaved("POD rejected: the submitter is told");
        }}
      />
    </Panel>
  );
}

function TrackingPanel({
  detail,
  onCreate,
  onSaved,
}: {
  detail: TripDetail;
  onCreate: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const api = useConsoleApi();
  const [revoking, setRevoking] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const active = detail.trackingLinks.filter((l) => !l.revokedAt && Date.parse(l.expiresAt) > now);
  return (
    <Panel
      title="Tracking link"
      id="trip-tracking"
      actions={
        detail.canEdit ? (
          <Button size="sm" variant="secondary" className="min-h-7" onClick={onCreate}>
            New link
          </Button>
        ) : null
      }
    >
      {active.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No live link. A link shows the shipper the trip status, last city and ETA; no phone
          numbers or prices.
        </p>
      ) : (
        <ul className="grid gap-1 text-sm">
          {active.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                Created {formatShortIST(l.createdAt)} · expires {formatShortIST(l.expiresAt)} ·{" "}
                {l.views} view{l.views === 1 ? "" : "s"}
              </span>
              {detail.canEdit ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-7"
                  onClick={() => setRevoking(l.id)}
                >
                  Revoke
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <ReasonDialog
        open={revoking !== null}
        onOpenChange={(v) => !v && setRevoking(null)}
        title="Revoke the tracking link"
        description="The link stops working at once."
        confirmLabel="Revoke"
        suggestions={["Shipper asked to stop sharing", "Sent to the wrong person"]}
        onConfirm={async (reason) => {
          if (!revoking) return;
          await api.revokeTrackingLink(revoking, reason);
          setRevoking(null);
          await onSaved("Link revoked");
        }}
      />
    </Panel>
  );
}

function TrackingLinkDialog({
  bookingId,
  onClose,
  onCreated,
}: {
  bookingId: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const api = useConsoleApi();
  const [send, setSend] = useState(true);
  const [created, setCreated] = useState<CreatedTrackingLink | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.createTrackingLink(bookingId, send),
    onSuccess: (link) => {
      setCreated(link);
      onCreated();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={created ? "Link ready" : "New tracking link"}
      description={
        created
          ? "Shown once. Copy it now; only its fingerprint is stored."
          : "Valid for 7 days. You can revoke it any time."
      }
      submitLabel={created ? "Done" : "Create link"}
      pending={create.isPending}
      error={error}
      onSubmit={() => (created ? onClose() : create.mutate())}
    >
      {created ? (
        <div className="grid gap-2">
          <TextField id="tracking-url" label="Link" readOnly value={created.url} />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              void navigator.clipboard.writeText(created.url).then(() => setCopied(true));
            }}
          >
            {copied ? "Copied" : "Copy link"}
          </Button>
          {send ? (
            <p className="text-xs text-muted-foreground">
              Queued to the shipper on WhatsApp in their language.
            </p>
          ) : null}
        </div>
      ) : (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} />
          Send it to the shipper on WhatsApp (queued)
        </label>
      )}
    </FormDialog>
  );
}

function RescheduleDialog({
  checkCallId,
  onClose,
  onSaved,
}: {
  checkCallId: string;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const api = useConsoleApi();
  const [when, setWhen] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (dueAt: string) => api.rescheduleCheckCall(checkCallId, dueAt, reason.trim()),
    onSuccess: () => onSaved("Check-call moved"),
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Reschedule the check-call"
      description="For example when the driver asks to be called after a halt."
      submitLabel="Save"
      pending={save.isPending}
      error={error}
      onSubmit={() => {
        const iso = istLocalToIso(when);
        if (!iso || Date.parse(iso) < Date.now()) return setError("Pick a time in the future");
        if (reason.trim().length < 5) return setError("Say why (a few words)");
        setError(null);
        save.mutate(iso);
      }}
    >
      <TextField
        id="reschedule-at"
        label="Call at (IST)"
        type="datetime-local"
        value={when}
        onChange={(e) => setWhen(e.target.value)}
      />
      <TextField
        id="reschedule-reason"
        label="Reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormDialog>
  );
}

function eventText(e: TripEvent): string {
  if (e.kind === "status" && e.state) return `Moved to ${stateLabel(e.state)}`;
  if (e.kind === "location") return `Location: ${e.locationText ?? `${e.lat}, ${e.lng}`}`;
  if (e.kind === "eta" && e.eta) return `ETA ${formatShortIST(e.eta)}`;
  if (e.kind === "exception") return `Exception: ${(e.exceptionType ?? "").replaceAll("_", " ")}`;
  if (e.kind === "detention") {
    const at = typeof e.payload.at === "string" ? e.payload.at : "";
    return `Detention started at ${at}`;
  }
  const text = typeof e.payload.text === "string" ? e.payload.text : null;
  return text ?? e.kind.replaceAll("_", " ");
}

function Timeline({
  detail,
  onSaved,
  onError,
}: {
  detail: TripDetail;
  onSaved: (message: string) => Promise<void>;
  onError: (e: unknown) => void;
}) {
  const api = useConsoleApi();
  const allowed = new Set(allowedMoves(detail.moves).map((m) => m.to));
  const review = useMutation({
    mutationFn: (e: TripEvent) =>
      api.updateTrip({
        bookingId: detail.booking.id,
        source: "whatsapp",
        reviewEventId: e.id,
        ...(e.state && allowed.has(e.state) ? { stateTo: e.state } : {}),
        note: "Driver reply reviewed",
      }),
    onSuccess: () => onSaved("Driver reply applied"),
    onError,
  });
  return (
    <Panel title="Timeline" id="trip-timeline">
      {detail.events.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet.</p>
      ) : (
        <ol className="grid gap-1.5 text-sm">
          {detail.events.slice(0, 50).map((e) => {
            const needsReview = e.payload.needs_review === true && !e.reviewedAt;
            return (
              <li key={e.id} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2">
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatShortIST(e.occurredAt)}
                </span>
                <span>
                  <span className="rounded mr-1.5 border px-1 text-xs">
                    {SOURCE_LABELS[e.source ?? "agent"] ?? e.source}
                  </span>
                  {eventText(e)}
                  {e.locationText ? ` · ${e.locationText}` : ""}
                  {e.by ? <span className="text-xs text-muted-foreground"> · {e.by}</span> : null}
                  {needsReview ? (
                    <span className="ml-2 inline-flex items-center gap-1">
                      <span className="text-xs font-medium text-warning">
                        driver reply
                        {typeof e.payload.text === "string" ? `: “${e.payload.text}”` : ""}
                      </span>
                      {detail.canEdit ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="min-h-6 px-1.5"
                          disabled={review.isPending}
                          onClick={() => review.mutate(e)}
                        >
                          {e.state && allowed.has(e.state)
                            ? `Apply: ${stateLabel(e.state)}`
                            : "Mark reviewed"}
                        </Button>
                      ) : null}
                    </span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}
