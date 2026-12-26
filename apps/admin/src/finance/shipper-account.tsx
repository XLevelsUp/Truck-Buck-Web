import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { formatDateIST, formatINR, toISTDateKey } from "@truckbuck/utils";

import { ReasonDialog } from "@/components/reason-dialog";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import type { OpenInvoice, PaymentRow, ShipperAccount } from "@/data/finance-api";
import { queryKeys } from "@/data/query-keys";
import { Panel, TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { usePermission } from "@/hooks/use-permission";
import { useActiveMembership } from "@/tenant/tenant-context";

import { FinanceTable } from "./finance-table";
import { toPaise, useFinanceExport, useFinanceWrite } from "./finance-utils";
import { PaymentForm } from "./payment-form";

type Undo = { kind: "bounce" | "unallocate"; id: string; label: string };

/** One shipper: what is unpaid, what came in, and the statement to send them. */
export function ShipperAccountPanel({
  shipperId,
  onClose,
}: {
  shipperId: string;
  onClose: () => void;
}) {
  const api = useConsoleApi();
  const account = useActiveMembership().clientAccountId;
  const canCreate = usePermission("finance.create");
  const canEdit = usePermission("finance.edit");
  const [form, setForm] = useState<"new" | PaymentRow | null>(null);
  const [writingOff, setWritingOff] = useState<OpenInvoice | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const query = useQuery({
    queryKey: queryKeys.shipperAccount(account, shipperId),
    queryFn: () => api.shipperAccount(shipperId),
  });
  const exportCsv = useFinanceExport();
  const reverse = useFinanceWrite(
    (a: Undo & { reason: string }) =>
      a.kind === "bounce"
        ? api.bouncePayment(a.id, a.reason)
        : api.unallocatePayment(a.id, a.reason),
    () => "Reversed",
  );
  const d = query.data;

  return (
    <Panel
      title={d ? d.shipper : "Shipper account"}
      id="shipper-account"
      actions={
        <>
          {d && canCreate ? (
            <Button size="sm" className="min-h-8" onClick={() => setForm("new")}>
              Record payment
            </Button>
          ) : null}
          {d && exportCsv.allowed ? (
            <Button
              size="sm"
              variant="secondary"
              className="min-h-8"
              disabled={d.statement.length === 0}
              loading={exportCsv.isPending}
              onClick={() => exportCsv.mutate(statementCsv(d))}
            >
              Statement CSV
            </Button>
          ) : null}
          <Button size="sm" variant="secondary" className="min-h-8" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      {query.isError ? <p className="text-sm text-danger">{query.error.message}</p> : null}
      {d ? (
        <div className="grid gap-3 text-sm">
          <p>
            {d.outstandingPaise >= 0 ? "Owes " : "Has paid ahead by "}
            <span className="font-semibold tabular-nums">
              {formatINR(Math.abs(d.outstandingPaise))}
            </span>
            {d.creditLimitPaise > 0 ? (
              <span className="text-muted-foreground">
                {" "}
                · credit limit {formatINR(d.creditLimitPaise)}
              </span>
            ) : null}{" "}
            {d.status === "credit_hold" ? <StatusBadge status="credit_hold" /> : null}
          </p>
          {form ? (
            <PaymentForm
              key={form === "new" ? "new" : form.id}
              account={d}
              {...(form === "new" ? {} : { payment: form })}
              onClose={() => setForm(null)}
            />
          ) : null}
          <div>
            <h3 className="mb-1 font-medium">Unpaid invoices</h3>
            <FinanceTable
              label="Unpaid invoices"
              rows={d.openInvoices}
              rowKey={(r) => r.id}
              empty="None."
              columns={[
                {
                  header: "Invoice",
                  cell: (r) => <span className="font-mono text-xs">{r.number}</span>,
                },
                {
                  header: "Due",
                  cell: (r) => (
                    <span className={r.overdueDays ? "text-danger" : ""}>
                      {r.dueOn ? formatDateIST(r.dueOn) : "—"}
                      {r.overdueDays ? ` (${r.overdueDays} days late)` : ""}
                    </span>
                  ),
                },
                { header: "Amount", money: true, cell: (r) => formatINR(r.amountPaise) },
                { header: "Unpaid", money: true, cell: (r) => formatINR(r.outstandingPaise) },
                {
                  header: "Action",
                  cell: (r) =>
                    canCreate ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="min-h-8"
                        aria-label={`Write off ${r.number}`}
                        onClick={() => setWritingOff(r)}
                      >
                        Write off
                      </Button>
                    ) : (
                      "—"
                    ),
                },
              ]}
            />
          </div>
          <div>
            <h3 className="mb-1 font-medium">Payments</h3>
            <FinanceTable
              label="Payments"
              rows={d.payments}
              rowKey={(r) => r.id}
              empty="None yet."
              columns={[
                {
                  header: "Receipt",
                  cell: (r) => <span className="font-mono text-xs">{r.ref}</span>,
                },
                { header: "Date", cell: (r) => formatDateIST(r.receivedOn) },
                {
                  header: "Reference",
                  cell: (r) => (
                    <>
                      {r.mode.toUpperCase()} {r.reference ?? ""}
                      {r.status === "bounced" ? (
                        <span className="block text-danger">Bounced: {r.statusReason}</span>
                      ) : null}
                    </>
                  ),
                },
                { header: "Amount", money: true, cell: (r) => formatINR(r.amountPaise) },
                {
                  header: "Set against",
                  cell: (r) => (
                    <ul>
                      {r.allocations.map((a) => (
                        <li key={a.id}>
                          <span className="font-mono text-xs">{a.number}</span>{" "}
                          {formatINR(a.amountPaise)}
                          {a.tdsPaise ? ` + TDS ${formatINR(a.tdsPaise)}` : ""}{" "}
                          {canEdit ? (
                            <button
                              type="button"
                              className="text-xs underline focus-ring"
                              aria-label={`Take ${r.ref} off ${a.number}`}
                              onClick={() =>
                                setUndo({
                                  kind: "unallocate",
                                  id: a.id,
                                  label: `${r.ref} off ${a.number}`,
                                })
                              }
                            >
                              Take off
                            </button>
                          ) : null}
                        </li>
                      ))}
                      {r.status === "received" && r.unallocatedPaise > 0 ? (
                        <li className="text-warning">
                          {formatINR(r.unallocatedPaise)} on account{" "}
                          {canCreate && d.openInvoices.length > 0 ? (
                            <button
                              type="button"
                              className="text-xs underline focus-ring"
                              aria-label={`Use ${r.ref}`}
                              onClick={() => setForm(r)}
                            >
                              Use
                            </button>
                          ) : null}
                        </li>
                      ) : null}
                    </ul>
                  ),
                },
                {
                  header: "Action",
                  cell: (r) =>
                    canEdit && r.status === "received" ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="min-h-8"
                        aria-label={`Mark ${r.ref} as bounced`}
                        onClick={() => setUndo({ kind: "bounce", id: r.id, label: r.ref })}
                      >
                        Bounced
                      </Button>
                    ) : (
                      "—"
                    ),
                },
              ]}
            />
          </div>
        </div>
      ) : null}
      {writingOff ? (
        <WriteOffDialog invoice={writingOff} onClose={() => setWritingOff(null)} />
      ) : null}
      <ReasonDialog
        open={undo !== null}
        onOpenChange={(open) => !open && setUndo(null)}
        title={undo?.kind === "bounce" ? `${undo.label} bounced` : `Take ${undo?.label ?? ""}`}
        description={
          undo?.kind === "bounce"
            ? "The payment is reversed and its invoices are unpaid again. Use this for a payment recorded by mistake too."
            : "The invoice is unpaid again. The money stays on the shipper's account."
        }
        confirmLabel={undo?.kind === "bounce" ? "Reverse payment" : "Take off"}
        onConfirm={async (reason) => {
          if (undo) await reverse.mutateAsync({ ...undo, reason });
        }}
      />
    </Panel>
  );
}

function statementCsv(d: ShipperAccount) {
  let balance = 0;
  return {
    screen: "statement",
    file: `statement-${d.ref}-${toISTDateKey(new Date())}.csv`,
    header: ["Date", "Entry", "Charged (Rs)", "Paid or credited (Rs)", "Balance (Rs)"],
    rows: d.statement.map((s) => {
      balance += s.amountPaise;
      const rupees = (paise: number) => (paise / 100).toFixed(2);
      return [
        s.entryDate,
        s.memo,
        s.amountPaise > 0 ? rupees(s.amountPaise) : "",
        s.amountPaise < 0 ? rupees(-s.amountPaise) : "",
        rupees(balance),
      ];
    }),
  };
}

function WriteOffDialog({ invoice, onClose }: { invoice: OpenInvoice; onClose: () => void }) {
  const api = useConsoleApi();
  const [amount, setAmount] = useState((invoice.outstandingPaise / 100).toFixed(2));
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const request = useFinanceWrite(
    (paise: number) => api.requestWriteOff(invoice.id, paise, reason.trim()),
    () => "Requested. Someone else must approve it.",
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Write off ${invoice.number}`}
      description="Money you no longer expect to get. It is booked as a bad debt once a second person approves it."
      submitLabel="Request write-off"
      pending={request.isPending}
      error={error ?? request.error?.message ?? null}
      onSubmit={() => {
        const paise = toPaise(amount);
        if (!paise) return setError("Enter an amount in rupees");
        if (reason.trim().length < 5) return setError("Give a reason (5 letters or more)");
        setError(null);
        request.mutate(paise, { onSuccess: onClose });
      }}
    >
      <TextField
        id="write-off-amount"
        label="Amount (₹)"
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
      />
      <TextField
        id="write-off-reason"
        label="Reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormDialog>
  );
}
