/**
 * The company's money: what is due, the wallet (money paid ahead), invoices
 * and credit notes with their PDFs, payments, bank transfer details and
 * refunds. Owners and accounts users only; portal_account decides what they see.
 */
import { type FormEvent, type ReactNode, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { EmptyState } from "@truckbuck/ui/empty-state";
import { Field } from "@truckbuck/ui/field";
import { Input } from "@truckbuck/ui/input";
import { formatDateIST } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import { Loading } from "@/app/gates";
import { PageTitle } from "@/app/layout";
import type { Account, Invoice, Refund } from "@/lib/api";
import { amount as rupees, toPaise } from "@/lib/format";
import { useRefreshMoney } from "@/lib/money";
import { queryKeys } from "@/lib/query-keys";

import { PayButton } from "./pay";

const INVOICE_STATUS: Record<
  Invoice["status"],
  { label: string; variant: "neutral" | "success" | "warning" | "danger" | "info" }
> = {
  open: { label: "Due", variant: "warning" },
  part_paid: { label: "Part paid", variant: "warning" },
  overdue: { label: "Overdue", variant: "danger" },
  paid: { label: "Paid", variant: "success" },
  credited: { label: "Credited", variant: "neutral" },
  credit_note: { label: "Credit note", variant: "info" },
};

const REFUND_STATUS: Record<Refund["status"], string> = {
  requested: "Requested",
  approved: "Approved, being paid",
  paid: "Paid",
  rejected: "Not approved",
  cancelled: "Cancelled",
};

export function PaymentsPage() {
  const api = usePortalApi();
  const account = useQuery({ queryKey: queryKeys.account, queryFn: () => api.account() });

  if (account.isPending) return <Loading label="Loading your payments" />;
  if (account.isError) return <p role="alert">{account.error.message}</p>;
  const a = account.data;

  return (
    <>
      <PageTitle title="Payments">Invoices, payments and money you have paid ahead.</PageTitle>
      <div className="grid gap-6">
        <Summary account={a} />
        <Invoices account={a} />
        <BankTransfer account={a} />
        <AddMoney account={a} />
        <Payments account={a} />
        <Refunds account={a} />
      </div>
    </>
  );
}

function Figure({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children?: ReactNode;
}) {
  return (
    <div className="grid gap-1">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-extrabold tabular-nums">{value}</dd>
      {children ? <dd className="text-sm text-muted-foreground">{children}</dd> : null}
    </div>
  );
}

function Summary({ account: a }: { account: Account }) {
  const api = usePortalApi();
  const refresh = useRefreshMoney();
  const useWallet = useMutation({
    mutationFn: () => api.payFromWallet(),
    onSuccess: refresh,
  });
  return (
    <Card padding="lg" className="grid gap-4">
      <dl className="grid gap-4 md:grid-cols-3">
        <Figure label="Due now" value={rupees(a.outstanding_paise)}>
          {a.overdue_paise > 0 ? `${rupees(a.overdue_paise)} overdue` : "Nothing overdue"}
        </Figure>
        <Figure label="Wallet" value={rupees(a.wallet_paise)}>
          Paid ahead, ready to use or refund
        </Figure>
        <Figure label="Held for bookings" value={rupees(a.held_for_bookings_paise)}>
          Advances waiting for their invoice
        </Figure>
      </dl>
      {a.refunds_held_paise > 0 ? (
        <p className="text-sm">
          {rupees(a.refunds_held_paise)} is set aside for refunds you asked for.
        </p>
      ) : null}
      {a.wallet_paise > 0 && a.outstanding_paise > 0 ? (
        <div>
          <Button
            variant="secondary"
            disabled={useWallet.isPending}
            onClick={() => useWallet.mutate()}
          >
            Use wallet for dues
          </Button>
        </div>
      ) : null}
      {useWallet.isSuccess || useWallet.isError ? (
        <div>
          {useWallet.isSuccess ? (
            <p role="status" className="text-sm">
              {rupees(useWallet.data.applied_paise)} from your wallet was set against your oldest
              invoices.
            </p>
          ) : null}
          {useWallet.isError ? (
            <p role="alert" className="text-sm text-danger">
              {useWallet.error.message}
            </p>
          ) : null}
        </div>
      ) : null}
      {a.terms_are_sample ? (
        <p className="text-sm text-muted-foreground">
          <Badge variant="warning">Sample terms</Badge> Advance and due-date rules are samples until
          your agreement with us is confirmed.
        </p>
      ) : null}
    </Card>
  );
}

function Invoices({ account: a }: { account: Account }) {
  const api = usePortalApi();
  const [picked, setPicked] = useState<string[]>([]);
  const [fallback, setFallback] = useState<string | null>(null);
  const open = useMutation({
    mutationFn: (id: string) => api.invoiceUrl(id),
    onSuccess: (url) => {
      setFallback(url);
      window.open(url, "_blank", "noopener,noreferrer");
    },
  });
  const payable = a.invoices.filter((i) => i.kind === "invoice" && i.outstanding_paise > 0);
  const chosen = payable.filter((i) => picked.includes(i.id));
  const toggle = (id: string) =>
    setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));

  return (
    <Card padding="lg" className="grid gap-3">
      <h2 className="text-lg font-bold">Invoices and credit notes</h2>
      {a.invoices.length === 0 ? (
        <EmptyState
          title="No invoices yet"
          description="Each trip's GST invoice shows here once it is issued."
        />
      ) : (
        <ul className="grid gap-2" aria-label="Invoices">
          {a.invoices.map((i) => {
            const status = INVOICE_STATUS[i.status];
            const canPick = i.kind === "invoice" && i.outstanding_paise > 0;
            return (
              <li
                key={i.id}
                className="flex flex-wrap items-center gap-2 border-b border-border pb-2"
              >
                {canPick ? (
                  <input
                    type="checkbox"
                    className="size-5"
                    aria-label={`Pay ${i.number}`}
                    checked={picked.includes(i.id)}
                    onChange={() => toggle(i.id)}
                  />
                ) : null}
                <div className="grid">
                  <span className="font-semibold">{i.number}</span>
                  <span className="text-sm text-muted-foreground">
                    {formatDateIST(i.date)}
                    {i.booking_ref ? ` · ${i.booking_ref}` : ""}
                    {i.original_number ? ` · against ${i.original_number}` : ""}
                    {canPick && i.due_on ? ` · due ${formatDateIST(i.due_on)}` : ""}
                  </span>
                </div>
                <Badge variant={status.variant}>{status.label}</Badge>
                <span className="ml-auto text-right tabular-nums">
                  {rupees(i.total_paise)}
                  {canPick && i.outstanding_paise !== i.total_paise ? (
                    <span className="block text-sm text-muted-foreground">
                      {rupees(i.outstanding_paise)} left
                    </span>
                  ) : null}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={open.isPending}
                  onClick={() => open.mutate(i.id)}
                >
                  PDF
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {open.isError ? (
        <p role="alert" className="text-sm text-danger">
          {open.error.message}
        </p>
      ) : null}
      {fallback ? (
        <p className="text-sm text-muted-foreground">
          If nothing opened,{" "}
          <a className="text-link underline" href={fallback} target="_blank" rel="noreferrer">
            open the PDF here
          </a>
          . The link works for 10 minutes.
        </p>
      ) : null}
      {a.online.enabled ? (
        <PayButton
          hidden={payable.length === 0}
          purpose={{ purpose: "invoices", invoiceIds: chosen.map((i) => i.id) }}
          disabled={chosen.length === 0}
          label={
            chosen.length === 0
              ? "Tick invoices to pay"
              : `Pay ${rupees(chosen.reduce((sum, i) => sum + i.outstanding_paise, 0))} online`
          }
        />
      ) : null}
    </Card>
  );
}

function BankTransfer({ account: a }: { account: Account }) {
  const api = usePortalApi();
  const refresh = useRefreshMoney();
  const [shown, setShown] = useState(a.virtual_account);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const make = useMutation({ mutationFn: () => api.virtualAccount(), onSuccess: setShown });
  const transfer = useMutation({
    mutationFn: (paise: number) => api.testBankTransfer(paise),
    onSuccess: () => {
      setAmount("");
      refresh();
    },
    onError: (err) => setError(err.message),
  });
  if (!a.bank_transfer_possible && !shown) return null;

  const sendTest = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const paise = toPaise(amount);
    if (!paise || paise < 100) {
      setError("Enter an amount in rupees");
      return;
    }
    transfer.mutate(paise);
  };

  return (
    <Card padding="lg" className="grid gap-3">
      <h2 className="text-lg font-bold">Pay by bank transfer</h2>
      <p className="text-muted-foreground">
        Your company has its own account number. Anything you send there by NEFT, RTGS or IMPS is
        matched to you automatically: first against your oldest dues, the rest into your wallet.
      </p>
      {shown ? (
        <dl className="grid gap-3 md:grid-cols-3">
          <div>
            <dt className="text-sm text-muted-foreground">Account number</dt>
            <dd className="font-mono font-bold">{shown.account_number}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">IFSC</dt>
            <dd className="font-mono font-bold">{shown.ifsc}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Name</dt>
            <dd className="font-bold">{shown.beneficiary}</dd>
          </div>
        </dl>
      ) : (
        <div>
          <Button variant="secondary" disabled={make.isPending} onClick={() => make.mutate()}>
            Show my account number
          </Button>
        </div>
      )}
      {make.isSuccess && !shown ? (
        <p role="status" className="text-sm">
          Bank transfer is being set up. Your account number will show here soon.
        </p>
      ) : null}
      {shown?.is_sample ? (
        <>
          <p className="text-sm">
            <Badge variant="warning">Sample account</Badge> This number is for testing. Do not send
            real money to it.
          </p>
          {a.online.test_mode ? (
            <form noValidate className="flex flex-wrap items-end gap-2" onSubmit={sendTest}>
              <Field label="Test transfer amount (₹)" error={error}>
                {(control) => (
                  <Input
                    {...control}
                    inputMode="decimal"
                    value={amount}
                    onChange={(ev) => setAmount(ev.target.value)}
                  />
                )}
              </Field>
              <Button type="submit" variant="secondary" disabled={transfer.isPending}>
                Send test transfer
              </Button>
            </form>
          ) : null}
          {transfer.isSuccess ? (
            <p role="status" className="text-sm">
              Test transfer received and matched.
            </p>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

function AddMoney({ account: a }: { account: Account }) {
  const [amount, setAmount] = useState("");
  const [ready, setReady] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!a.online.enabled) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const paise = toPaise(amount);
    if (!paise || paise < a.topup_min_paise || paise > a.topup_max_paise) {
      setError(`Enter between ${rupees(a.topup_min_paise)} and ${rupees(a.topup_max_paise)}`);
      return;
    }
    setReady(paise);
  };

  return (
    <Card padding="lg" className="grid gap-3">
      <h2 className="text-lg font-bold">Add money to your wallet</h2>
      <p className="text-muted-foreground">
        Pay ahead once and use it for trips as they are invoiced. Anything unused can be refunded to
        your bank account.
      </p>
      {ready ? (
        <PayButton
          purpose={{ purpose: "wallet", amountPaise: ready }}
          label={`Pay ${rupees(ready)} online`}
        />
      ) : (
        <form noValidate className="flex flex-wrap items-end gap-2" onSubmit={submit}>
          <Field label="Amount (₹)" error={error}>
            {(control) => (
              <Input
                {...control}
                inputMode="decimal"
                value={amount}
                onChange={(ev) => setAmount(ev.target.value)}
              />
            )}
          </Field>
          <Button type="submit" variant="secondary">
            Continue
          </Button>
        </form>
      )}
      {ready ? (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setReady(null)}>
            Change amount
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

const MODE_LABELS: Record<string, string> = {
  online: "Online",
  neft: "NEFT",
  rtgs: "RTGS",
  imps: "IMPS",
  upi: "UPI",
  cheque: "Cheque",
  cash: "Cash",
};

function Payments({ account: a }: { account: Account }) {
  return (
    <Card padding="lg" className="grid gap-3">
      <h2 className="text-lg font-bold">Payments received</h2>
      {a.payments.length === 0 ? (
        <p className="text-muted-foreground">No payments yet.</p>
      ) : (
        <ul className="grid gap-2" aria-label="Payments">
          {a.payments.map((p) => (
            <li
              key={p.ref}
              className="flex flex-wrap items-center gap-2 border-b border-border pb-2"
            >
              <div className="grid">
                <span className="font-semibold">
                  {p.ref} · {MODE_LABELS[p.mode] ?? p.mode}
                </span>
                <span className="text-sm text-muted-foreground">
                  {formatDateIST(p.received_on)}
                  {p.booking_ref ? ` · advance for ${p.booking_ref}` : ""}
                  {p.applied_to.length > 0
                    ? ` · paid ${p.applied_to.map((x) => x.number).join(", ")}`
                    : ""}
                  {p.unapplied_paise > 0 && !p.booking_ref
                    ? ` · ${rupees(p.unapplied_paise)} in wallet`
                    : ""}
                </span>
              </div>
              {p.status === "bounced" ? <Badge variant="danger">Bounced</Badge> : null}
              <span className="ml-auto tabular-nums">{rupees(p.amount_paise)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Refunds({ account: a }: { account: Account }) {
  const api = usePortalApi();
  const refresh = useRefreshMoney();
  const [asking, setAsking] = useState(false);
  const [amount, setAmount] = useState("");
  const [holder, setHolder] = useState("");
  const [number, setNumber] = useState("");
  const [ifsc, setIfsc] = useState("");
  const [error, setError] = useState<string | null>(null);
  const request = useMutation({
    mutationFn: (paise: number) =>
      api.requestRefund({ amountPaise: paise, holder, accountNumber: number, ifsc }),
    onSuccess: () => {
      setAsking(false);
      setAmount("");
      setNumber("");
      refresh();
    },
    onError: (err) => setError(err.message),
  });
  const cancel = useMutation({
    mutationFn: (ref: string) => api.cancelRefund(ref),
    onSuccess: refresh,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const paise = toPaise(amount);
    if (!paise || paise > a.wallet_paise) {
      setError(`Enter up to ${rupees(a.wallet_paise)}`);
      return;
    }
    if (!/^\d{9,18}$/.test(number.replace(/\s/g, ""))) {
      setError("Enter the bank account number (9 to 18 digits)");
      return;
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc.trim().toUpperCase())) {
      setError("Enter the 11-character IFSC");
      return;
    }
    request.mutate(paise);
  };

  return (
    <Card padding="lg" className="grid gap-3">
      <h2 className="text-lg font-bold">Refunds</h2>
      <p className="text-muted-foreground">
        Money in your wallet can go back to your company's bank account. We pay it within{" "}
        {a.refund_days} days of your request.
      </p>
      {request.isSuccess ? (
        <p role="status">
          Refund {request.data.ref} requested. We will pay it by{" "}
          {formatDateIST(request.data.due_by)}.
        </p>
      ) : null}
      {a.wallet_paise > 0 && !asking ? (
        <div>
          <Button variant="secondary" onClick={() => setAsking(true)}>
            Ask for a refund
          </Button>
        </div>
      ) : null}
      {asking ? (
        <form noValidate className="grid gap-3" onSubmit={submit} aria-label="Refund request">
          <Field label="Amount (₹)" hint={`Up to ${rupees(a.wallet_paise)}`} error={error}>
            {(control) => (
              <Input
                {...control}
                inputMode="decimal"
                value={amount}
                onChange={(ev) => setAmount(ev.target.value)}
              />
            )}
          </Field>
          <Field label="Account holder">
            {(control) => (
              <Input {...control} value={holder} onChange={(ev) => setHolder(ev.target.value)} />
            )}
          </Field>
          <Field label="Bank account number">
            {(control) => (
              <Input
                {...control}
                inputMode="numeric"
                autoComplete="off"
                value={number}
                onChange={(ev) => setNumber(ev.target.value)}
              />
            )}
          </Field>
          <Field label="IFSC">
            {(control) => (
              <Input
                {...control}
                autoComplete="off"
                value={ifsc}
                onChange={(ev) => setIfsc(ev.target.value.toUpperCase())}
                maxLength={11}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={request.isPending}>
              Request refund
            </Button>
            <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
              Back
            </Button>
          </div>
        </form>
      ) : null}
      {a.refunds.length > 0 ? (
        <ul className="grid gap-2" aria-label="Refund requests">
          {a.refunds.map((r) => (
            <li
              key={r.ref}
              className="flex flex-wrap items-center gap-2 border-b border-border pb-2"
            >
              <div className="grid">
                <span className="font-semibold">
                  {r.ref} · {REFUND_STATUS[r.status]}
                </span>
                <span className="text-sm text-muted-foreground">
                  To {r.account_masked} ({r.ifsc})
                  {r.status === "paid" && r.utr ? ` · UTR ${r.utr}` : ""}
                  {r.status === "requested" || r.status === "approved"
                    ? ` · by ${formatDateIST(r.due_by)}`
                    : ""}
                  {r.reason ? ` · ${r.reason}` : ""}
                </span>
              </div>
              <span className="ml-auto tabular-nums">{rupees(r.amount_paise)}</span>
              {r.status === "requested" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={cancel.isPending}
                  onClick={() => cancel.mutate(r.ref)}
                >
                  Cancel
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {cancel.isError ? (
        <p role="alert" className="text-sm text-danger">
          {cancel.error.message}
        </p>
      ) : null}
    </Card>
  );
}
