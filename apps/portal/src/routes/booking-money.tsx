/**
 * A booking's money on its page: the advance (when paying after loading),
 * what has been paid, the invoice and the balance. Owners and accounts users
 * only; amounts come from portal_booking_money, never from the browser.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { Badge } from "@truckbuck/ui/badge";
import { Card } from "@truckbuck/ui/card";
import { formatDateIST } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import { amount as rupees } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";

import { PayButton } from "./pay";

export function BookingMoneyCard({ bookingRef }: { bookingRef: string }) {
  const api = usePortalApi();
  const money = useQuery({
    queryKey: queryKeys.bookingMoney(bookingRef),
    queryFn: () => api.bookingMoney(bookingRef),
    refetchInterval: 60_000,
  });
  if (money.isPending) return null;
  if (money.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        Payment details could not load. {money.error.message}
      </p>
    );
  }
  const m = money.data;

  return (
    <Card padding="lg" className="grid gap-3" aria-labelledby="booking-money">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="booking-money" className="text-lg font-bold">
          Payment
        </h2>
        {m.terms_are_sample ? <Badge variant="warning">Sample terms</Badge> : null}
      </div>
      <dl className="grid gap-3 md:grid-cols-3">
        <div>
          <dt className="text-sm text-muted-foreground">Fare with GST</dt>
          <dd className="font-bold tabular-nums">{rupees(m.fare_with_gst_paise)}</dd>
        </div>
        {m.advance_pct > 0 ? (
          <div>
            <dt className="text-sm text-muted-foreground">Advance paid</dt>
            <dd className="font-bold tabular-nums">{rupees(m.advance_paid_paise)}</dd>
          </div>
        ) : null}
        {m.billed_paise > 0 ? (
          <div>
            <dt className="text-sm text-muted-foreground">Balance due</dt>
            <dd className="font-bold tabular-nums">{rupees(m.balance_due_paise)}</dd>
          </div>
        ) : null}
      </dl>

      {m.advance_payable && m.advance_due_paise > 0 ? (
        <p>
          {m.advance_pct}% of the fare is paid as an advance once your truck is confirmed. It is set
          against this trip's invoice.
        </p>
      ) : m.advance_pct > 0 && m.billed_paise === 0 && m.advance_paid_paise === 0 ? (
        <p className="text-muted-foreground">
          You can pay the advance here once your agent confirms the trip.
        </p>
      ) : null}

      <PayButton
        hidden={!m.advance_payable || m.advance_due_paise === 0}
        purpose={{ purpose: "advance", bookingRef }}
        label={`Pay advance ${rupees(m.advance_due_paise)}`}
      />

      {m.advance_held_paise > 0 ? (
        <p className="text-sm">
          {rupees(m.advance_held_paise)} is held for this trip until its invoice.
        </p>
      ) : null}

      {m.invoices.length > 0 ? (
        <ul className="grid gap-1 text-sm" aria-label="Invoices for this trip">
          {m.invoices.map((i) => (
            <li key={i.id}>
              Invoice {i.number}, {formatDateIST(i.date)}: {rupees(i.total_paise)}
              {i.outstanding_paise > 0
                ? `, ${rupees(i.outstanding_paise)} due${i.due_on ? ` by ${formatDateIST(i.due_on)}` : ""}`
                : ", paid"}
            </li>
          ))}
        </ul>
      ) : null}

      <PayButton
        hidden={m.balance_due_paise === 0}
        purpose={{ purpose: "balance", bookingRef }}
        label={`Pay balance ${rupees(m.balance_due_paise)}`}
      />
      <p className="text-sm">
        <Link className="text-link underline" to="/payments">
          All invoices and payments
        </Link>
      </p>
    </Card>
  );
}
