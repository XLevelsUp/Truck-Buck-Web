import { useState } from "react";

import { Button } from "@truckbuck/ui/button";
import { formatINR, toISTDateKey } from "@truckbuck/utils";

import { SelectField } from "@/components/select-field";
import { useConsoleApi } from "@/data/console-api-context";
import type { AllocationInput, PaymentMode, PaymentRow, ShipperAccount } from "@/data/finance-api";
import { INPUT_CLASS, TextField } from "@/directory/form-bits";
import { useActiveMembership } from "@/tenant/tenant-context";

import { toPaise, useFinanceWrite } from "./finance-utils";

const MODES: [PaymentMode, string][] = [
  ["neft", "NEFT"],
  ["rtgs", "RTGS"],
  ["imps", "IMPS"],
  ["upi", "UPI"],
  ["cheque", "Cheque"],
  ["cash", "Cash"],
];
const rupees = (paise: number) => (paise / 100).toFixed(2);

/**
 * Records a payment and what it pays for, or uses money already on account
 * when `payment` is given. What is not set against an invoice stays on account.
 */
export function PaymentForm({
  account,
  payment,
  onClose,
}: {
  account: ShipperAccount;
  payment?: PaymentRow;
  onClose: () => void;
}) {
  const api = useConsoleApi();
  const clientAccountId = useActiveMembership().clientAccountId;
  const [mode, setMode] = useState<PaymentMode>("neft");
  const [receivedOn, setReceivedOn] = useState(() => toISTDateKey(new Date()));
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [notify, setNotify] = useState(true);
  const [lines, setLines] = useState<Record<string, { amount: string; tds: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const line = (id: string) => lines[id] ?? { amount: "", tds: "" };
  const setLine = (id: string, patch: Partial<{ amount: string; tds: string }>) =>
    setLines((all) => ({ ...all, [id]: { amount: "", tds: "", ...all[id], ...patch } }));

  const total = payment ? payment.unallocatedPaise : (toPaise(amount) ?? 0);
  const used = account.openInvoices.reduce((sum, i) => sum + (toPaise(line(i.id).amount) ?? 0), 0);

  const save = useFinanceWrite(
    async (allocations: AllocationInput[]) => {
      if (payment) {
        await api.allocatePayment(payment.id, allocations);
        return payment.ref;
      }
      const { ref } = await api.recordPayment({
        accountId: clientAccountId,
        shipperId: account.shipperId,
        receivedOn,
        mode,
        reference: reference.trim() || null,
        amountPaise: total,
        notify,
        allocations,
      });
      return ref;
    },
    (ref) => `${ref} saved`,
  );

  /** Oldest first, after the TDS typed on each line. */
  const fill = () => {
    let left = total;
    const next: typeof lines = {};
    for (const i of account.openInvoices) {
      const tds = line(i.id).tds;
      const take = Math.max(Math.min(left, i.outstandingPaise - (toPaise(tds) ?? 0)), 0);
      left -= take;
      next[i.id] = { amount: take > 0 ? rupees(take) : "", tds };
    }
    setLines(next);
  };

  const submit = () => {
    const allocations: AllocationInput[] = [];
    for (const i of account.openInvoices) {
      const { amount: a, tds: t } = line(i.id);
      if (!a.trim() && !t.trim()) continue;
      const amountPaise = a.trim() ? toPaise(a) : 0;
      const tdsPaise = t.trim() ? toPaise(t) : 0;
      if (amountPaise === null || tdsPaise === null)
        return setError(`Check the amounts for ${i.number}`);
      allocations.push({ invoiceId: i.id, amountPaise, tdsPaise });
    }
    if (total <= 0) return setError("Enter the amount received");
    if (payment && allocations.length === 0) return setError("Pick at least one invoice");
    if (used > total) return setError("You are setting more against invoices than was received");
    setError(null);
    save.mutate(allocations, { onSuccess: onClose });
  };

  return (
    <form
      aria-label={payment ? `Use ${payment.ref}` : "Record payment"}
      className="grid gap-2 rounded-md border bg-surface-muted p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {payment ? null : (
        <div className="grid gap-2 md:grid-cols-4">
          <TextField
            id="payment-amount"
            label="Amount received (₹)"
            inputMode="decimal"
            // The form opens on request, to type exactly this.
            // eslint-disable-next-line jsx-a11y/no-autofocus -- opened by a button for data entry
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <TextField
            id="payment-date"
            label="Received on"
            type="date"
            max={toISTDateKey(new Date())}
            value={receivedOn}
            onChange={(e) => setReceivedOn(e.target.value)}
          />
          <label className="grid gap-1 text-sm font-medium">
            Paid by
            <SelectField value={mode} onChange={(e) => setMode(e.target.value as PaymentMode)}>
              {MODES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </SelectField>
          </label>
          <TextField
            id="payment-reference"
            label={mode === "cheque" ? "Cheque number" : "UTR or reference"}
            autoComplete="off"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </div>
      )}
      {account.openInvoices.length > 0 ? (
        <fieldset className="grid gap-1">
          <legend className="mb-1 flex items-center gap-2 font-medium">
            Pays for
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="min-h-8"
              disabled={total <= 0}
              onClick={fill}
            >
              Oldest first
            </Button>
          </legend>
          {account.openInvoices.map((i) => (
            <div key={i.id} className="grid grid-cols-[1fr_8rem_8rem] items-center gap-2">
              <span>
                <span className="font-mono text-xs">{i.number}</span>{" "}
                <span className="text-muted-foreground tabular-nums">
                  {formatINR(i.outstandingPaise)} unpaid
                </span>
              </span>
              <input
                aria-label={`Amount for ${i.number}`}
                placeholder="Amount"
                inputMode="decimal"
                className={INPUT_CLASS}
                value={line(i.id).amount}
                onChange={(e) => setLine(i.id, { amount: e.target.value })}
              />
              <input
                aria-label={`TDS kept back on ${i.number}`}
                placeholder="TDS kept back"
                inputMode="decimal"
                className={INPUT_CLASS}
                value={line(i.id).tds}
                onChange={(e) => setLine(i.id, { tds: e.target.value })}
              />
            </div>
          ))}
        </fieldset>
      ) : null}
      <p className="text-muted-foreground tabular-nums">
        {formatINR(used)} of {formatINR(total)} used
        {total > used ? `. ${formatINR(total - used)} stays on account` : ""}
      </p>
      {payment ? null : (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          Send a receipt on WhatsApp
        </label>
      )}
      {error || save.isError ? (
        <p role="alert" className="text-danger">
          {error ?? save.error?.message}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button size="sm" type="submit" className="min-h-8" loading={save.isPending}>
          {payment ? "Set against invoices" : "Save payment"}
        </Button>
        <Button size="sm" type="button" variant="secondary" className="min-h-8" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
