import { useQuery } from "@tanstack/react-query";

import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { Panel } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { formatRupees, humanize } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

/** Fare, cost and margin of one booking, and what is still to come in and go out. */
export function MoneyPanel({ bookingId }: { bookingId: string }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const canView = usePermission("finance.view");
  const query = useQuery({
    queryKey: queryKeys.bookingMoney(membership.clientAccountId, bookingId),
    queryFn: () => api.bookingMoney(bookingId),
    enabled: canView,
  });
  if (!canView) return null;
  if (query.isError) {
    return (
      <Panel title="Money" id="booking-money">
        <p className="text-sm text-danger">{query.error.message}</p>
      </Panel>
    );
  }
  if (!query.data) return null;
  const m = query.data;
  const paid = m.payables.filter((p) => p.status === "paid");
  const paidOut = paid.reduce((sum, p) => sum + p.amountPaise - p.deductionsPaise, 0);
  // Before anything is booked, show the margin the booking was agreed at.
  const booked = m.incomePaise > 0 && m.bookedCostPaise > 0;
  const margin = booked
    ? m.incomePaise - m.bookedCostPaise
    : m.costPaise === null
      ? null
      : m.farePaise - m.costPaise;
  const base = booked ? m.incomePaise : m.farePaise;

  return (
    <Panel title="Money" id="booking-money">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm tabular-nums">
        <dt className="text-muted-foreground">Fare</dt>
        <dd>{formatRupees(m.farePaise)}</dd>
        <dt className="text-muted-foreground">Transporter cost</dt>
        <dd>{m.costPaise === null ? "Not agreed yet" : formatRupees(m.costPaise)}</dd>
        <dt className="text-muted-foreground">Margin</dt>
        <dd className={margin !== null && margin < 0 ? "font-medium text-danger" : "font-medium"}>
          {margin === null
            ? "—"
            : `${formatRupees(margin)}${base > 0 ? ` (${((margin / base) * 100).toFixed(1)}%)` : ""}`}
          <span className="font-normal text-muted-foreground">
            {margin === null ? "" : booked ? " · booked" : " · expected"}
          </span>
        </dd>
        <dt className="text-muted-foreground">Invoices</dt>
        <dd>
          {m.invoices.length === 0
            ? "None yet"
            : m.invoices.map((i) => (
                <span key={i.id} className="mr-2 inline-flex items-center gap-1">
                  <span className="font-mono text-xs">{i.number ?? i.ref}</span>
                  {formatRupees(i.kind === "credit_note" ? -i.totalPaise : i.totalPaise)}{" "}
                  <StatusBadge status={i.status} />
                </span>
              ))}
        </dd>
        <dt className="text-muted-foreground">Received</dt>
        <dd>
          {m.receivablePaise === 0
            ? "—"
            : `${formatRupees(m.receivedPaise)} of ${formatRupees(m.receivablePaise)}`}
        </dd>
        <dt className="text-muted-foreground">Paid to transporter</dt>
        <dd>{formatRupees(paidOut)}</dd>
      </dl>
      {m.payables.length > 0 ? (
        <ul className="mt-2 grid gap-1 border-t pt-2 text-sm" aria-label="Transporter payables">
          {m.payables.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2">
              <span>
                {humanize(p.kind)}{" "}
                <span className="tabular-nums">
                  {formatRupees(p.amountPaise - p.deductionsPaise)}
                </span>
              </span>
              <StatusBadge status={p.status} />
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}
