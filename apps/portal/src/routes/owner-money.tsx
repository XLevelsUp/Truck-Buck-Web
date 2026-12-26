/** What we owe the owner and what we have paid: per-trip amounts, TDS, deductions and the UTR. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { Badge } from "@truckbuck/ui/badge";
import { Card } from "@truckbuck/ui/card";
import { EmptyState } from "@truckbuck/ui/empty-state";
import { formatDateIST } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import { Loading } from "@/app/gates";
import { PageTitle } from "@/app/layout";
import { amount } from "@/lib/format";
import { PAYABLE_KIND, PAYABLE_STATUS, PAYOUT_STATUS } from "@/lib/owner-format";
import { queryKeys } from "@/lib/query-keys";

export function EarningsPage() {
  const api = usePortalApi();
  const money = useQuery({ queryKey: queryKeys.ownerMoney, queryFn: () => api.ownerMoney() });
  if (money.isPending) return <Loading label="Loading your payments" />;
  if (money.isError) return <p role="alert">{money.error.message}</p>;
  const m = money.data;
  return (
    <>
      <PageTitle title="Payments">
        Advances are paid after loading and balances after the POD is checked. TDS is deducted as
        the law requires.
      </PageTitle>
      <div className="mb-6 grid gap-3 md:grid-cols-2">
        <Card padding="md">
          <p className="text-muted-foreground">Due to you</p>
          <p className="text-2xl font-bold">{amount(m.due_paise)}</p>
        </Card>
        <Card padding="md">
          <p className="text-muted-foreground">Paid in the last 30 days</p>
          <p className="text-2xl font-bold">{amount(m.paid_30_days_paise)}</p>
        </Card>
      </div>
      <section aria-labelledby="money-payouts" className="mb-6 grid gap-3">
        <h2 id="money-payouts" className="text-xl font-bold">
          Payments sent
        </h2>
        {m.payouts.length === 0 ? (
          <EmptyState
            title="No payments yet"
            description="Payments for your trips show here with the bank UTR."
          />
        ) : (
          <ul className="grid gap-3">
            {m.payouts.map((p) => (
              <li key={p.ref}>
                <Card
                  padding="md"
                  className="grid gap-1"
                  role="region"
                  aria-label={`Payment ${p.ref}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-bold">{amount(p.amount_paise)}</span>
                    <Badge variant={p.status === "paid" ? "success" : "info"}>
                      {PAYOUT_STATUS[p.status] ?? p.status}
                    </Badge>
                    {p.paid_on ? (
                      <span className="text-sm text-muted-foreground">
                        on {formatDateIST(p.paid_on)}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-sm">
                    {amount(p.gross_paise)} less TDS {amount(p.tds_paise)}
                    {p.account_masked ? ` · to account ${p.account_masked}` : ""}
                  </p>
                  {p.utr ? <p className="text-sm">UTR {p.utr}</p> : null}
                  {p.trips.length ? (
                    <p className="text-sm text-muted-foreground">
                      Trips:{" "}
                      {p.trips.map((ref, index) => (
                        <span key={ref}>
                          {index ? ", " : ""}
                          <Link to={`/trips/${ref}`} className="text-link underline">
                            {ref}
                          </Link>
                        </span>
                      ))}
                    </p>
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="money-payables" className="grid gap-3">
        <h2 id="money-payables" className="text-xl font-bold">
          By trip
        </h2>
        {m.payables.length === 0 ? (
          <p className="text-muted-foreground">Nothing yet.</p>
        ) : (
          <ul className="grid gap-2">
            {m.payables.map((y, index) => (
              <li
                key={index}
                className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2"
              >
                <Link to={`/trips/${y.trip_ref}`} className="font-semibold text-link underline">
                  {y.trip_ref}
                </Link>
                <span>{PAYABLE_KIND[y.kind] ?? y.kind}</span>
                <span className="font-semibold">{amount(y.amount_paise - y.deductions_paise)}</span>
                {y.deductions_paise ? (
                  <span className="text-sm text-muted-foreground">
                    ({amount(y.deductions_paise)} deducted
                    {y.deduction_reason ? `: ${y.deduction_reason}` : ""})
                  </span>
                ) : null}
                <Badge variant={y.status === "paid" ? "success" : "neutral"}>
                  {PAYABLE_STATUS[y.status] ?? y.status}
                </Badge>
                {y.due_on && y.status !== "paid" ? (
                  <span className="text-sm text-muted-foreground">
                    due {formatDateIST(y.due_on)}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
