import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { formatINR } from "@truckbuck/utils";

import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { Panel } from "@/directory/form-bits";
import { useActiveMembership } from "@/tenant/tenant-context";

import { DisputeMoneyPanel } from "./dispute-money";
import { Totals } from "./totals";

/** What needs finance today, each linking to where it is done. */
export function OverviewTab() {
  const api = useConsoleApi();
  const account = useActiveMembership().clientAccountId;
  const query = useQuery({
    queryKey: queryKeys.financeOverview(account),
    queryFn: () => api.financeOverview(account),
  });
  if (query.isError) return <p className="text-sm text-danger">{query.error.message}</p>;
  if (!query.data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const d = query.data;
  const tiles: [string, string, string, string, boolean][] = [
    [
      "To invoice",
      String(d.toInvoice),
      d.toInvoiceLate > 0 ? `${d.toInvoiceLate} past the 24-hour target` : "All within 24 hours",
      "invoices",
      d.toInvoiceLate > 0,
    ],
    [
      "Shippers owe",
      formatINR(d.owedPaise),
      `${formatINR(d.overduePaise)} past the due date`,
      "receivables",
      d.overduePaise > 0,
    ],
    ["We owe transporters", formatINR(d.payablePaise), "Not in a payout yet", "payouts", false],
    [
      "Payouts to approve",
      String(d.payoutsToApprove),
      `${d.payoutsToPay} approved, waiting for a UTR`,
      "payouts",
      d.payoutsToApprove > 0,
    ],
    [
      "Other approvals",
      String(d.creditNotesWaiting + d.writeOffsWaiting),
      `${d.creditNotesWaiting} credit notes, ${d.writeOffsWaiting} write-offs`,
      d.writeOffsWaiting > 0 ? "receivables" : "invoices",
      d.creditNotesWaiting + d.writeOffsWaiting > 0,
    ],
  ];
  return (
    <div className="grid gap-3">
      <ul className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">
        {tiles.map(([title, value, note, tab, warn]) => (
          <li key={title}>
            <Link
              to={`/finance?tab=${tab}`}
              className="block h-full rounded-md border bg-surface p-3 text-sm focus-ring hover:bg-surface-muted"
            >
              <span className="text-muted-foreground">{title}</span>
              <span className="block text-lg font-semibold tabular-nums">{value}</span>
              <span className={warn ? "text-warning" : "text-muted-foreground"}>{note}</span>
            </Link>
          </li>
        ))}
      </ul>
      <DisputeMoneyPanel />
      <Panel
        title="This month so far"
        id="finance-month"
        actions={
          <Link
            to="/finance?tab=month"
            className="flex items-center gap-2 text-sm underline focus-ring"
          >
            Last month <StatusBadge status={d.lastMonth.status} />
          </Link>
        }
      >
        <Totals totals={d.month} />
      </Panel>
    </div>
  );
}
