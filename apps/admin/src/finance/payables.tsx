import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { formatDateIST, formatINR } from "@truckbuck/utils";

import { ReasonDialog } from "@/components/reason-dialog";
import { useConsoleApi } from "@/data/console-api-context";
import type { PayableRow, TransporterDue } from "@/data/finance-api";
import { queryKeys } from "@/data/query-keys";
import { Panel, TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { usePermission } from "@/hooks/use-permission";
import { humanize } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

import { FinanceTable } from "./finance-table";
import { toPaise, useFinanceWrite } from "./finance-utils";
import { Tds } from "./tds";

/** What is owed to transporters; tick loads to prepare one payout per transporter. */
export function PayablesPanel() {
  const api = useConsoleApi();
  const account = useActiveMembership().clientAccountId;
  const canCreate = usePermission("finance.create");
  const canEdit = usePermission("finance.edit");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [deducting, setDeducting] = useState<PayableRow | null>(null);
  const [declaring, setDeclaring] = useState<TransporterDue | null>(null);
  const query = useQuery({
    queryKey: queryKeys.payables(account),
    queryFn: () => api.payables(account),
  });
  const rows = query.data ?? [];
  const ids = rows.flatMap((r) => r.payables.map((p) => p.id)).filter((id) => picked.has(id));
  const preview = useQuery({
    queryKey: queryKeys.payoutPreview(account, ids),
    queryFn: () => api.payoutPreview(account, ids),
    enabled: ids.length > 0,
  });
  const prepare = useFinanceWrite(
    () => api.preparePayouts(account, ids),
    (r) => `${r.batch}: ${r.count} payouts wait for approval`,
  );
  const declare = useFinanceWrite(
    (a: { id: string; on: boolean; note: string }) => api.setTdsDeclaration(a.id, a.on, a.note),
    () => "Declaration saved",
  );
  const toggle = (which: string[], on: boolean) =>
    setPicked((old) => {
      const next = new Set(old);
      for (const id of which) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const plan = ids.length > 0 ? (preview.data ?? []) : [];
  const stopped = plan.filter((p) => p.blocked);

  return (
    <Panel title="Owed to transporters" id="payables">
      {query.isError ? <p className="text-sm text-danger">{query.error.message}</p> : null}
      {query.data ? (
        <FinanceTable
          label="Owed to transporters"
          rows={rows}
          rowKey={(r) => r.transporterId}
          empty="Nothing is owed. Advances appear at loading, balances when the POD is verified."
          columns={[
            {
              header: "Transporter",
              cell: (r) => {
                const all = r.payables.map((p) => p.id);
                return (
                  <label className="flex items-center gap-2">
                    {canCreate ? (
                      <input
                        type="checkbox"
                        aria-label={`Pay ${r.transporter}`}
                        disabled={r.blocked !== null}
                        checked={all.every((id) => picked.has(id))}
                        onChange={(e) => toggle(all, e.target.checked)}
                      />
                    ) : null}
                    {r.transporter}
                  </label>
                );
              },
            },
            {
              header: "Loads",
              cell: (r) => (
                <ul>
                  {r.payables.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-2">
                      {canCreate ? (
                        <input
                          type="checkbox"
                          aria-label={`Pay ${p.kind} of ${p.bookingRef ?? "no booking"}`}
                          disabled={r.blocked !== null}
                          checked={picked.has(p.id)}
                          onChange={(e) => toggle([p.id], e.target.checked)}
                        />
                      ) : null}
                      {p.bookingId ? (
                        <Link
                          className="font-mono text-xs underline"
                          to={`/bookings/${p.bookingId}`}
                        >
                          {p.bookingRef}
                        </Link>
                      ) : null}
                      <span className="text-muted-foreground">
                        {humanize(p.kind)}
                        {p.dueOn ? `, due ${formatDateIST(p.dueOn)}` : ""}
                      </span>
                      <span className="tabular-nums">{formatINR(p.amountPaise)}</span>
                      {p.deductionsPaise > 0 ? (
                        <span className="text-warning">
                          less {formatINR(p.deductionsPaise)}: {p.deductionReason}
                        </span>
                      ) : null}
                      {canEdit ? (
                        <button
                          type="button"
                          className="text-xs underline focus-ring"
                          aria-label={`Deduct from ${p.kind} of ${p.bookingRef ?? "no booking"}`}
                          onClick={() => setDeducting(p)}
                        >
                          Deduct
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ),
            },
            { header: "Owed", money: true, cell: (r) => formatINR(r.grossPaise) },
            {
              header: "TDS if all paid",
              money: true,
              cell: (r) => (
                <>
                  <Tds paise={r.tdsPaise} pct={r.tdsRatePct} note={r.tdsNote} />
                  {canCreate && r.hasPan ? (
                    <button
                      type="button"
                      className="text-xs underline focus-ring"
                      aria-label={`Small-fleet declaration of ${r.transporter}`}
                      onClick={() => setDeclaring(r)}
                    >
                      {r.declared ? "Remove declaration" : "Add declaration"}
                    </button>
                  ) : null}
                </>
              ),
            },
            {
              header: "Bank",
              cell: (r) =>
                r.blocked ? (
                  <Link className="text-danger underline" to={`/transporters/${r.transporterId}`}>
                    {r.blocked}
                  </Link>
                ) : (
                  r.accountMasked
                ),
            },
          ]}
        />
      ) : null}
      {ids.length > 0 ? (
        <div
          role="status"
          className="sticky bottom-0 mt-2 flex flex-wrap items-center gap-3 border-t bg-surface py-2 text-sm"
        >
          {preview.isError ? (
            <span className="text-danger">{preview.error.message}</span>
          ) : (
            <span className="tabular-nums">
              {plan.length === 1 ? "1 transporter" : `${plan.length} transporters`}:{" "}
              {formatINR(plan.reduce((s, p) => s + p.grossPaise, 0))} less TDS{" "}
              {formatINR(plan.reduce((s, p) => s + p.tdsPaise, 0))} ={" "}
              <strong>{formatINR(plan.reduce((s, p) => s + p.netPaise, 0))}</strong>
            </span>
          )}
          {stopped.map((p) => (
            <span key={p.transporterId} className="text-danger">
              {p.transporter}: {p.blocked}
            </span>
          ))}
          <Button
            size="sm"
            className="min-h-8"
            loading={prepare.isPending}
            disabled={!preview.data || stopped.length > 0}
            onClick={() => prepare.mutate(undefined, { onSuccess: () => setPicked(new Set()) })}
          >
            Prepare payouts
          </Button>
          {prepare.isError ? <span className="text-danger">{prepare.error.message}</span> : null}
        </div>
      ) : null}
      {deducting ? (
        <DeductionDialog payable={deducting} onClose={() => setDeducting(null)} />
      ) : null}
      <ReasonDialog
        open={declaring !== null}
        onOpenChange={(open) => !open && setDeclaring(null)}
        title={declaring?.declared ? "Remove the declaration" : "Small-fleet declaration"}
        description={
          declaring?.declared
            ? `TDS is deducted from ${declaring.transporter} again.`
            : `${declaring?.transporter ?? ""} signed that they own a small fleet. No TDS is deducted for the rest of this financial year. Say where the signed copy is.`
        }
        confirmLabel="Save"
        onConfirm={async (note) => {
          if (declaring)
            await declare.mutateAsync({
              id: declaring.transporterId,
              on: !declaring.declared,
              note,
            });
        }}
      />
    </Panel>
  );
}

function DeductionDialog({ payable, onClose }: { payable: PayableRow; onClose: () => void }) {
  const api = useConsoleApi();
  const [amount, setAmount] = useState(
    payable.deductionsPaise ? (payable.deductionsPaise / 100).toFixed(2) : "",
  );
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = useFinanceWrite(
    (paise: number) => api.setDeduction(payable.id, paise, reason.trim()),
    () => "Deduction saved",
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Deduct from ${payable.bookingRef ?? "payable"}`}
      description={`Damage or shortage the transporter pays for. Owed: ${formatINR(payable.amountPaise)}. Enter 0 to remove a deduction.`}
      submitLabel="Save"
      pending={save.isPending}
      error={error ?? save.error?.message ?? null}
      onSubmit={() => {
        const paise = /^0+(\.0+)?$/.test(amount.trim()) ? 0 : toPaise(amount);
        if (paise === null) return setError("Enter an amount in rupees");
        if (reason.trim().length < 5) return setError("Give a reason (5 letters or more)");
        setError(null);
        save.mutate(paise, { onSuccess: onClose });
      }}
    >
      <TextField
        id="deduction-amount"
        label="Amount (₹)"
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
      />
      <TextField
        id="deduction-reason"
        label="Reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormDialog>
  );
}
