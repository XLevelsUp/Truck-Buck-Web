import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";
import { formatDateIST, formatINR, toISTDateKey } from "@truckbuck/utils";

import { ReasonDialog } from "@/components/reason-dialog";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import type { BankCreditRow, RefundRow } from "@/data/finance-api";
import { queryKeys } from "@/data/query-keys";
import { INPUT_CLASS, Panel, TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { usePermission } from "@/hooks/use-permission";
import { useActiveMembership } from "@/tenant/tenant-context";

import { FinanceTable } from "./finance-table";
import { useFinanceWrite } from "./finance-utils";

/**
 * Money customers send or ask back through the portal: wallet refunds (one
 * person approves, another pays and records the UTR) and bank transfers
 * that could not be matched to a customer.
 */
export function CustomerMoneyTab() {
  return (
    <div className="grid gap-3">
      <RefundsPanel />
      <BankCreditsPanel />
    </div>
  );
}

type RefundDecision = { row: RefundRow; approve: boolean };

function RefundsPanel() {
  const api = useConsoleApi();
  const account = useActiveMembership().clientAccountId;
  const canCreate = usePermission("finance.create");
  const canApprove = usePermission("finance.approve");
  const [deciding, setDeciding] = useState<RefundDecision | null>(null);
  const [paying, setPaying] = useState<RefundRow | null>(null);
  const query = useQuery({
    queryKey: queryKeys.refunds(account),
    queryFn: () => api.refunds(account),
  });
  const decide = useFinanceWrite(
    async ({ row, approve, reason }: RefundDecision & { reason: string }) => {
      await api.decideRefund(row.id, approve, reason);
      return approve
        ? `${row.ref} approved`
        : `${row.ref} rejected; the money is back in the wallet`;
    },
    (message) => message,
  );

  return (
    <Panel title="Wallet refunds" id="refunds">
      <p className="mb-2 text-sm text-muted-foreground">
        Customers ask for unused wallet money back. Approve, pay it from the bank, then record the
        UTR. The person who approves cannot also record the payment.
      </p>
      {query.isError ? <p className="text-sm text-danger">{query.error.message}</p> : null}
      {query.data ? (
        <FinanceTable
          label="Wallet refunds"
          rows={query.data}
          rowKey={(r) => r.id}
          empty="No refunds waiting."
          columns={[
            {
              header: "Refund",
              cell: (r) => (
                <>
                  <span className="block font-mono text-xs">{r.ref}</span>
                  <span className="text-xs text-muted-foreground">
                    Asked {formatDateIST(r.requestedAt)}
                  </span>
                </>
              ),
            },
            { header: "Customer", cell: (r) => r.shipper },
            {
              header: "To",
              cell: (r) => (
                <>
                  {r.holderName}
                  <span className="block font-mono text-xs text-muted-foreground">
                    {r.accountNumber} · {r.ifsc}
                  </span>
                </>
              ),
            },
            { header: "Amount", money: true, cell: (r) => formatINR(r.amountPaise) },
            {
              header: "Status",
              cell: (r) => (
                <>
                  <StatusBadge status={r.status} />
                  <span className="block text-xs text-muted-foreground">{refundDetail(r)}</span>
                </>
              ),
            },
            {
              header: "Actions",
              cell: (r) => (
                <div className="flex flex-wrap gap-1">
                  {r.status === "requested" && canApprove ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="min-h-8"
                        aria-label={`Approve: ${r.ref}`}
                        onClick={() => setDeciding({ row: r, approve: true })}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="min-h-8"
                        aria-label={`Reject: ${r.ref}`}
                        onClick={() => setDeciding({ row: r, approve: false })}
                      >
                        Reject
                      </Button>
                    </>
                  ) : null}
                  {r.status === "approved" && canCreate && !r.decidedByMe ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="min-h-8"
                      aria-label={`Paid: ${r.ref}`}
                      onClick={() => setPaying(r)}
                    >
                      Paid
                    </Button>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      ) : null}
      {paying ? <RefundPaidDialog refund={paying} onClose={() => setPaying(null)} /> : null}
      <ReasonDialog
        open={deciding !== null}
        onOpenChange={(open) => !open && setDeciding(null)}
        title={deciding ? `${deciding.approve ? "Approve" : "Reject"} ${deciding.row.ref}` : ""}
        description={
          deciding
            ? `${formatINR(deciding.row.amountPaise)} to ${deciding.row.shipper}. ${
                deciding.approve
                  ? "Someone else then pays it and records the UTR."
                  : "The money goes back into the customer's wallet."
              }`
            : ""
        }
        confirmLabel={deciding?.approve ? "Approve" : "Reject"}
        onConfirm={async (reason) => {
          if (deciding) await decide.mutateAsync({ ...deciding, reason });
        }}
      />
    </Panel>
  );
}

function refundDetail(r: RefundRow): string {
  if (r.status === "paid") return `${r.utr ?? ""} on ${r.paidOn ? formatDateIST(r.paidOn) : ""}`;
  if (r.status === "rejected") return r.decisionReason ?? "";
  if (r.status === "approved")
    return `By ${r.decidedBy ?? ""}${r.decidedByMe ? " (you)" : ""} · pay by ${formatDateIST(r.dueBy)}`;
  if (r.status === "requested") return `Pay by ${formatDateIST(r.dueBy)}`;
  return "Cancelled by the customer";
}

function RefundPaidDialog({ refund, onClose }: { refund: RefundRow; onClose: () => void }) {
  const api = useConsoleApi();
  const [utr, setUtr] = useState("");
  const [paidOn, setPaidOn] = useState(() => toISTDateKey(new Date()));
  const save = useFinanceWrite(
    () => api.markRefundPaid(refund.id, utr.trim(), paidOn),
    () => `${refund.ref} paid`,
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${refund.ref} was paid`}
      description={`${formatINR(refund.amountPaise)} to ${refund.holderName}, ${refund.accountNumber} (${refund.ifsc}).`}
      submitLabel="Save UTR"
      pending={save.isPending}
      error={save.error?.message ?? null}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
    >
      <TextField
        id="refund-utr"
        label="UTR"
        autoComplete="off"
        value={utr}
        onChange={(e) => setUtr(e.target.value)}
      />
      <TextField
        id="refund-paid-on"
        label="Paid on"
        type="date"
        max={toISTDateKey(new Date())}
        value={paidOn}
        onChange={(e) => setPaidOn(e.target.value)}
      />
    </FormDialog>
  );
}

function BankCreditsPanel() {
  const api = useConsoleApi();
  const account = useActiveMembership().clientAccountId;
  const canCreate = usePermission("finance.create");
  const canApprove = usePermission("finance.approve");
  const [assigning, setAssigning] = useState<BankCreditRow | null>(null);
  const [returning, setReturning] = useState<BankCreditRow | null>(null);
  const query = useQuery({
    queryKey: queryKeys.bankCredits(account),
    queryFn: () => api.bankCredits(account),
  });

  return (
    <Panel title="Bank transfers in" id="bank-credits">
      <p className="mb-2 text-sm text-muted-foreground">
        Transfers to customers' account numbers are matched by themselves. One that does not match a
        customer waits here: give it to the customer who sent it, or send it back.
      </p>
      {query.isError ? <p className="text-sm text-danger">{query.error.message}</p> : null}
      {query.data ? (
        <FinanceTable
          label="Bank transfers in"
          rows={query.data}
          rowKey={(r) => r.id}
          empty="No bank transfers yet."
          columns={[
            {
              header: "Credit",
              cell: (r) => (
                <>
                  <span className="block font-mono text-xs">{r.ref}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatDateIST(r.receivedOn)} · {(r.mode ?? "").toUpperCase()}
                  </span>
                </>
              ),
            },
            {
              header: "From",
              cell: (r) => (
                <>
                  {r.payerName ?? "Not given"}
                  <span className="block font-mono text-xs text-muted-foreground">
                    UTR {r.utr} · to {r.accountNumber}
                  </span>
                </>
              ),
            },
            { header: "Amount", money: true, cell: (r) => formatINR(r.amountPaise) },
            {
              header: "Status",
              cell: (r) => (
                <>
                  <StatusBadge status={r.status} />
                  <span className="block text-xs text-muted-foreground">
                    {r.status === "matched"
                      ? `${r.shipper ?? ""} · ${r.receipt ?? ""}`
                      : (r.note ?? "")}
                  </span>
                </>
              ),
            },
            {
              header: "Actions",
              cell: (r) =>
                r.status === "unmatched" ? (
                  <div className="flex flex-wrap gap-1">
                    {canCreate ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="min-h-8"
                        aria-label={`Give to a customer: ${r.ref}`}
                        onClick={() => setAssigning(r)}
                      >
                        Give to customer
                      </Button>
                    ) : null}
                    {canApprove ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="min-h-8"
                        aria-label={`Send back: ${r.ref}`}
                        onClick={() => setReturning(r)}
                      >
                        Send back
                      </Button>
                    ) : null}
                  </div>
                ) : null,
            },
          ]}
        />
      ) : null}
      {assigning ? <AssignDialog credit={assigning} onClose={() => setAssigning(null)} /> : null}
      {returning ? <ReturnDialog credit={returning} onClose={() => setReturning(null)} /> : null}
    </Panel>
  );
}

function AssignDialog({ credit, onClose }: { credit: BankCreditRow; onClose: () => void }) {
  const api = useConsoleApi();
  const account = useActiveMembership().clientAccountId;
  const [search, setSearch] = useState(credit.payerName ?? "");
  const [shipper, setShipper] = useState<{ id: string; name: string } | null>(null);
  const found = useQuery({
    queryKey: queryKeys.financeShippers(account, search.trim()),
    queryFn: () => api.findShippers(account, search.trim()),
    enabled: search.trim().length >= 2,
  });
  const save = useFinanceWrite(
    () => api.assignBankCredit(credit.id, shipper?.id ?? ""),
    ({ receipt }) => `${credit.ref} recorded as ${receipt} for ${shipper?.name ?? ""}`,
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Give ${credit.ref} to a customer`}
      description={`${formatINR(credit.amountPaise)} from ${credit.payerName ?? "an unknown payer"}. It is set against their oldest invoices; the rest goes to their wallet.`}
      submitLabel={shipper ? `Give to ${shipper.name}` : "Pick a customer"}
      pending={save.isPending}
      error={save.error?.message ?? null}
      onSubmit={() => {
        if (shipper) save.mutate(undefined, { onSuccess: onClose });
      }}
    >
      <label className="grid gap-1 text-sm font-medium">
        Find the customer
        <input
          className={INPUT_CLASS}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setShipper(null);
          }}
        />
      </label>
      <ul className="grid gap-1" aria-label="Customers found">
        {(found.data ?? []).map((s) => (
          <li key={s.id}>
            <button
              type="button"
              aria-pressed={shipper?.id === s.id}
              className={cn(
                "w-full rounded-md px-2 py-1 text-left text-sm hover:bg-surface-muted",
                shipper?.id === s.id && "bg-primary-soft font-semibold",
              )}
              onClick={() => setShipper(s)}
            >
              {s.name}
            </button>
          </li>
        ))}
      </ul>
    </FormDialog>
  );
}

function ReturnDialog({ credit, onClose }: { credit: BankCreditRow; onClose: () => void }) {
  const api = useConsoleApi();
  const [utr, setUtr] = useState("");
  const [reason, setReason] = useState("");
  const save = useFinanceWrite(
    () => api.returnBankCredit(credit.id, utr.trim(), reason.trim()),
    () => `${credit.ref} sent back`,
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Send ${credit.ref} back`}
      description={`Send ${formatINR(credit.amountPaise)} back to the payer from the bank first, then record it here.`}
      submitLabel="Record return"
      pending={save.isPending}
      error={save.error?.message ?? null}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
    >
      <TextField
        id="return-utr"
        label="UTR of the money sent back"
        autoComplete="off"
        value={utr}
        onChange={(e) => setUtr(e.target.value)}
      />
      <TextField
        id="return-reason"
        label="Reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormDialog>
  );
}
