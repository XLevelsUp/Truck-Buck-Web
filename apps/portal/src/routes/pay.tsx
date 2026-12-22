/**
 * Paying online. The server works out every amount (only a wallet top-up
 * takes the customer's figure, within limits), then the provider's checkout
 * takes over. Until the client chooses a provider, staging runs a test
 * checkout: no money moves, and the page says so.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";

import { usePortalApi } from "@/app/api-context";
import { type PaymentOrder, type PaymentPurpose, PortalError } from "@/lib/api";
import { amount as rupees } from "@/lib/format";
import { useRefreshMoney } from "@/lib/money";
import { queryKeys } from "@/lib/query-keys";

/**
 * A pay button that starts the payment and shows its checkout and result in
 * place. Keep it mounted (use `hidden` rather than not rendering it) so the
 * result stays on screen after the amounts it was shown beside refresh.
 */
export function PayButton({
  purpose,
  label,
  variant = "cta",
  disabled,
  hidden,
}: {
  purpose: PaymentPurpose;
  label: string;
  variant?: "cta" | "primary" | "secondary";
  disabled?: boolean;
  hidden?: boolean;
}) {
  const api = usePortalApi();
  const [order, setOrder] = useState<PaymentOrder | null>(null);
  const start = useMutation({
    mutationFn: () => api.createPaymentOrder(purpose),
    onSuccess: setOrder,
  });

  if (order) return <Checkout order={order} onClose={() => setOrder(null)} />;
  if (hidden) return null;
  return (
    <div className="grid gap-2">
      <Button
        variant={variant}
        disabled={disabled || start.isPending}
        onClick={() => start.mutate()}
      >
        {start.isPending ? "Starting payment…" : label}
      </Button>
      {start.isError ? (
        <p role="alert" className="text-sm text-danger">
          {start.error.message}
        </p>
      ) : null}
    </div>
  );
}

function Checkout({ order, onClose }: { order: PaymentOrder; onClose: () => void }) {
  const api = usePortalApi();
  const refresh = useRefreshMoney();
  const [finished, setFinished] = useState(false);
  // The provider reports to the server; the page only reads the result.
  const status = useQuery({
    queryKey: queryKeys.paymentOrder(order.ref),
    queryFn: () => api.paymentOrder(order.ref),
    enabled: finished,
    refetchInterval: (query) => (query.state.data?.status === "created" ? 2_000 : false),
  });
  const finish = useMutation({
    mutationFn: (outcome: "success" | "failure") => api.finishTestPayment(order.ref, outcome),
    onSuccess: () => {
      setFinished(true);
      refresh();
    },
  });
  const result = status.data?.status;

  return (
    <Card variant="outline" padding="md" className="grid gap-3" aria-label="Payment">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold">Pay {rupees(order.amount_paise)}</h3>
        {order.test_mode ? <Badge variant="warning">Test payment</Badge> : null}
        <span className="ml-auto text-sm text-muted-foreground">{order.ref}</span>
      </div>
      {result === "paid" ? (
        <p role="status" className="font-medium">
          Paid. Receipt {status.data?.receipt ?? ""}. It shows in your payments below.
        </p>
      ) : result === "failed" || result === "expired" ? (
        <p role="alert" className="text-danger">
          {result === "failed"
            ? `The payment did not go through${status.data?.failure_reason ? `: ${status.data.failure_reason}` : ""}. No money was taken.`
            : "This payment timed out. Start again."}
        </p>
      ) : finished ? (
        <p role="status">Checking the payment…</p>
      ) : order.test_mode ? (
        <>
          <p className="text-sm text-muted-foreground">
            This is a test checkout: no card, UPI or bank is charged. Choose what the payment
            provider should report.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={finish.isPending} onClick={() => finish.mutate("success")}>
              Pay (test)
            </Button>
            <Button
              variant="secondary"
              disabled={finish.isPending}
              onClick={() => finish.mutate("failure")}
            >
              Decline (test)
            </Button>
          </div>
        </>
      ) : (
        <p>Online payment is being connected. Pay by bank transfer for now.</p>
      )}
      {finish.isError ? (
        <p role="alert" className="text-sm text-danger">
          {finish.error instanceof PortalError ? finish.error.message : "Try again."}
        </p>
      ) : null}
      <div>
        <Button size="sm" variant="ghost" onClick={onClose}>
          {result === "paid" ? "Done" : "Close"}
        </Button>
      </div>
    </Card>
  );
}
