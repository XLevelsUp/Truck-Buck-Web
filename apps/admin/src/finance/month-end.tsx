import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";
import { useToast } from "@truckbuck/ui/toaster";
import { formatDateIST, formatINR, toISTDateKey } from "@truckbuck/utils";

import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import type { GstRegisterRow, MarginRow, MonthEnd, TdsRegisterRow } from "@/data/finance-api";
import { queryKeys } from "@/data/query-keys";
import { INPUT_CLASS, Panel } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { downloadCsv, downloadText, toCsv } from "@/lib/csv";
import { useActiveMembership } from "@/tenant/tenant-context";

import { FinanceTable } from "./finance-table";
import { groupMargins, monthRange, useFinanceExport, useFinanceWrite } from "./finance-utils";
import { Totals } from "./totals";

const rupees = (paise: number) => (paise / 100).toFixed(2);

/** Close a month: check it, lock it with a second person, hand it to the accountant. */
export function MonthEndTab() {
  const api = useConsoleApi();
  const account = useActiveMembership().clientAccountId;
  const [month, setMonth] = useState(() => {
    const [y = 0, m = 1] = toISTDateKey(new Date()).split("-").map(Number);
    return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  });
  const range = monthRange(month);
  const query = useQuery({
    queryKey: queryKeys.monthEnd(account, range.from),
    queryFn: () => api.monthEnd(account, range.from),
  });
  return (
    <div className="grid gap-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        Month
        <input
          type="month"
          className={cn(INPUT_CLASS, "w-44")}
          value={month}
          max={toISTDateKey(new Date()).slice(0, 7)}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
        />
      </label>
      {query.isError ? <p className="text-sm text-danger">{query.error.message}</p> : null}
      {query.data ? <ClosePanel data={query.data} month={range.from} /> : null}
      <ExportsPanel from={range.from} to={range.to} />
      <MarginPanel from={range.from} to={range.to} />
    </div>
  );
}

type Step = "request" | "approve" | "reject" | "reopen";
const STEPS: Record<Step, { title: string; label: string; description: string }> = {
  request: {
    title: "Ask to lock the month",
    label: "Ask for approval",
    description: "Someone else approves it. After that nothing can be posted into this month.",
  },
  approve: {
    title: "Lock the month",
    label: "Lock",
    description: "No invoice, payment or payout can be dated in this month any more.",
  },
  reject: {
    title: "Send it back",
    label: "Send back",
    description: "The month stays open. Say what still has to be done.",
  },
  reopen: {
    title: "Reopen the month",
    label: "Reopen",
    description: "If its GST or TDS return was filed, the accountant must know what changes.",
  },
};

function ClosePanel({ data, month }: { data: MonthEnd; month: string }) {
  const api = useConsoleApi();
  const { clientAccountId, staffId, roleKey } = useActiveMembership();
  const canEdit = usePermission("finance.edit");
  const canApprove = usePermission("finance.approve");
  const [step, setStep] = useState<Step | null>(null);
  const status = data.period?.status ?? "open";
  const stopped = data.checks.some((c) => c.blocking && c.count > 0);
  const act = useFinanceWrite(
    async (a: { step: Step; reason: string }) => {
      if (a.step === "request") return api.requestMonthLock(clientAccountId, month, a.reason);
      if (!data.period) return;
      if (a.step === "reopen") return api.reopenMonth(data.period.id, a.reason);
      return api.decideMonthLock(data.period.id, a.step === "approve", a.reason);
    },
    () => "Saved",
  );
  const button = (key: Step, secondary = false) => (
    <Button
      key={key}
      size="sm"
      variant={secondary ? "secondary" : "primary"}
      className="min-h-8"
      disabled={stopped && (key === "request" || key === "approve")}
      onClick={() => setStep(key)}
    >
      {STEPS[key].title}
    </Button>
  );

  return (
    <Panel
      title="Close the month"
      id="month-close"
      actions={
        <>
          <StatusBadge status={status} />
          {status === "open" && data.over && canEdit ? button("request") : null}
          {status === "lock_requested" && canApprove ? (
            <>
              {data.period?.requestedBy !== staffId ? button("approve") : null}
              {button("reject", true)}
            </>
          ) : null}
          {status === "locked" && roleKey === "super_admin" ? button("reopen", true) : null}
        </>
      }
    >
      <p className="mb-2 text-sm text-muted-foreground">
        {status === "locked"
          ? `Locked by ${data.period?.lockedByName ?? "a colleague"}.`
          : status === "lock_requested"
            ? `${data.period?.requestedByName ?? "A colleague"} asked to lock it: ${data.period?.note ?? ""}`
            : data.over
              ? (data.period?.note ?? "Not locked yet.")
              : "This month is not over. It can be locked on the 1st."}
      </p>
      <FinanceTable
        label="Month-end checklist"
        rows={data.checks}
        rowKey={(r) => r.key}
        empty=""
        columns={[
          { header: "Check", cell: (r) => r.label },
          { header: "Count", money: true, cell: (r) => r.count },
          { header: "Amount", money: true, cell: (r) => formatINR(r.amountPaise) },
          {
            header: "Result",
            cell: (r) =>
              r.count === 0 ? (
                <StatusBadge status="verified" label="Clear" />
              ) : r.blocking ? (
                <StatusBadge status="failed" label="Fix first" />
              ) : (
                <StatusBadge status="pending" label="Check" />
              ),
          },
        ]}
      />
      <div className="mt-3">
        <Totals totals={data.totals} />
      </div>
      <ReasonDialog
        open={step !== null}
        onOpenChange={(open) => !open && setStep(null)}
        title={step ? STEPS[step].title : ""}
        description={step ? STEPS[step].description : ""}
        confirmLabel={step ? STEPS[step].label : ""}
        onConfirm={async (reason) => {
          if (step) await act.mutateAsync({ step, reason });
        }}
      />
    </Panel>
  );
}

function ExportsPanel({ from, to }: { from: string; to: string }) {
  const api = useConsoleApi();
  const { toast } = useToast();
  const account = useActiveMembership().clientAccountId;
  const allowed = usePermission("finance.export");
  const [ledgers, setLedgers] = useState<string[]>([]);
  const period = from.slice(0, 7);
  const run = useMutation({
    mutationFn: async (kind: "tally" | "gst" | "tds") => {
      if (kind === "tally") {
        const r = await api.tallyExport(account, from, to);
        if (r.count > 0)
          downloadText(`tally-${period}.xml`, r.xml, "application/xml;charset=utf-8");
        setLedgers(r.ledgers);
        return r.count;
      }
      if (kind === "gst") {
        const rows = await api.gstRegister(account, from, to);
        if (rows.length > 0) downloadCsv(`gst-sales-${period}.csv`, gstCsv(rows));
        return rows.length;
      }
      const rows = await api.tdsRegister(account, from, to);
      if (rows.length > 0) downloadCsv(`tds-${period}.csv`, tdsCsv(rows));
      return rows.length;
    },
    onSuccess: (count) =>
      toast({ title: count > 0 ? `${count} entries exported` : "Nothing to export this month" }),
    onError: (e) => toast({ title: e.message, variant: "danger" }),
  });
  if (!allowed) return null;
  const buttons = [
    ["tally", "Tally vouchers (XML)"],
    ["gst", "GST sales register"],
    ["tds", "TDS register"],
  ] as const;
  return (
    <Panel title="For the accountant" id="finance-exports">
      <div className="flex flex-wrap gap-2">
        {buttons.map(([kind, label]) => (
          <Button
            key={kind}
            size="sm"
            variant="secondary"
            className="min-h-8"
            loading={run.isPending && run.variables === kind}
            onClick={() => run.mutate(kind)}
          >
            {label}
          </Button>
        ))}
      </div>
      {ledgers.length > 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Tally needs these ledgers before the import: {ledgers.join(", ")}.
        </p>
      ) : null}
    </Panel>
  );
}

function gstCsv(rows: GstRegisterRow[]): string {
  return toCsv(
    [
      "Type",
      "Number",
      "Date",
      "Against invoice",
      "Against date",
      "Buyer",
      "GSTIN",
      "State code",
      "Place of supply",
      "Reverse charge",
      "SAC",
      "Rate %",
      "Taxable (Rs)",
      "CGST (Rs)",
      "SGST (Rs)",
      "IGST (Rs)",
      "Round off (Rs)",
      "Total (Rs)",
    ],
    rows.map((r) => [
      r.kind === "credit_note" ? "Credit note" : "Invoice",
      r.number,
      r.invoiceDate,
      r.originalNumber ?? "",
      r.originalDate ?? "",
      r.buyer,
      r.gstin ?? "",
      r.placeCode ?? "",
      r.placeOfSupply ?? "",
      r.taxMode === "reverse" ? "Y" : "N",
      r.sac ?? "",
      String(r.ratePct ?? 0),
      ...[
        r.subtotalPaise,
        r.cgstPaise,
        r.sgstPaise,
        r.igstPaise,
        r.roundOffPaise,
        r.totalPaise,
      ].map(rupees),
    ]),
  );
}

function tdsCsv(rows: TdsRegisterRow[]): string {
  return toCsv(
    [
      "Paid on",
      "Payout",
      "UTR",
      "Transporter",
      "PAN",
      "Owed (Rs)",
      "TDS on (Rs)",
      "Rate %",
      "TDS (Rs)",
      "Why",
    ],
    rows.map((r) => [
      r.paidOn,
      r.ref,
      r.utr ?? "",
      r.transporter,
      r.pan ?? "",
      rupees(r.grossPaise),
      rupees(r.tdsBasePaise),
      String(r.tdsRatePct),
      rupees(r.tdsPaise),
      r.tdsNote ?? "",
    ]),
  );
}

const GROUPS = [
  ["booking", "Booking"],
  ["shipper", "Shipper"],
  ["transporter", "Transporter"],
  ["lane", "Lane"],
] as const;
type Group = (typeof GROUPS)[number][0];

function MarginPanel({ from, to }: { from: string; to: string }) {
  const api = useConsoleApi();
  const account = useActiveMembership().clientAccountId;
  const [by, setBy] = useState<Group>("booking");
  const exportCsv = useFinanceExport();
  const query = useQuery({
    queryKey: queryKeys.margins(account, from),
    queryFn: () => api.margins(account, from, to),
  });
  const rows = query.data ?? [];
  const groups = by === "booking" ? [] : groupMargins(rows, by);
  const pct = (margin: number, income: number) =>
    income > 0 ? `${((margin / income) * 100).toFixed(1)}%` : "—";

  return (
    <Panel
      title="Margin"
      id="margin"
      actions={
        <>
          <SelectField
            aria-label="Margin by"
            value={by}
            onChange={(e) => setBy(e.target.value as Group)}
          >
            {GROUPS.map(([value, label]) => (
              <option key={value} value={value}>
                By {label.toLowerCase()}
              </option>
            ))}
          </SelectField>
          {exportCsv.allowed ? (
            <Button
              size="sm"
              variant="secondary"
              className="min-h-8"
              disabled={rows.length === 0}
              loading={exportCsv.isPending}
              onClick={() =>
                exportCsv.mutate({
                  screen: "margins",
                  file: `margin-${from.slice(0, 7)}.csv`,
                  header: [
                    "Booking",
                    "Date",
                    "Status",
                    "Shipper",
                    "Transporter",
                    "Lane",
                    "Income (Rs)",
                    "Cost (Rs)",
                    "Margin (Rs)",
                  ],
                  rows: rows.map((r) => [
                    r.ref,
                    r.postedOn,
                    r.status,
                    r.shipper,
                    r.transporter ?? "",
                    r.lane,
                    rupees(r.incomePaise),
                    rupees(r.costPaise),
                    rupees(r.marginPaise),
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
      <p className="mb-2 text-sm text-muted-foreground">
        Bookings whose POD was verified this month. A booking not invoiced yet shows only its cost.
      </p>
      {query.isError ? <p className="text-sm text-danger">{query.error.message}</p> : null}
      {query.data && by === "booking" ? (
        <FinanceTable
          label="Margin by booking"
          rows={rows}
          rowKey={(r: MarginRow) => r.bookingId}
          empty="No bookings this month."
          columns={[
            {
              header: "Booking",
              cell: (r) => (
                <Link className="font-mono text-xs underline" to={`/bookings/${r.bookingId}`}>
                  {r.ref}
                </Link>
              ),
            },
            { header: "Date", cell: (r) => formatDateIST(r.postedOn) },
            { header: "Shipper", cell: (r) => r.shipper },
            { header: "Transporter", cell: (r) => r.transporter ?? "—" },
            { header: "Lane", cell: (r) => r.lane },
            { header: "Income", money: true, cell: (r) => formatINR(r.incomePaise) },
            { header: "Cost", money: true, cell: (r) => formatINR(r.costPaise) },
            { header: "Margin", money: true, cell: (r) => formatINR(r.marginPaise) },
            { header: "%", money: true, cell: (r) => pct(r.marginPaise, r.incomePaise) },
          ]}
        />
      ) : null}
      {query.data && by !== "booking" ? (
        <FinanceTable
          label={`Margin by ${by}`}
          rows={groups}
          rowKey={(r) => r.name}
          empty="No bookings this month."
          columns={[
            { header: GROUPS.find(([value]) => value === by)?.[1] ?? "", cell: (r) => r.name },
            { header: "Bookings", money: true, cell: (r) => r.count },
            { header: "Income", money: true, cell: (r) => formatINR(r.incomePaise) },
            { header: "Cost", money: true, cell: (r) => formatINR(r.costPaise) },
            { header: "Margin", money: true, cell: (r) => formatINR(r.marginPaise) },
            { header: "%", money: true, cell: (r) => pct(r.marginPaise, r.incomePaise) },
          ]}
        />
      ) : null}
    </Panel>
  );
}
