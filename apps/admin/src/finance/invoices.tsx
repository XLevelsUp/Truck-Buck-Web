import { useDeferredValue, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";
import { formatDateIST, formatINR } from "@truckbuck/utils";

import { useOpenFile } from "@/comms/use-open-media";
import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import type { InvoiceQueueRow, InvoiceRow, InvoiceScope } from "@/data/finance-api";
import { queryKeys } from "@/data/query-keys";
import { INPUT_CLASS, Panel, TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { usePermission } from "@/hooks/use-permission";
import { formatDue } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

import { FinanceTable } from "./finance-table";
import { toPaise, useFinanceWrite } from "./finance-utils";
import { InvoiceDraft } from "./invoice-draft";

const SCOPES: [InvoiceScope, string][] = [
  ["all", "All"],
  ["unpaid", "Unpaid"],
  ["credit_notes", "Credit notes"],
  ["approval", "Waiting for approval"],
];

export function InvoicesTab() {
  const canCreate = usePermission("finance.create");
  const [preparing, setPreparing] = useState<InvoiceQueueRow | null>(null);
  return (
    <div className="grid gap-3">
      {preparing ? (
        <InvoiceDraft
          key={preparing.bookingId}
          row={preparing}
          onClose={() => setPreparing(null)}
        />
      ) : null}
      <InvoiceQueue {...(canCreate ? { onPrepare: setPreparing } : {})} />
      <InvoiceList />
    </div>
  );
}

function InvoiceQueue({ onPrepare }: { onPrepare?: (row: InvoiceQueueRow) => void }) {
  const api = useConsoleApi();
  const account = useActiveMembership().clientAccountId;
  const queue = useQuery({
    queryKey: queryKeys.invoiceQueue(account),
    queryFn: () => api.invoiceQueue(account),
  });
  return (
    <Panel title={`To invoice${queue.data ? ` (${queue.data.length})` : ""}`} id="invoice-queue">
      {queue.isError ? <p className="text-sm text-danger">{queue.error.message}</p> : null}
      {queue.data ? (
        <FinanceTable
          label="Bookings to invoice"
          rows={queue.data}
          rowKey={(r) => r.bookingId}
          empty="Nothing to invoice. Bookings arrive here when their POD is verified."
          columns={[
            {
              header: "Booking",
              cell: (r) => (
                <Link className="font-mono text-xs underline" to={`/bookings/${r.bookingId}`}>
                  {r.ref}
                </Link>
              ),
            },
            { header: "Shipper", cell: (r) => r.shipper },
            {
              header: "Route",
              cell: (r) =>
                r.status === "cancelled"
                  ? "Cancellation charge"
                  : `${r.fromCity ?? "?"} to ${r.toCity ?? "?"}`,
            },
            {
              header: "Target",
              cell: (r) => {
                const due = formatDue(r.dueAt);
                return <span className={due.overdue ? "text-danger" : ""}>{due.text}</span>;
              },
            },
            { header: "Amount", money: true, cell: (r) => formatINR(r.amountPaise) },
            {
              header: "Action",
              cell: (r) =>
                onPrepare ? (
                  <Button
                    size="sm"
                    className="min-h-8"
                    aria-label={`Prepare invoice for ${r.ref}`}
                    onClick={() => onPrepare(r)}
                  >
                    Prepare
                  </Button>
                ) : (
                  "—"
                ),
            },
          ]}
        />
      ) : null}
    </Panel>
  );
}

function InvoiceList() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const account = membership.clientAccountId;
  const canCreate = usePermission("finance.create");
  const canApprove = usePermission("finance.approve");
  const [scope, setScope] = useState<InvoiceScope>("all");
  const [text, setText] = useState("");
  const search = useDeferredValue(text.trim());
  const [crediting, setCrediting] = useState<InvoiceRow | null>(null);
  const [deciding, setDeciding] = useState<{ row: InvoiceRow; approve: boolean } | null>(null);
  const list = useQuery({
    queryKey: queryKeys.invoices(account, scope, search),
    queryFn: () => api.invoices(account, scope, search),
  });
  const open = useOpenFile((id) => api.invoicePdf(id, false));
  const send = useFinanceWrite(
    (id: string) => api.invoicePdf(id, true),
    (r) => `${r.number} queued for WhatsApp`,
  );
  const decide = useFinanceWrite(
    (a: { id: string; approve: boolean; reason: string }) =>
      api.decideCreditNote(a.id, a.approve, a.reason),
    (number) => (number ? `Credit note ${number} issued` : "Credit note rejected"),
  );

  return (
    <Panel
      title="Invoices and credit notes"
      id="invoice-list"
      actions={
        <>
          <input
            aria-label="Search invoices"
            placeholder="Number, shipper or booking"
            className={cn(INPUT_CLASS, "w-56")}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <SelectField
            aria-label="Show"
            value={scope}
            onChange={(e) => setScope(e.target.value as InvoiceScope)}
          >
            {SCOPES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectField>
        </>
      }
    >
      {list.isError || send.isError ? (
        <p role="alert" className="text-sm text-danger">
          {(list.error ?? send.error)?.message}
        </p>
      ) : null}
      {list.data ? (
        <FinanceTable
          label="Invoices and credit notes"
          rows={list.data}
          rowKey={(r) => r.id}
          empty="Nothing here."
          columns={[
            {
              header: "Number",
              cell: (r) => (
                <span className="font-mono text-xs">
                  {r.number ?? "Not issued"}
                  {r.originalNumber ? (
                    <span className="block text-muted-foreground">for {r.originalNumber}</span>
                  ) : null}
                </span>
              ),
            },
            { header: "Date", cell: (r) => (r.invoiceDate ? formatDateIST(r.invoiceDate) : "—") },
            {
              header: "Shipper",
              cell: (r) => (
                <>
                  {r.shipper}
                  {r.reason ? (
                    <span className="block text-xs text-muted-foreground">
                      {r.reason} ({r.requestedByName ?? "unknown"})
                    </span>
                  ) : null}
                </>
              ),
            },
            {
              header: "Booking",
              cell: (r) =>
                r.bookingId ? (
                  <Link className="font-mono text-xs underline" to={`/bookings/${r.bookingId}`}>
                    {r.bookingRef}
                  </Link>
                ) : (
                  "—"
                ),
            },
            { header: "Tax", money: true, cell: (r) => formatINR(r.taxPaise) },
            {
              header: "Total",
              money: true,
              cell: (r) => formatINR(r.kind === "credit_note" ? -r.totalPaise : r.totalPaise),
            },
            {
              header: "Unpaid",
              money: true,
              cell: (r) => (r.kind === "invoice" ? formatINR(r.outstandingPaise) : "—"),
            },
            {
              header: "Status",
              cell: (r) => (
                <StatusBadge
                  status={r.status}
                  label={r.status === "draft" ? "Waiting for approval" : undefined}
                />
              ),
            },
            {
              header: "Actions",
              cell: (r) => {
                const name = r.number ?? r.ref;
                return (
                  <div className="flex gap-1">
                    {r.number ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="min-h-8"
                        aria-label={`Open PDF of ${name}`}
                        loading={open.isPending && open.variables === r.id}
                        onClick={() => open.mutate(r.id)}
                      >
                        PDF
                      </Button>
                    ) : null}
                    {canCreate && r.kind === "invoice" && r.status === "issued" ? (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="min-h-8"
                          aria-label={`Send ${name}`}
                          loading={send.isPending && send.variables === r.id}
                          onClick={() => send.mutate(r.id)}
                        >
                          Send
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="min-h-8"
                          aria-label={`Credit ${name}`}
                          onClick={() => setCrediting(r)}
                        >
                          Credit
                        </Button>
                      </>
                    ) : null}
                    {canApprove && r.status === "draft" && r.requestedBy !== membership.staffId ? (
                      <>
                        <Button
                          size="sm"
                          className="min-h-8"
                          aria-label={`Approve credit for ${r.originalNumber ?? name}`}
                          onClick={() => setDeciding({ row: r, approve: true })}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="min-h-8"
                          aria-label={`Reject credit for ${r.originalNumber ?? name}`}
                          onClick={() => setDeciding({ row: r, approve: false })}
                        >
                          Reject
                        </Button>
                      </>
                    ) : null}
                  </div>
                );
              },
            },
          ]}
        />
      ) : null}
      {crediting ? <CreditDialog invoice={crediting} onClose={() => setCrediting(null)} /> : null}
      <ReasonDialog
        open={deciding !== null}
        onOpenChange={(next) => !next && setDeciding(null)}
        title={deciding?.approve ? "Approve the credit note" : "Reject the credit note"}
        description={
          deciding
            ? `${formatINR(deciding.row.totalPaise)} off ${deciding.row.originalNumber ?? "the invoice"} for ${deciding.row.shipper}.`
            : ""
        }
        confirmLabel={deciding?.approve ? "Approve and issue" : "Reject"}
        onConfirm={async (reason) => {
          if (!deciding) return;
          await decide.mutateAsync({ id: deciding.row.id, approve: deciding.approve, reason });
        }}
      />
    </Panel>
  );
}

function CreditDialog({ invoice, onClose }: { invoice: InvoiceRow; onClose: () => void }) {
  const api = useConsoleApi();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const request = useFinanceWrite(
    (paise: number | null) => api.requestCreditNote(invoice.id, paise, reason.trim()),
    () => "Requested. Someone else must approve it.",
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Credit ${invoice.number ?? invoice.ref}`}
      description="Takes money off an issued invoice. Tax is worked out for you. A second person approves it."
      submitLabel="Request credit note"
      pending={request.isPending}
      error={error ?? request.error?.message ?? null}
      onSubmit={() => {
        const paise = amount.trim() ? toPaise(amount) : null;
        if (amount.trim() && !paise)
          return setError("Enter an amount in rupees, or leave it empty");
        if (reason.trim().length < 5) return setError("Give a reason (5 letters or more)");
        setError(null);
        request.mutate(paise, { onSuccess: onClose });
      }}
    >
      <TextField
        id="credit-amount"
        label="Amount before tax (₹)"
        hint="Leave empty to credit everything that is left."
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
      />
      <TextField
        id="credit-reason"
        label="Reason (printed on the credit note)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormDialog>
  );
}
