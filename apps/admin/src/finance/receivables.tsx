import { useDeferredValue, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";
import { formatINR, toISTDateKey } from "@truckbuck/utils";

import { ReasonDialog } from "@/components/reason-dialog";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import type { AgeingRow, WriteOffRow } from "@/data/finance-api";
import { queryKeys } from "@/data/query-keys";
import { INPUT_CLASS, Panel } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { useActiveMembership } from "@/tenant/tenant-context";

import { FinanceTable } from "./finance-table";
import { useFinanceExport, useFinanceWrite } from "./finance-utils";
import { ShipperAccountPanel } from "./shipper-account";

const AGEING: [string, (r: AgeingRow) => number][] = [
  ["Not due", (r) => r.notDuePaise],
  ["0–15 days", (r) => r.d015Paise],
  ["16–30", (r) => r.d1630Paise],
  ["31–60", (r) => r.d3160Paise],
  ["Over 60", (r) => r.over60Paise],
  ["On account", (r) => -r.onAccountPaise],
  ["Owes", (r) => r.totalPaise],
];

/** Money in: who owes what and for how long, one shipper's account, and write-offs to approve. */
export function ReceivablesTab() {
  const api = useConsoleApi();
  const account = useActiveMembership().clientAccountId;
  const [text, setText] = useState("");
  const search = useDeferredValue(text.trim().toLowerCase());
  const [shipperId, setShipperId] = useState<string | null>(null);
  const query = useQuery({
    queryKey: queryKeys.receivables(account),
    queryFn: () => api.receivables(account),
  });
  const others = useQuery({
    queryKey: queryKeys.financeShippers(account, search),
    queryFn: () => api.findShippers(account, search),
    enabled: search.length >= 2,
  });
  const exportCsv = useFinanceExport();
  const rows = (query.data?.ageing ?? []).filter((r) =>
    `${r.shipper} ${r.ref}`.toLowerCase().includes(search),
  );
  const listed = new Set(rows.map((r) => r.shipperId));
  const settled = (search.length >= 2 ? (others.data ?? []) : []).filter((s) => !listed.has(s.id));

  return (
    <div className="grid gap-3">
      {shipperId ? (
        <ShipperAccountPanel
          key={shipperId}
          shipperId={shipperId}
          onClose={() => setShipperId(null)}
        />
      ) : null}
      {query.data && query.data.writeOffs.length > 0 ? (
        <WriteOffs rows={query.data.writeOffs} />
      ) : null}
      <Panel
        title="What shippers owe"
        id="ageing"
        actions={
          <>
            <input
              aria-label="Find a shipper"
              placeholder="Find a shipper"
              className={cn(INPUT_CLASS, "w-52")}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            {exportCsv.allowed ? (
              <Button
                size="sm"
                variant="secondary"
                className="min-h-8"
                disabled={rows.length === 0}
                loading={exportCsv.isPending}
                onClick={() =>
                  exportCsv.mutate({
                    screen: "ageing",
                    file: `ageing-${toISTDateKey(new Date())}.csv`,
                    header: ["Shipper", "Ref", ...AGEING.map(([label]) => `${label} (Rs)`)],
                    rows: rows.map((r) => [
                      r.shipper,
                      r.ref,
                      ...AGEING.map(([, value]) => (value(r) / 100).toFixed(2)),
                    ]),
                  })
                }
              >
                Export CSV
              </Button>
            ) : null}
          </>
        }
      >
        {query.isError ? <p className="text-sm text-danger">{query.error.message}</p> : null}
        {query.data ? (
          <FinanceTable
            label="Ageing by shipper"
            rows={rows}
            rowKey={(r) => r.shipperId}
            empty={search ? "No shipper with that name owes anything." : "Nobody owes anything."}
            columns={[
              {
                header: "Shipper",
                cell: (r) => (
                  <button
                    type="button"
                    className="text-left underline focus-ring"
                    onClick={() => setShipperId(r.shipperId)}
                  >
                    {r.shipper}
                  </button>
                ),
              },
              ...AGEING.map(([header, value]) => ({
                header,
                money: true,
                cell: (r: AgeingRow) => (value(r) === 0 ? "—" : formatINR(value(r))),
              })),
              {
                header: "Credit",
                cell: (r) =>
                  r.status === "credit_hold" ? (
                    <StatusBadge status="credit_hold" />
                  ) : r.creditLimitPaise > 0 && r.totalPaise > r.creditLimitPaise ? (
                    <StatusBadge status="mismatch" label="Over limit" />
                  ) : (
                    "—"
                  ),
              },
            ]}
          />
        ) : null}
        {settled.length > 0 ? (
          <p className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2 text-sm">
            <span className="text-muted-foreground">Owe nothing:</span>
            {settled.map((s) => (
              <button
                key={s.id}
                type="button"
                className="underline focus-ring"
                onClick={() => setShipperId(s.id)}
              >
                {s.name}
              </button>
            ))}
          </p>
        ) : null}
      </Panel>
    </div>
  );
}

function WriteOffs({ rows }: { rows: WriteOffRow[] }) {
  const api = useConsoleApi();
  const staffId = useActiveMembership().staffId;
  const canApprove = usePermission("finance.approve");
  const [deciding, setDeciding] = useState<{ row: WriteOffRow; approve: boolean } | null>(null);
  const decide = useFinanceWrite(
    (a: { id: string; approve: boolean; reason: string }) =>
      api.decideWriteOff(a.id, a.approve, a.reason),
    () => "Saved",
  );
  return (
    <Panel title="Write-offs waiting for approval" id="write-offs">
      <FinanceTable
        label="Write-offs waiting for approval"
        rows={rows}
        rowKey={(r) => r.id}
        empty="None."
        columns={[
          {
            header: "Invoice",
            cell: (r) => <span className="font-mono text-xs">{r.number}</span>,
          },
          { header: "Shipper", cell: (r) => r.shipper },
          { header: "Amount", money: true, cell: (r) => formatINR(r.amountPaise) },
          { header: "Reason", cell: (r) => `${r.reason} (${r.requestedByName ?? "unknown"})` },
          {
            header: "Actions",
            cell: (r) =>
              canApprove && r.requestedBy !== staffId ? (
                <div className="flex gap-1">
                  <Button
                    size="sm"
                    className="min-h-8"
                    aria-label={`Approve write-off of ${r.number}`}
                    onClick={() => setDeciding({ row: r, approve: true })}
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="min-h-8"
                    aria-label={`Reject write-off of ${r.number}`}
                    onClick={() => setDeciding({ row: r, approve: false })}
                  >
                    Reject
                  </Button>
                </div>
              ) : (
                "Someone else approves"
              ),
          },
        ]}
      />
      <ReasonDialog
        open={deciding !== null}
        onOpenChange={(open) => !open && setDeciding(null)}
        title={deciding?.approve ? "Approve the write-off" : "Reject the write-off"}
        description={
          deciding
            ? `${formatINR(deciding.row.amountPaise)} of ${deciding.row.number}, ${deciding.row.shipper}.`
            : ""
        }
        confirmLabel={deciding?.approve ? "Approve" : "Reject"}
        onConfirm={async (reason) => {
          if (!deciding) return;
          await decide.mutateAsync({ id: deciding.row.id, approve: deciding.approve, reason });
        }}
      />
    </Panel>
  );
}
