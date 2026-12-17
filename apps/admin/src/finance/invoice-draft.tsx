import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { formatDateIST, formatINR } from "@truckbuck/utils";

import { SelectField } from "@/components/select-field";
import { useConsoleApi } from "@/data/console-api-context";
import type { InvoiceExtra, InvoiceExtraKind, InvoiceQueueRow } from "@/data/finance-api";
import { queryKeys } from "@/data/query-keys";
import { Panel, TextField } from "@/directory/form-bits";
import { detentionText, humanize } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

import { toPaise, useFinanceWrite } from "./finance-utils";

const KINDS: InvoiceExtraKind[] = [
  "detention",
  "loading",
  "unloading",
  "toll",
  "other",
  "deduction",
];

/** The invoice as it will be issued. The database works out every figure; nothing is saved until Issue. */
export function InvoiceDraft({ row, onClose }: { row: InvoiceQueueRow; onClose: () => void }) {
  const api = useConsoleApi();
  const account = useActiveMembership().clientAccountId;
  const [extras, setExtras] = useState<InvoiceExtra[]>([]);
  const [place, setPlace] = useState("");
  const [kind, setKind] = useState<InvoiceExtraKind>("detention");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const preview = useQuery({
    queryKey: queryKeys.invoicePreview(account, row.bookingId, extras, place),
    queryFn: () => api.invoicePreview(row.bookingId, extras, place || null),
    placeholderData: keepPreviousData,
  });
  const states = useQuery({
    queryKey: queryKeys.gstStates(account),
    queryFn: () => api.gstStates(),
    staleTime: Infinity,
    enabled: !row.hasGstin,
  });
  const issue = useFinanceWrite(
    () => api.issueInvoice(row.bookingId, extras, place || null),
    (r) => `Invoice ${r.number} issued`,
  );
  const d = preview.data;
  const add = () => {
    const paise = toPaise(amount);
    if (!paise) return setFormError("Enter an amount in rupees, like 1250 or 1250.50");
    if (description.trim().length < 5)
      return setFormError("Say what it is for (5 letters or more)");
    setExtras([...extras, { kind, description: description.trim(), amountPaise: paise }]);
    setDescription("");
    setAmount("");
    setFormError(null);
  };

  return (
    <Panel
      title={`Invoice for ${row.ref}`}
      id="invoice-draft"
      actions={
        <Button size="sm" variant="secondary" className="min-h-8" onClick={onClose}>
          Close
        </Button>
      }
    >
      {preview.isError ? (
        <p role="alert" className="text-sm text-danger">
          {preview.error.message}
        </p>
      ) : null}
      {d ? (
        <div className="grid gap-4 text-sm lg:grid-cols-2">
          <div className="grid content-start gap-2">
            <p>
              <span className="font-medium">{d.buyer.name}</span>
              <span className="text-muted-foreground">
                {" "}
                · GSTIN {d.buyer.gstin ?? "none"} · due {formatDateIST(d.dueOn)}
              </span>
            </p>
            {d.warnings.length > 0 ? (
              <ul className="list-inside list-disc text-warning">
                {d.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            ) : null}
            {row.hasGstin ? null : (
              <label className="grid gap-1 font-medium">
                Place of supply
                <SelectField value={place} onChange={(e) => setPlace(e.target.value)}>
                  <option value="">Pick a state</option>
                  {(states.data ?? []).map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </SelectField>
              </label>
            )}
            {d.detentionMinutes > 0 ? (
              <p className="text-muted-foreground">
                The trip recorded {detentionText(d.detentionMinutes)} of detention.
              </p>
            ) : null}
            <form
              aria-label="Add a charge or deduction"
              className="grid grid-cols-2 gap-2 border-t pt-2"
              onSubmit={(e) => {
                e.preventDefault();
                add();
              }}
            >
              <label className="grid gap-1 font-medium">
                Add
                <SelectField
                  value={kind}
                  onChange={(e) => setKind(e.target.value as InvoiceExtraKind)}
                >
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {humanize(k)}
                    </option>
                  ))}
                </SelectField>
              </label>
              <TextField
                id="extra-amount"
                label="Amount (₹)"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <TextField
                id="extra-description"
                label="What for"
                className="col-span-2"
                placeholder="e.g. 4 hours at the drop"
                value={description}
                error={formError ?? undefined}
                onChange={(e) => setDescription(e.target.value)}
              />
              <Button size="sm" type="submit" variant="secondary" className="min-h-8 w-fit">
                Add line
              </Button>
            </form>
          </div>
          <div className="grid content-start gap-2">
            <ul aria-label="Invoice lines" className="grid gap-1">
              {d.lines.map((line, i) => (
                <li key={`${line.description}-${i}`} className="flex items-baseline gap-2">
                  <span className="flex-1">{line.description}</span>
                  <span className="tabular-nums">{formatINR(line.amountPaise)}</span>
                  {i > 0 && !line.dispute ? (
                    <button
                      type="button"
                      className="text-xs underline focus-ring"
                      aria-label={`Remove ${line.description}`}
                      onClick={() => setExtras(extras.filter((_, x) => x !== i - 1))}
                    >
                      Remove
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            <dl className="grid grid-cols-[1fr_auto] gap-y-0.5 border-t pt-2 tabular-nums">
              {(
                [
                  ["Taxable value", d.subtotalPaise, true],
                  [`CGST ${d.ratePct / 2}%`, d.cgstPaise, d.cgstPaise > 0],
                  [`SGST ${d.ratePct / 2}%`, d.sgstPaise, d.sgstPaise > 0],
                  [`IGST ${d.ratePct}%`, d.igstPaise, d.igstPaise > 0],
                  ["Round-off", d.roundOffPaise, d.roundOffPaise !== 0],
                ] as const
              ).map(([label, value, show]) =>
                show ? (
                  <div key={label} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="text-right">{formatINR(value)}</dd>
                  </div>
                ) : null,
              )}
              <dt className="font-semibold">Total</dt>
              <dd className="text-right font-semibold">{formatINR(d.totalPaise)}</dd>
            </dl>
            {d.mode === "reverse" ? (
              <p className="text-muted-foreground">
                Tax is payable by the shipper (reverse charge).
              </p>
            ) : null}
            {d.ready ? null : (
              <p className="text-danger">
                Locked: the CA&apos;s confirmation of the tax rules is not recorded yet.
              </p>
            )}
            {issue.isError ? (
              <p role="alert" className="text-danger">
                {issue.error.message}
              </p>
            ) : null}
            <Button
              size="sm"
              className="min-h-8 w-fit"
              disabled={!d.ready || !d.placeCode || preview.isFetching}
              loading={issue.isPending}
              onClick={() => issue.mutate(undefined, { onSuccess: onClose })}
            >
              Issue invoice
            </Button>
            <p className="text-xs text-muted-foreground">
              An issued invoice cannot be changed, only credited.
            </p>
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
