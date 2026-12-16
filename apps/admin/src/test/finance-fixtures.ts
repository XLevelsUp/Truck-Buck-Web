import type { BookingMoney, FinanceApi, FinanceRules } from "@/data/finance-api";

export function bookingMoney(overrides: Partial<BookingMoney> = {}): BookingMoney {
  return {
    status: "pod_verified",
    farePaise: 2_500_000,
    costPaise: 2_000_000,
    cancellationChargePaise: null,
    invoices: [],
    receivablePaise: 0,
    receivedPaise: 0,
    payables: [
      {
        id: "pay-1",
        kind: "advance",
        amountPaise: 1_400_000,
        deductionsPaise: 0,
        status: "paid",
        dueOn: "2026-12-10",
        transporter: "Sri Murugan Roadlines",
      },
      {
        id: "pay-2",
        kind: "balance",
        amountPaise: 600_000,
        deductionsPaise: 0,
        status: "open",
        dueOn: "2026-12-16",
        transporter: "Sri Murugan Roadlines",
      },
    ],
    incomePaise: 0,
    bookedCostPaise: 2_000_000,
    ...overrides,
  };
}

export function financeRules(overrides: Partial<FinanceRules> = {}): FinanceRules {
  return {
    sandbox: false,
    ready: false,
    gstDetails: { legal_name: "TruckBuck", state_code: "33" },
    gstRules: { mode: "forward", rate_pct: 5, sac: "996511" },
    tdsRules: { individual_pct: 1, other_pct: 2, no_pan_pct: 20 },
    confirmation: null,
    ...overrides,
  };
}

/** In-memory FinanceApi: records writes, enforces nothing (the database does that). */
export function createFakeFinanceApi() {
  const state = {
    money: bookingMoney(),
    rules: financeRules(),
    writes: [] as { name: string; args: unknown[] }[],
  };
  const log = (name: string, ...args: unknown[]) => {
    state.writes.push({ name, args });
    return Promise.resolve();
  };
  const api: FinanceApi = {
    bookingMoney: () => Promise.resolve(state.money),
    financeRules: () => Promise.resolve(state.rules),
    requestRuleConfirmation: (...args) => log("requestRuleConfirmation", ...args),
    decideRuleConfirmation: (...args) => log("decideRuleConfirmation", ...args),
  };
  return { api, state };
}
