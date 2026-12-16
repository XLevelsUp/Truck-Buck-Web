import { formatINR } from "@truckbuck/utils";

import type { MonthTotals } from "@/data/finance-api";

export function Totals({ totals }: { totals: MonthTotals }) {
  const rows: [string, number][] = [
    ["Income", totals.incomePaise],
    ["Cost", totals.costPaise],
    ["Margin", totals.incomePaise - totals.costPaise],
    ["GST to pay", totals.gstPaise],
    ["TDS to pay", totals.tdsPaise],
    ["Received", totals.receivedPaise],
    ["Paid out", totals.paidPaise],
  ];
  return (
    <dl className="sm:grid-cols-4 grid grid-cols-2 gap-2 text-sm xl:grid-cols-7">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-semibold tabular-nums">{formatINR(value)}</dd>
        </div>
      ))}
    </dl>
  );
}
