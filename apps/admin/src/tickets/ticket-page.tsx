import { type ReactNode, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";

import { bookingStateLabel } from "@truckbuck/types/booking-states";
import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";

import { CallButton } from "@/calls/call-button";
import { Kbd } from "@/components/kbd";
import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import type { Ticket, TicketPriority, TicketStatus } from "@/data/tickets-api";
import { errorMessage } from "@/directory/directory-utils";
import { Panel } from "@/directory/form-bits";
import { useNow } from "@/hooks/use-now";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { formatDue, formatShortIST, humanize } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

import { ScorePanel } from "./score-panel";
import { HandOverTicketDialog, ResolveTicketDialog } from "./ticket-dialogs";
import { TicketMoneyPanel } from "./ticket-money-panel";
import { TicketNoteBox } from "./ticket-note-box";
import {
  CATEGORIES,
  categoryLabel,
  levelLabel,
  PRIORITIES,
  ticketDue,
  timelineTitle,
  useTicketWrite,
} from "./ticket-utils";

export function TicketPage() {
  const { id = "" } = useParams();
  const api = useConsoleApi();
  const navigate = useNavigate();
  const { clientAccountId: account } = useActiveMembership();
  const query = useQuery({
    queryKey: queryKeys.ticket(account, id),
    queryFn: () => api.getTicket(id),
    refetchInterval: 60_000,
  });
  useHotkeys({ Escape: () => void navigate("/tickets") });
  if (query.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (query.isError) {
    return (
      <>
        <PageHeader title="Ticket" />
        <p role="alert" className="text-sm text-danger">
          {errorMessage(query.error)}
        </p>
        <Link to="/tickets" className="text-sm text-link underline">
          Back to tickets
        </Link>
      </>
    );
  }
  return <TicketView ticket={query.data} />;
}

type Asking =
  | { kind: "resolve" | "handover" }
  | { kind: "reopen" | "takeover" | "escalate" }
  | { kind: "priority"; priority: TicketPriority };

function TicketView({ ticket: t }: { ticket: Ticket }) {
  const api = useConsoleApi();
  const { staffId } = useActiveMembership();
  const now = useNow();
  const [asking, setAsking] = useState<Asking | null>(null);
  const done = t.status === "resolved" || t.status === "closed";
  const due = ticketDue(t, now);

  const move = useTicketWrite(
    (a: { to: TicketStatus; note?: string; code?: string }) =>
      api.moveTicket(t.id, a.to, a.note, a.code),
    () => "Saved",
  );
  const assign = useTicketWrite(
    (a: { to: string | null; reason?: string }) => api.assignTicket(t.id, a.to, a.reason),
    () => "Saved",
  );
  const update = useTicketWrite(
    (a: { priority?: TicketPriority; category?: string; reason?: string }) =>
      api.updateTicket(
        t.id,
        {
          ...(a.priority ? { priority: a.priority } : {}),
          ...(a.category ? { category: a.category } : {}),
        },
        a.reason,
      ),
    () => "Saved",
  );
  const escalate = useTicketWrite(
    (reason: string) => api.escalateTicket(t.id, reason),
    (level) => `Alerted ${levelLabel(level) ?? "the next level"}`,
  );
  const busy = move.isPending || assign.isPending || update.isPending;

  const button = (label: string, run: () => void, primary = false, key?: string) => (
    <Button
      key={label}
      size="sm"
      variant={primary ? "primary" : "secondary"}
      className="min-h-8"
      disabled={busy}
      onClick={run}
    >
      {label}
      {key ? <Kbd keys={key} className="ml-1" /> : null}
    </Button>
  );
  const canTake = t.canEdit && !done && t.ownerId === null;
  const canSolve = t.canWork && !done && t.ownerId !== null;
  useHotkeys(
    {
      m: () => canTake && assign.mutate({ to: staffId }),
      e: () => canSolve && setAsking({ kind: "resolve" }),
    },
    asking === null,
  );

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-base text-muted-foreground">{t.ref}</span>
            {t.subject}
            <StatusBadge status={t.status} />
          </span>
        }
        actions={
          <>
            {t.partyId && (t.side === "shipper" || t.side === "transporter") ? (
              <CallButton target={t.side} id={t.partyId} name={t.party ?? "them"} />
            ) : null}
            <Link to="/tickets" className="text-sm text-link underline">
              Back to tickets <Kbd keys="Escape" className="ml-1" />
            </Link>
          </>
        }
      />
      <div
        role="toolbar"
        aria-label="Ticket actions"
        className="mb-3 flex flex-wrap items-center gap-2"
      >
        {canTake ? button("Take it", () => assign.mutate({ to: staffId }), true, "m") : null}
        {canSolve ? button("Solve", () => setAsking({ kind: "resolve" }), true, "e") : null}
        {canSolve && t.status !== "open"
          ? button("Back to work", () => move.mutate({ to: "open" }))
          : null}
        {canSolve && t.status !== "waiting_customer"
          ? button("Wait for customer", () => move.mutate({ to: "waiting_customer" }))
          : null}
        {canSolve && t.status !== "waiting_internal"
          ? button("Wait for our side", () => move.mutate({ to: "waiting_internal" }))
          : null}
        {t.canWork && !done && (t.mine || t.canLead)
          ? button(t.ownerId ? "Hand over" : "Give to someone", () =>
              setAsking({ kind: "handover" }),
            )
          : null}
        {t.canEdit && !done && !t.mine && t.ownerId
          ? button("Take over", () => setAsking({ kind: "takeover" }))
          : null}
        {t.canEdit && !done && t.escalationLevel < 4
          ? button("Escalate", () => setAsking({ kind: "escalate" }))
          : null}
        {t.canWork && done ? button("Reopen", () => setAsking({ kind: "reopen" })) : null}
        {t.canWork && t.status === "resolved"
          ? button("Close", () => move.mutate({ to: "closed" }))
          : null}
        <span className={cn("text-sm", due.overdue && "font-medium text-danger")}>
          {done ? "" : due.text}
          {!done && levelLabel(t.escalationLevel)
            ? ` · with ${levelLabel(t.escalationLevel) ?? ""}`
            : ""}
        </span>
      </div>

      <div className="grid gap-3 lg:grid-cols-[1fr_22rem]">
        <div className="grid min-w-0 content-start gap-3">
          {t.resolutionNote ? (
            <Panel title="How it was solved" id="ticket-solution">
              <p className="text-sm">
                <strong>
                  {t.codes.find((c) => c.key === t.resolutionCode)?.label ?? t.resolutionCode}
                </strong>
                : {t.resolutionNote}
              </p>
            </Panel>
          ) : null}
          {t.description ? (
            <Panel title="What happened" id="ticket-description">
              <p className="text-sm break-words whitespace-pre-wrap">{t.description}</p>
            </Panel>
          ) : null}
          {t.canNote ? <TicketNoteBox ticket={t} /> : null}
          <Panel title="Timeline" id="ticket-timeline">
            <ol className="grid gap-2" aria-label="Timeline">
              {t.timeline.map((e) => (
                <li
                  key={`${e.kind}-${e.id}`}
                  className={cn(
                    "border-l-2 pl-2 text-sm",
                    e.internal ? "border-border" : "border-primary",
                  )}
                >
                  <p>
                    <span className="font-medium">{timelineTitle(e)}</span>{" "}
                    <span className="text-xs text-muted-foreground">
                      {formatShortIST(e.at)} · {e.actor ?? "Automatic"}
                    </span>
                  </p>
                  {e.body ? <p className="break-words whitespace-pre-wrap">{e.body}</p> : null}
                  {typeof e.payload.mentioned === "string" ? (
                    <p className="text-xs text-muted-foreground">Told: {e.payload.mentioned}</p>
                  ) : null}
                </li>
              ))}
            </ol>
          </Panel>
        </div>
        <div className="grid min-w-0 content-start gap-3">
          <Panel title="Details" id="ticket-details">
            <dl className="grid grid-cols-[7rem_1fr] items-center gap-x-3 gap-y-1 text-sm">
              <Fact label="For">
                {t.side === "internal" ? (
                  "Internal"
                ) : t.partyId && t.side !== "driver" ? (
                  <Link to={`/${t.side}s/${t.partyId}`} className="text-link underline">
                    {t.party}
                  </Link>
                ) : (
                  (t.party ?? "Not known")
                )}
              </Fact>
              <Fact label="Owner">{t.owner ?? "Nobody"}</Fact>
              <Fact label="About">
                {t.canWork && !done ? (
                  <SelectField
                    aria-label="About"
                    value={t.category}
                    disabled={busy}
                    onChange={(e) => update.mutate({ category: e.target.value })}
                  >
                    {CATEGORIES.map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </SelectField>
                ) : (
                  categoryLabel(t.category)
                )}
              </Fact>
              <Fact label="Priority">
                {t.canWork && !done ? (
                  <SelectField
                    aria-label="Priority"
                    value={t.priority}
                    disabled={busy}
                    onChange={(e) =>
                      setAsking({ kind: "priority", priority: e.target.value as TicketPriority })
                    }
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {humanize(p)}
                      </option>
                    ))}
                  </SelectField>
                ) : (
                  humanize(t.priority)
                )}
              </Fact>
              <Fact label="First reply">
                {t.firstRepliedAt
                  ? formatShortIST(t.firstRepliedAt)
                  : t.replyDueAt && !done
                    ? formatDue(t.replyDueAt, now).text
                    : "None recorded"}
              </Fact>
              <Fact label="Solve by">
                {t.dueAt
                  ? formatShortIST(t.dueAt)
                  : t.pausedLeft !== null
                    ? `Clock stopped, ${workTime(t.pausedLeft)} left`
                    : "—"}
              </Fact>
              <Fact label="Opened">
                {formatShortIST(t.createdAt)}, {t.openedBy ?? "automatic"}
              </Fact>
              {t.reopenedCount > 0 ? <Fact label="Reopened">{t.reopenedCount} times</Fact> : null}
            </dl>
          </Panel>
          {t.booking ? (
            <Panel title="Booking" id="ticket-booking">
              <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 text-sm">
                <Fact label="Number">
                  <Link to={`/bookings/${t.booking.id}`} className="font-mono text-xs underline">
                    {t.booking.ref}
                  </Link>
                </Fact>
                <Fact label="Status">
                  <StatusBadge
                    status={t.booking.status}
                    label={bookingStateLabel(t.booking.status)}
                  />
                </Fact>
                <Fact label="Route">{t.booking.route ?? "—"}</Fact>
                <Fact label="Pickup">
                  {t.booking.pickupAt ? formatShortIST(t.booking.pickupAt) : "—"}
                </Fact>
                <Fact label="Shipper">{t.booking.shipper}</Fact>
                <Fact label="Transporter">{t.booking.transporter ?? "Not assigned"}</Fact>
              </dl>
            </Panel>
          ) : null}
          {done && t.side !== "internal" ? (
            <ScorePanel
              title="Customer's score"
              target={{ ticketId: t.id }}
              score={
                t.score !== null && t.scoreSource && t.scoredAt
                  ? {
                      score: t.score,
                      source: t.scoreSource,
                      comment: t.scoreComment,
                      at: t.scoredAt,
                    }
                  : null
              }
            />
          ) : null}
          {t.money ? <TicketMoneyPanel ticket={t} money={t.money} /> : null}
        </div>
      </div>

      {asking?.kind === "resolve" ? (
        <ResolveTicketDialog
          codes={t.codes}
          onClose={() => setAsking(null)}
          onSave={(code, note) => move.mutateAsync({ to: "resolved", note, code })}
        />
      ) : null}
      {asking?.kind === "handover" ? (
        <HandOverTicketDialog
          ticket={t}
          onClose={() => setAsking(null)}
          onSave={(to, reason) => assign.mutateAsync({ to, reason })}
        />
      ) : null}
      <ReasonDialog
        open={asking?.kind === "reopen" || asking?.kind === "takeover"}
        onOpenChange={(o) => !o && setAsking(null)}
        title={asking?.kind === "reopen" ? `Reopen ${t.ref}` : `Take over ${t.ref}`}
        description={
          asking?.kind === "reopen"
            ? "It gets a fresh deadline."
            : `${t.owner ?? "Someone else"} has it now.`
        }
        confirmLabel={asking?.kind === "reopen" ? "Reopen" : "Take over"}
        onConfirm={async (reason) => {
          if (asking?.kind === "reopen") await move.mutateAsync({ to: "open", note: reason });
          else await assign.mutateAsync({ to: staffId, reason });
        }}
      />
      <ReasonDialog
        open={asking?.kind === "escalate"}
        onOpenChange={(o) => !o && setAsking(null)}
        title={`Escalate ${t.ref}`}
        description={`It alerts ${levelLabel(Math.max(t.escalationLevel + 1, 2)) ?? "the next level"}. The ticket stays with its owner.`}
        confirmLabel="Escalate"
        onConfirm={async (reason) => {
          await escalate.mutateAsync(reason);
        }}
      />
      <ReasonDialog
        open={asking?.kind === "priority"}
        onOpenChange={(o) => !o && setAsking(null)}
        title={asking?.kind === "priority" ? `Make it ${asking.priority}` : "Change priority"}
        description="Both deadlines move with the priority."
        confirmLabel="Change priority"
        onConfirm={async (reason) => {
          if (asking?.kind === "priority")
            await update.mutateAsync({ priority: asking.priority, reason });
        }}
      />
    </>
  );
}

const workTime = (minutes: number) =>
  minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}
