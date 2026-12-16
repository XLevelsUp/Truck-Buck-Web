import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";
import { formatDateIST, formatINR, toISTDateKey } from "@truckbuck/utils";

import { ReasonDialog } from "@/components/reason-dialog";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import type { PayoutRow } from "@/data/finance-api";
import { queryKeys } from "@/data/query-keys";
import { INPUT_CLASS, Panel, TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { usePermission } from "@/hooks/use-permission";
import { downloadCsv } from "@/lib/csv";
import { formatShortIST } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

import { FinanceTable } from "./finance-table";
import { parseUtrs, useFinanceWrite } from "./finance-utils";
import { PayablesPanel } from "./payables";

type Decision = { row: PayoutRow; kind: "approve" | "reject" | "fail" };

const DECISIONS = {
  approve: {
    title: "Approve",
    description: "It can then go into the bank file.",
    label: "Approve",
    done: "Approved",
  },
  reject: {
    title: "Reject",
    description: "The loads go back to the list of what is owed.",
    label: "Reject",
    done: "Rejected",
  },
  fail: {
    title: "Payment failed:",
    description:
      "The bank refused or returned it. The loads go back to the list of what is owed, and a recorded payment is reversed.",
    label: "Mark as failed",
    done: "Marked as failed",
  },
};

/** Money out: prepare, approve by a second person, pay on the bank's site, record the UTR. */
export function PayoutsTab() {
  const api = useConsoleApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const membership = useActiveMembership();
  const account = membership.clientAccountId;
  const canEdit = usePermission("finance.edit");
  const canApprove = usePermission("finance.approve");
  const [all, setAll] = useState(false);
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const [paying, setPaying] = useState<PayoutRow | null>(null);
  const [pasting, setPasting] = useState(false);
  const query = useQuery({
    queryKey: queryKeys.payouts(account, all),
    queryFn: () => api.payouts(account, all),
  });
  const rows = query.data ?? [];
  const approved = rows.filter((r) => r.status === "approved");
  // A payout already in a file is left out, so it is not paid twice.
  const fresh = approved.filter((r) => !r.fileAt);

  const file = useMutation({
    mutationFn: (ids: string[]) => api.payoutFile(account, ids),
    onSuccess: async ({ csv, count }) => {
      downloadCsv(`bank-file-${toISTDateKey(new Date())}.csv`, csv);
      toast({ title: `Bank file with ${count} payouts. Delete it after the upload.` });
      await queryClient.invalidateQueries({ queryKey: queryKeys.financeAll(account) });
    },
    onError: (e) => toast({ title: e.message, variant: "danger" }),
  });
  const decide = useFinanceWrite(
    async ({ row, kind, reason }: Decision & { reason: string }) => {
      if (kind === "fail") await api.failPayout(row.id, reason);
      else await api.decidePayout(row.id, kind === "approve", reason);
      return `${row.ref}: ${DECISIONS[kind].done}`;
    },
    (message) => message,
  );

  return (
    <div className="grid gap-3">
      <Panel
        title="Payouts"
        id="payouts"
        actions={
          <>
            {canApprove && fresh.length > 0 ? (
              <Button
                size="sm"
                className="min-h-8"
                loading={file.isPending}
                onClick={() => file.mutate(fresh.map((r) => r.id))}
              >
                Bank file ({fresh.length})
              </Button>
            ) : null}
            {canEdit && approved.length > 0 ? (
              <Button
                size="sm"
                variant="secondary"
                className="min-h-8"
                onClick={() => setPasting(true)}
              >
                Paste UTRs
              </Button>
            ) : null}
            <Button
              size="sm"
              variant={all ? "primary" : "secondary"}
              className="min-h-8"
              aria-pressed={all}
              onClick={() => setAll(!all)}
            >
              Show finished
            </Button>
          </>
        }
      >
        {query.isError ? <p className="text-sm text-danger">{query.error.message}</p> : null}
        {query.data ? (
          <FinanceTable
            label="Payouts"
            rows={rows}
            rowKey={(r) => r.id}
            empty="No payouts waiting. Pick what to pay from the list below."
            columns={[
              {
                header: "Payout",
                cell: (r) => (
                  <>
                    <span className="block font-mono text-xs">{r.ref}</span>
                    <span className="text-xs text-muted-foreground">{r.batchRef}</span>
                  </>
                ),
              },
              {
                header: "Transporter",
                cell: (r) => (
                  <>
                    {r.transporter}
                    <span className="block text-xs text-muted-foreground">
                      {r.accountMasked} · {r.bookings}
                    </span>
                  </>
                ),
              },
              { header: "Owed", money: true, cell: (r) => formatINR(r.grossPaise) },
              {
                header: "TDS",
                money: true,
                cell: (r) => <Tds paise={r.tdsPaise} pct={r.tdsRatePct} note={r.tdsNote} />,
              },
              { header: "To pay", money: true, cell: (r) => formatINR(r.amountPaise) },
              {
                header: "Status",
                cell: (r) => (
                  <>
                    <StatusBadge status={r.status} />
                    <span className="block text-xs text-muted-foreground">{detail(r)}</span>
                  </>
                ),
              },
              {
                header: "Actions",
                cell: (r) => (
                  <div className="flex flex-wrap gap-1">
                    {actions(r).map(([label, run]) => (
                      <Button
                        key={label}
                        size="sm"
                        variant="secondary"
                        className="min-h-8"
                        aria-label={`${label}: ${r.ref}`}
                        onClick={run}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                ),
              },
            ]}
          />
        ) : null}
      </Panel>
      <PayablesPanel />
      {paying ? <UtrDialog payout={paying} onClose={() => setPaying(null)} /> : null}
      {pasting ? <PasteUtrsDialog payouts={approved} onClose={() => setPasting(false)} /> : null}
      <ReasonDialog
        open={deciding !== null}
        onOpenChange={(open) => !open && setDeciding(null)}
        title={deciding ? `${DECISIONS[deciding.kind].title} ${deciding.row.ref}` : ""}
        description={
          deciding
            ? `${formatINR(deciding.row.amountPaise)} to ${deciding.row.transporter}. ${DECISIONS[deciding.kind].description}`
            : ""
        }
        confirmLabel={deciding ? DECISIONS[deciding.kind].label : ""}
        onConfirm={async (reason) => {
          if (deciding) await decide.mutateAsync({ ...deciding, reason });
        }}
      />
    </div>
  );

  function actions(r: PayoutRow): [string, () => void][] {
    const list: [string, () => void][] = [];
    if (r.status === "requested" && canApprove) {
      if (r.preparedBy !== membership.staffId)
        list.push(["Approve", () => setDeciding({ row: r, kind: "approve" })]);
      list.push(["Reject", () => setDeciding({ row: r, kind: "reject" })]);
    }
    if (r.status === "approved" && canEdit) list.push(["Paid", () => setPaying(r)]);
    if (r.status === "approved" && r.fileAt && canApprove)
      list.push(["File again", () => file.mutate([r.id])]);
    if ((r.status === "approved" || r.status === "paid") && canEdit)
      list.push(["Failed", () => setDeciding({ row: r, kind: "fail" })]);
    return list;
  }
}

function detail(r: PayoutRow): string {
  if (r.status === "paid") return `${r.utr ?? ""} on ${r.paidOn ? formatDateIST(r.paidOn) : ""}`;
  if (r.status === "rejected" || r.status === "failed") return r.reason ?? "";
  if (r.status === "approved")
    return r.fileAt ? `In bank file ${formatShortIST(r.fileAt)}` : `By ${r.approvedByName ?? ""}`;
  return `Prepared by ${r.preparedByName ?? ""}`;
}

export function Tds({ paise, pct, note }: { paise: number; pct: number; note: string | null }) {
  return (
    <>
      {paise > 0 ? `${formatINR(paise)} (${pct}%)` : "—"}
      <span className="block text-xs whitespace-normal text-muted-foreground">{note}</span>
    </>
  );
}

function UtrDialog({ payout, onClose }: { payout: PayoutRow; onClose: () => void }) {
  const api = useConsoleApi();
  const [utr, setUtr] = useState("");
  const [paidOn, setPaidOn] = useState(() => toISTDateKey(new Date()));
  const save = useFinanceWrite(
    () => api.recordUtr(payout.id, utr.trim(), paidOn),
    () => `${payout.ref} paid`,
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${payout.ref} was paid`}
      description={`${formatINR(payout.amountPaise)} to ${payout.transporter}. The transporter gets a message with the UTR.`}
      submitLabel="Save UTR"
      pending={save.isPending}
      error={save.error?.message ?? null}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
    >
      <TextField
        id="payout-utr"
        label="UTR"
        autoComplete="off"
        value={utr}
        onChange={(e) => setUtr(e.target.value)}
      />
      <TextField
        id="payout-paid-on"
        label="Paid on"
        type="date"
        max={toISTDateKey(new Date())}
        value={paidOn}
        onChange={(e) => setPaidOn(e.target.value)}
      />
    </FormDialog>
  );
}

function PasteUtrsDialog({ payouts, onClose }: { payouts: PayoutRow[]; onClose: () => void }) {
  const api = useConsoleApi();
  const [text, setText] = useState("");
  const [paidOn, setPaidOn] = useState(() => toISTDateKey(new Date()));
  const [problems, setProblems] = useState<string[]>([]);
  const { found, bad } = parseUtrs(
    text,
    payouts.map((p) => p.ref),
  );
  const save = useFinanceWrite(
    async () => {
      const failed: string[] = [];
      for (const { ref, utr } of found) {
        const payout = payouts.find((p) => p.ref === ref);
        if (!payout) continue;
        try {
          await api.recordUtr(payout.id, utr, paidOn);
        } catch (e) {
          failed.push(`${ref}: ${e instanceof Error ? e.message : "not saved"}`);
        }
      }
      return failed;
    },
    (failed) => `${found.length - failed.length} payouts marked as paid`,
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Paste UTRs"
      description="One payout per line: its number, then the UTR. Copy the two columns from the bank's result."
      submitLabel={`Save ${found.length} UTRs`}
      pending={save.isPending}
      error={
        [...bad.map((line) => `Not read: ${line}`), ...problems].join(" · ") ||
        (save.error?.message ?? null)
      }
      onSubmit={() => {
        if (found.length === 0) return;
        save.mutate(undefined, {
          onSuccess: (failed) => (failed.length > 0 ? setProblems(failed) : onClose()),
        });
      }}
    >
      <label className="grid gap-1 text-sm font-medium">
        Payouts and UTRs
        <textarea
          rows={6}
          className={`${INPUT_CLASS} h-auto py-2 font-mono`}
          placeholder={`${payouts[0]?.ref ?? ""} HDFCR52026121600001`}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <TextField
        id="pasted-paid-on"
        label="Paid on"
        type="date"
        max={toISTDateKey(new Date())}
        value={paidOn}
        onChange={(e) => setPaidOn(e.target.value)}
      />
    </FormDialog>
  );
}
