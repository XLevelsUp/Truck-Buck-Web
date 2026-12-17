import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { formatINR } from "@truckbuck/utils";

import { useConsoleApi } from "@/data/console-api-context";
import type { DisputeMoneyRow, DisputeStep } from "@/data/finance-api";
import { queryKeys } from "@/data/query-keys";
import { Panel } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { useActiveMembership } from "@/tenant/tenant-context";

import { FinanceTable } from "./finance-table";
import { useFinanceWrite } from "./finance-utils";

/** Why there is nothing to click, for the steps that wait on something else. */
const WAITING: Partial<Record<DisputeStep, string>> = {
  waiting_approval: "Credit note waits for approval (Invoices)",
  next_invoice: "Comes off by itself when the invoice is issued",
  in_payout: "Its payable is in a payout. Reject that payout to deduct first",
  too_small: "The open payable is smaller than this",
  paid: "Already paid out. Agree another way on the ticket",
  no_payable: "No payable for this trip yet",
};

/** Money approved on tickets that finance still has to apply. Hidden when there is none. */
export function DisputeMoneyPanel() {
  const api = useConsoleApi();
  const account = useActiveMembership().clientAccountId;
  const canApply = usePermission("finance.create");
  const query = useQuery({
    queryKey: queryKeys.disputeMoney(account),
    queryFn: () => api.disputeMoney(account),
  });
  const apply = useFinanceWrite(
    (id: string) => api.applyAdjustment(id),
    (done) =>
      done === "credit_note"
        ? "Credit note prepared. Someone else approves it in Invoices"
        : "Deducted from the payable",
  );
  if (query.isError) return <p className="text-sm text-danger">{query.error.message}</p>;
  if (!query.data?.length) return null;
  const action = (r: DisputeMoneyRow) => {
    const label =
      r.step === "credit_note" ? "Prepare credit note" : r.step === "deduct" ? "Deduct" : null;
    if (!label) return <span className="text-muted-foreground">{WAITING[r.step]}</span>;
    if (!canApply) return null;
    return (
      <Button
        size="sm"
        variant="secondary"
        className="min-h-8"
        aria-label={`${label} for ${r.ticketRef}`}
        loading={apply.isPending && apply.variables === r.id}
        disabled={apply.isPending}
        onClick={() => apply.mutate(r.id)}
      >
        {label}
      </Button>
    );
  };
  return (
    <Panel title="From disputes" id="finance-disputes">
      {apply.isError ? (
        <p role="alert" className="mb-2 text-sm text-danger">
          {apply.error.message}
        </p>
      ) : null}
      <FinanceTable
        label="From disputes"
        rows={query.data}
        rowKey={(r) => r.id}
        empty=""
        columns={[
          {
            header: "Ticket",
            cell: (r) => (
              <Link to={`/tickets/${r.ticketId}`} className="font-mono text-xs underline">
                {r.ticketRef}
              </Link>
            ),
          },
          {
            header: "Booking",
            cell: (r) => <span className="font-mono text-xs">{r.bookingRef}</span>,
          },
          {
            header: "What",
            cell: (r) => (
              <>
                {r.kind === "credit_shipper" ? "Credit" : "Deduct from"} {r.party}
                <span className="block text-xs text-muted-foreground">
                  {r.reason} · approved by {r.decidedBy}
                </span>
              </>
            ),
          },
          { header: "Before GST", money: true, cell: (r) => formatINR(r.amountPaise) },
          { header: "Next step", cell: action },
        ]}
      />
    </Panel>
  );
}
