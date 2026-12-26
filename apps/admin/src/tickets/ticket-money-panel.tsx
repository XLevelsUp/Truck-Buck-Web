import { type FormEvent, useState } from "react";

import { Button } from "@truckbuck/ui/button";
import { formatINR } from "@truckbuck/utils";

import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import type { AdjustmentKind, Ticket, TicketAdjustment, TicketMoney } from "@/data/tickets-api";
import { errorMessage } from "@/directory/directory-utils";
import { Panel, TextField } from "@/directory/form-bits";
import { toPaise } from "@/finance/finance-utils";
import { humanize } from "@/lib/format";

import { moneyLabel, useTicketWrite } from "./ticket-utils";

type Step = "approve" | "reject" | "withdraw";
const STEPS: Record<Step, { title: string; label: string; done: string }> = {
  approve: { title: "Approve", label: "Approve", done: "Approved. Finance will apply it" },
  reject: { title: "Reject", label: "Reject", done: "Rejected" },
  withdraw: { title: "Withdraw", label: "Withdraw", done: "Withdrawn" },
};

/** What the trip cost, and the money agreed on this ticket. One person proposes, another approves, finance applies. */
export function TicketMoneyPanel({ ticket: t, money }: { ticket: Ticket; money: TicketMoney }) {
  const api = useConsoleApi();
  const [asking, setAsking] = useState<{ step: Step; row: TicketAdjustment } | null>(null);
  const [proposing, setProposing] = useState(false);
  const decide = useTicketWrite(
    async (a: { step: Step; id: string; reason: string }) => {
      if (a.step === "withdraw") await api.withdrawAdjustment(a.id, a.reason);
      else await api.decideAdjustment(a.id, a.step === "approve", a.reason);
      return a.step;
    },
    (step) => STEPS[step].done,
  );
  const open = t.status !== "resolved" && t.status !== "closed";
  return (
    <Panel
      title="Money"
      id="ticket-money"
      actions={
        t.canWork && open && !proposing ? (
          <Button
            size="sm"
            variant="secondary"
            className="min-h-8"
            onClick={() => setProposing(true)}
          >
            Propose amount
          </Button>
        ) : null
      }
    >
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-sm">
        <dt className="text-muted-foreground">Shipper&apos;s fare</dt>
        <dd className="text-right tabular-nums">{formatINR(money.farePaise)}</dd>
        <dt className="text-muted-foreground">
          {money.invoice ? `Invoice ${money.invoice.number}, still owed` : "Invoice"}
        </dt>
        <dd className="text-right tabular-nums">
          {money.invoice ? formatINR(money.invoice.outstandingPaise ?? 0) : "Not issued"}
        </dd>
        {money.costPaise === null ? null : (
          <>
            <dt className="text-muted-foreground">Transporter&apos;s rate</dt>
            <dd className="text-right tabular-nums">{formatINR(money.costPaise)}</dd>
          </>
        )}
        {money.payables.map((p, i) => (
          <div key={`${p.kind}-${i}`} className="contents">
            <dt className="text-muted-foreground">
              {humanize(p.kind)} to transporter ({humanize(p.status).toLowerCase()})
            </dt>
            <dd className="text-right tabular-nums">
              {formatINR(p.amountPaise - p.deductionsPaise)}
            </dd>
          </div>
        ))}
      </dl>
      {t.adjustments.length > 0 ? (
        <ul aria-label="Agreed money" className="mt-2 grid gap-2 border-t pt-2 text-sm">
          {t.adjustments.map((a) => (
            <li key={a.id} className="grid gap-1">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium tabular-nums">{formatINR(a.amountPaise)}</span>
                {moneyLabel(a.kind)}
                <StatusBadge status={a.status} />
              </p>
              <p className="break-words">{a.reason}</p>
              <p className="text-xs text-muted-foreground">
                By {a.proposedBy}
                {a.decidedBy ? `, decided by ${a.decidedBy}` : ""}
                {a.decisionNote ? `: ${a.decisionNote}` : ""}
                {a.status === "approved"
                  ? a.withFinance
                    ? ". Credit note waiting for finance's approval"
                    : ". Finance applies it next"
                  : ""}
              </p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["approve", a.canApprove],
                    ["reject", a.canReject],
                    ["withdraw", a.canWithdraw],
                  ] as const
                ).map(([step, allowed]) =>
                  allowed ? (
                    <Button
                      key={step}
                      size="sm"
                      variant={step === "approve" ? "primary" : "secondary"}
                      className="min-h-8"
                      onClick={() => setAsking({ step, row: a })}
                    >
                      {STEPS[step].label}
                    </Button>
                  ) : null,
                )}
                {a.canReject && !a.canApprove ? (
                  <p className="text-xs text-warning">Above your limit. The next level approves.</p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {proposing ? (
        <ProposeForm ticketId={t.id} money={money} onClose={() => setProposing(false)} />
      ) : null}
      <ReasonDialog
        open={asking !== null}
        onOpenChange={(o) => !o && setAsking(null)}
        title={
          asking
            ? `${STEPS[asking.step].title} ${formatINR(asking.row.amountPaise)}`
            : "Decide the amount"
        }
        description={
          asking ? `${moneyLabel(asking.row.kind)}: ${asking.row.reason}` : "Give a reason."
        }
        confirmLabel={asking ? STEPS[asking.step].label : "Save"}
        onConfirm={async (reason) => {
          if (asking) await decide.mutateAsync({ step: asking.step, id: asking.row.id, reason });
        }}
      />
    </Panel>
  );
}

function ProposeForm({
  ticketId,
  money,
  onClose,
}: {
  ticketId: string;
  money: TicketMoney;
  onClose: () => void;
}) {
  const api = useConsoleApi();
  const [kind, setKind] = useState<AdjustmentKind>("credit_shipper");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const propose = useTicketWrite(
    (a: { kind: AdjustmentKind; paise: number; reason: string }) =>
      api.proposeAdjustment(ticketId, a.kind, a.paise, a.reason),
    () => "Sent for approval",
  );
  const room = kind === "credit_shipper" ? money.creditRoomPaise : money.deductRoomPaise;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const paise = toPaise(amount);
    if (!paise) return setError("Enter an amount in rupees, like 1250 or 1250.50");
    if (paise > room) return setError(`At most ${formatINR(room)} is left for this`);
    if (reason.trim().length < 5) return setError("Say why this amount is right");
    setError(null);
    propose.mutate(
      { kind, paise, reason: reason.trim() },
      { onSuccess: onClose, onError: (e) => setError(errorMessage(e)) },
    );
  };
  return (
    <form
      aria-label="Propose amount"
      className="mt-2 grid gap-2 border-t pt-2"
      noValidate
      onSubmit={submit}
    >
      <label className="grid gap-1 text-sm font-medium">
        What to do
        <SelectField value={kind} onChange={(e) => setKind(e.target.value as AdjustmentKind)}>
          <option value="credit_shipper">{moneyLabel("credit_shipper")}</option>
          {money.deductRoomPaise > 0 ? (
            <option value="deduct_transporter">{moneyLabel("deduct_transporter")}</option>
          ) : null}
        </SelectField>
      </label>
      <TextField
        id="adjustment-amount"
        label="Amount before GST (₹)"
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
      />
      <TextField
        id="adjustment-reason"
        label="Why this amount"
        maxLength={300}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" className="min-h-8" loading={propose.isPending}>
          Send for approval
        </Button>
        <Button type="button" size="sm" variant="secondary" className="min-h-8" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
