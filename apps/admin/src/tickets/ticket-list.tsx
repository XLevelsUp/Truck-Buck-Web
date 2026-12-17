import { type ReactNode, useDeferredValue, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router";

import { cn } from "@truckbuck/ui/lib/utils";

import { Kbd } from "@/components/kbd";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import type { TicketScope } from "@/data/tickets-api";
import { errorMessage } from "@/directory/directory-utils";
import { INPUT_CLASS } from "@/directory/form-bits";
import { useNow } from "@/hooks/use-now";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { humanize } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

import { TicketButton } from "./ticket-button";
import { categoryLabel, levelLabel, ticketDue } from "./ticket-utils";

const SCOPES: { key: TicketScope; label: string }[] = [
  { key: "mine", label: "Mine" },
  { key: "unassigned", label: "Unassigned" },
  { key: "late", label: "Late" },
  { key: "approval", label: "Money to approve" },
  { key: "open", label: "All open" },
  { key: "done", label: "Done" },
];

const EMPTY: Record<TicketScope, string> = {
  mine: "No tickets are yours. Look in Unassigned for the next one.",
  unassigned: "Every open ticket has an owner.",
  late: "Nothing is late.",
  approval: "No money is waiting for approval.",
  open: "No open tickets.",
  done: "No solved tickets yet.",
};

/** The ticket desk: the soonest deadline at the top. */
export function TicketList() {
  const api = useConsoleApi();
  const navigate = useNavigate();
  const now = useNow();
  const { clientAccountId: account } = useActiveMembership();
  const [params, setParams] = useSearchParams();
  const scope = SCOPES.find((s) => s.key === params.get("show"))?.key ?? "mine";
  const [find, setFind] = useState("");
  const text = useDeferredValue(find.trim());
  const [cursor, setCursor] = useState(0);
  const findRef = useRef<HTMLInputElement>(null);
  const query = useQuery({
    queryKey: queryKeys.tickets(account, scope, text),
    queryFn: () => api.listTickets(account, scope, text),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const rows = query.data?.rows ?? [];
  const counts = query.data?.counts;
  const summary = query.data?.summary;
  const at = Math.min(cursor, Math.max(0, rows.length - 1));

  useHotkeys({
    j: () => setCursor(Math.min(rows.length - 1, at + 1)),
    k: () => setCursor(Math.max(0, at - 1)),
    f: () => findRef.current?.focus(),
    Enter: () => {
      const focused = document.activeElement;
      if (focused instanceof HTMLButtonElement || focused instanceof HTMLAnchorElement) {
        focused.click();
        return;
      }
      const row = rows[at];
      if (row) void navigate(`/tickets/${row.id}`);
    },
  });

  return (
    <>
      <PageHeader
        title="Tickets"
        description="Complaints and questions, from opening to solution. The soonest deadline is at the top."
        actions={
          <>
            <Link to="/tickets/list" className="text-sm text-link underline">
              Full list and export
            </Link>
            <TicketButton start={{}} />
          </>
        }
      />
      {summary ? (
        <dl
          aria-label="Last 30 days"
          className="mb-2 flex flex-wrap gap-x-6 gap-y-1 rounded-lg border bg-surface px-3 py-2 text-sm"
        >
          <Figure label="Solved in 30 days">{summary.solved}</Figure>
          <Figure label="Solved on time">
            {summary.solved > 0 ? `${Math.round((100 * summary.onTime) / summary.solved)}%` : "—"}
          </Figure>
          <Figure label="Ticket score">
            {summary.ticketScore === null
              ? "—"
              : `${summary.ticketScore} of 5 (${summary.ticketScores})`}
          </Figure>
          <Figure label="Trip score">
            {summary.tripScore === null ? "—" : `${summary.tripScore} of 5`}
          </Figure>
        </dl>
      ) : null}
      <div className="mb-2 flex flex-wrap items-center gap-1">
        <div role="tablist" aria-label="Tickets" className="flex flex-wrap gap-1">
          {SCOPES.map((s) => (
            <button
              key={s.key}
              type="button"
              role="tab"
              aria-selected={scope === s.key}
              onClick={() => {
                setCursor(0);
                setParams({ show: s.key });
              }}
              className="rounded-md border px-3 py-1 text-sm focus-ring aria-selected:border-primary aria-selected:bg-primary-soft aria-selected:text-primary-soft-foreground"
            >
              {s.label}
              {counts && s.key !== "done" ? (
                <span
                  className={cn(
                    "ml-1 tabular-nums",
                    s.key === "late" && counts.late > 0 && "font-semibold text-danger",
                  )}
                >
                  {counts[s.key]}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        <input
          ref={findRef}
          aria-label="Find a ticket"
          placeholder="Number, subject, name or booking"
          className={cn(INPUT_CLASS, "ml-auto w-64")}
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
      </div>
      <div className="overflow-x-auto rounded-lg border bg-surface">
        {query.isError ? (
          <p role="alert" className="p-3 text-sm text-danger">
            {errorMessage(query.error)}
          </p>
        ) : query.isPending ? (
          <p className="p-3 text-sm text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">
            {text ? "No ticket matches." : EMPTY[scope]}
          </p>
        ) : (
          <table aria-label="Tickets" className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                {["Ticket", "Deadline", "Subject", "Who", "Booking", "Status", "Owner"].map((h) => (
                  <th key={h} scope="col" className="px-2 py-1 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((t, i) => {
                const due = ticketDue(t, now);
                return (
                  <tr
                    key={t.id}
                    aria-selected={i === at}
                    className="border-b last:border-0 aria-selected:bg-surface-muted"
                  >
                    <td className="px-2 py-1 whitespace-nowrap">
                      <Link to={`/tickets/${t.id}`} className="font-mono text-xs underline">
                        {t.ref}
                      </Link>
                    </td>
                    <td
                      className={cn(
                        "px-2 py-1 whitespace-nowrap",
                        due.overdue && "font-medium text-danger",
                      )}
                    >
                      {due.text}
                    </td>
                    <td className="px-2 py-1">
                      <p>{t.subject}</p>
                      <p className="text-xs text-muted-foreground">
                        {categoryLabel(t.category)} ·{" "}
                        <span
                          className={cn(t.priority === "urgent" && "font-semibold text-danger")}
                        >
                          {humanize(t.priority)}
                        </span>
                      </p>
                    </td>
                    <td className="px-2 py-1">
                      <p>{t.party ?? (t.side === "internal" ? "Internal" : "Not known")}</p>
                      {t.side !== "internal" ? (
                        <p className="text-xs text-muted-foreground">{humanize(t.side)}</p>
                      ) : null}
                    </td>
                    <td className="px-2 py-1 font-mono text-xs whitespace-nowrap">
                      {t.bookingRef ?? "—"}
                    </td>
                    <td className="px-2 py-1">
                      <StatusBadge status={t.status} />
                      {t.status !== "resolved" &&
                      t.status !== "closed" &&
                      levelLabel(t.escalationLevel) ? (
                        <p className="text-xs text-danger">With {levelLabel(t.escalationLevel)}</p>
                      ) : null}
                    </td>
                    <td className="px-2 py-1">{t.owner ?? "Nobody"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        <Kbd keys="j" /> <Kbd keys="k" /> move · <Kbd keys="Enter" /> open · <Kbd keys="f" /> find
      </p>
    </>
  );
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{children}</dd>
    </div>
  );
}
