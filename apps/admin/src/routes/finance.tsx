import type { ReactNode } from "react";
import { useSearchParams } from "react-router";

import { Button } from "@truckbuck/ui/button";

import { PageHeader } from "@/components/page-header";
import { CustomerMoneyTab } from "@/finance/customer-money";
import { InvoicesTab } from "@/finance/invoices";
import { MonthEndTab } from "@/finance/month-end";
import { OverviewTab } from "@/finance/overview";
import { PayoutsTab } from "@/finance/payouts";
import { ReceivablesTab } from "@/finance/receivables";
import { TaxRulesPanel } from "@/finance/tax-rules";
import { RequirePermission } from "@/routes/records";

const TABS: { key: string; label: string; body: () => ReactNode }[] = [
  { key: "overview", label: "Overview", body: () => <OverviewTab /> },
  { key: "invoices", label: "Invoices", body: () => <InvoicesTab /> },
  { key: "receivables", label: "Receivables", body: () => <ReceivablesTab /> },
  { key: "customer", label: "Refunds and transfers", body: () => <CustomerMoneyTab /> },
  { key: "payouts", label: "Payouts", body: () => <PayoutsTab /> },
  { key: "month", label: "Month end", body: () => <MonthEndTab /> },
  { key: "rules", label: "Tax rules", body: () => <TaxRulesPanel /> },
];

export function FinancePage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.key === params.get("tab")) ?? TABS[0];
  if (!tab) return null;
  return (
    <>
      <PageHeader
        title="Finance"
        description="Invoices, money in, money out. Every posting is double entry and is never edited, only reversed."
      />
      <div role="tablist" aria-label="Finance" className="mb-3 flex flex-wrap gap-1">
        {TABS.map((t) => (
          <Button
            key={t.key}
            role="tab"
            aria-selected={t.key === tab.key}
            size="sm"
            variant={t.key === tab.key ? "primary" : "secondary"}
            className="min-h-8"
            onClick={() => setParams({ tab: t.key })}
          >
            {t.label}
          </Button>
        ))}
      </div>
      {tab.body()}
    </>
  );
}

export function FinanceRoute() {
  return (
    <RequirePermission anyOf={["finance.view"]}>
      <FinancePage />
    </RequirePermission>
  );
}
