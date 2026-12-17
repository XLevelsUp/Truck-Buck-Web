import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { BOOKING_STATES } from "@truckbuck/types/booking-states";
import { cn } from "@truckbuck/ui/lib/utils";

import { PageHeader } from "@/components/page-header";
import { SelectField } from "@/components/select-field";
import { useConsoleApi } from "@/data/console-api-context";
import type { BoardFilters, BookingCard } from "@/data/desk-api";
import { queryKeys } from "@/data/query-keys";
import { TextField } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { formatDue, formatRupees, formatShortIST, istLocalToIso } from "@/lib/format";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";

export function BookingBoardRoute() {
  return (
    <RequirePermission anyOf={["bookings.view"]}>
      <BookingBoard />
    </RequirePermission>
  );
}

/** SLA colour: red when breached, amber inside the last 30 minutes. Text says the same. */
function slaTone(card: BookingCard, now: Date): "breached" | "soon" | "ok" | null {
  if (!card.slaDueAt) return null;
  const minutes = (Date.parse(card.slaDueAt) - now.getTime()) / 60_000;
  return minutes < 0 ? "breached" : minutes <= 30 ? "soon" : "ok";
}

/**
 * Live bookings as a Kanban board, one column per state (closed, cancelled
 * and settled are left out). The table view is the Bookings list.
 */
function BookingBoard() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const canApprove = usePermission("bookings.approve");
  const [truckType, setTruckType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [breachedOnly, setBreachedOnly] = useState(false);
  const pickupFrom = from ? istLocalToIso(`${from}T00:00`) : null;
  const pickupTo = to ? istLocalToIso(`${to}T23:59`) : null;
  const filters: BoardFilters = {
    accountId: membership.clientAccountId,
    ...(truckType ? { truckType } : {}),
    ...(pickupFrom ? { pickupFrom } : {}),
    ...(pickupTo ? { pickupTo } : {}),
    slaBreachedOnly: breachedOnly,
  };
  const board = useQuery({
    queryKey: queryKeys.bookingBoard(membership.clientAccountId, filters),
    queryFn: () => api.bookingBoard(filters),
    refetchInterval: 30_000,
  });
  const truckTypes = useQuery({ queryKey: queryKeys.truckTypes(), queryFn: api.listTruckTypes });
  const now = new Date();
  const cards = board.data ?? [];
  const columns = BOOKING_STATES.filter(
    (s) => !["closed", "cancelled", "settled"].includes(s.key),
  ).filter((s) => s.key !== "exception" || cards.some((c) => c.status === "exception"));

  return (
    <>
      <PageHeader
        title="Booking board"
        description="Live bookings by state. Red: past the state's SLA. Amber: due within 30 minutes."
        actions={
          <>
            <Link to="/bookings" className="text-sm text-link underline">
              Table view
            </Link>
            {canApprove ? (
              <Link to="/bookings/approvals" className="text-sm text-link underline">
                Fare approvals
              </Link>
            ) : null}
          </>
        }
      />
      <div className="mb-3 flex flex-wrap items-end gap-3" role="group" aria-label="Filters">
        <label className="grid gap-1 text-sm font-medium">
          Truck
          <SelectField value={truckType} onChange={(e) => setTruckType(e.target.value)}>
            <option value="">All</option>
            {(truckTypes.data ?? []).map((t) => (
              <option key={t.slug} value={t.slug}>
                {t.name}
              </option>
            ))}
          </SelectField>
        </label>
        <TextField
          id="board-from"
          type="date"
          label="Pickup from"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <TextField
          id="board-to"
          type="date"
          label="Pickup to"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <label className="flex h-8 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={breachedOnly}
            onChange={(e) => setBreachedOnly(e.target.checked)}
          />
          SLA breached only
        </label>
      </div>
      {board.isError ? (
        <p role="alert" className="text-sm text-danger">
          {board.error.message}
        </p>
      ) : board.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="flex gap-2 overflow-x-auto pb-2" aria-label="Board">
          {columns.map((column) => {
            const inColumn = cards.filter((c) => c.status === column.key);
            return (
              <section
                key={column.key}
                aria-labelledby={`col-${column.key}`}
                className="w-56 shrink-0 rounded-lg border bg-surface-muted p-2"
              >
                <h2
                  id={`col-${column.key}`}
                  className="mb-2 flex justify-between text-sm font-semibold"
                >
                  {column.label}
                  <span className="text-muted-foreground">{inColumn.length}</span>
                </h2>
                <ul className="grid gap-2">
                  {inColumn.map((card) => {
                    const tone = slaTone(card, now);
                    return (
                      <li key={card.id}>
                        <Link
                          to={`/bookings/${card.id}`}
                          className={cn(
                            "block rounded-md border bg-surface p-2 text-sm focus-ring hover:border-primary",
                            tone === "breached" && "border-l-4 border-l-danger",
                            tone === "soon" && "border-l-4 border-l-warning",
                          )}
                        >
                          <span className="block font-mono text-xs text-muted-foreground">
                            {card.ref}
                          </span>
                          <span className="block truncate font-medium">
                            {card.shipperName ?? "—"}
                          </span>
                          <span className="block truncate text-xs">
                            {card.fromCity ?? "?"} → {card.toCity ?? "?"} · {card.truckTypeSlug}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            Pickup {formatShortIST(card.pickupWindowStart)} ·{" "}
                            {formatRupees(card.farePaise)}
                          </span>
                          {card.slaDueAt ? (
                            <span
                              className={cn(
                                "block text-xs",
                                tone === "breached"
                                  ? "font-medium text-danger"
                                  : tone === "soon"
                                    ? "text-warning"
                                    : "text-muted-foreground",
                              )}
                            >
                              SLA {formatDue(card.slaDueAt, now).text}
                            </span>
                          ) : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
