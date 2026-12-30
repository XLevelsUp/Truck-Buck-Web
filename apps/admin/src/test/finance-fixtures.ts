import type {
  AgeingRow,
  BankCreditRow,
  BookingMoney,
  DisputeMoneyRow,
  FinanceApi,
  FinanceRules,
  InvoicePreview,
  InvoiceQueueRow,
  InvoiceRow,
  MonthEnd,
  PayoutRow,
  RefundRow,
  ShipperAccount,
  TransporterDue,
  WriteOffRow,
} from "@/data/finance-api";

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
    gstDetails: { legal_name: "Truck Buck", state_code: "33" },
    gstRules: { mode: "forward", rate_pct: 5, sac: "996511" },
    tdsRules: { individual_pct: 1, other_pct: 2, no_pan_pct: 20 },
    confirmation: null,
    ...overrides,
  };
}

export function invoiceQueueRow(overrides: Partial<InvoiceQueueRow> = {}): InvoiceQueueRow {
  return {
    bookingId: "booking-1",
    ref: "TB-BK-000001",
    status: "pod_verified",
    shipper: "Chennai Mills",
    hasGstin: true,
    fromCity: "Chennai",
    toCity: "Salem",
    amountPaise: 2_500_000,
    since: "2026-12-15T06:00:00Z",
    dueAt: "2026-12-16T06:00:00Z",
    ...overrides,
  };
}

export function invoicePreview(overrides: Partial<InvoicePreview> = {}): InvoicePreview {
  return {
    bookingRef: "TB-BK-000001",
    buyer: { name: "Chennai Mills Pvt Ltd", gstin: "33AAAAA0000A1Z9", address: "Chennai" },
    mode: "forward",
    ratePct: 5,
    placeCode: "33",
    placeName: "Tamil Nadu",
    lines: [
      {
        source: "rate_card",
        description: "Freight Chennai to Salem",
        sac: "996511",
        amountPaise: 2_500_000,
      },
    ],
    subtotalPaise: 2_500_000,
    cgstPaise: 62_500,
    sgstPaise: 62_500,
    igstPaise: 0,
    roundOffPaise: 0,
    totalPaise: 2_625_000,
    dueOn: "2026-12-31",
    detentionMinutes: 0,
    warnings: [],
    ready: true,
    ...overrides,
  };
}

export function invoiceRow(overrides: Partial<InvoiceRow> = {}): InvoiceRow {
  return {
    id: "inv-1",
    ref: "TB-IN-000001",
    kind: "invoice",
    number: "TB/26-27/00001",
    invoiceDate: "2026-12-16",
    status: "issued",
    bookingId: "booking-1",
    bookingRef: "TB-BK-000001",
    shipperId: "shipper-1",
    shipper: "Chennai Mills",
    subtotalPaise: 2_500_000,
    taxPaise: 125_000,
    totalPaise: 2_625_000,
    outstandingPaise: 2_625_000,
    dueOn: "2026-12-31",
    reason: null,
    requestedBy: null,
    requestedByName: null,
    originalNumber: null,
    ...overrides,
  };
}

export function ageingRow(overrides: Partial<AgeingRow> = {}): AgeingRow {
  return {
    shipperId: "shipper-1",
    shipper: "Chennai Mills",
    ref: "TB-SH-000001",
    status: "active",
    creditLimitPaise: 0,
    notDuePaise: 0,
    d015Paise: 2_625_000,
    d1630Paise: 0,
    d3160Paise: 0,
    over60Paise: 1_000_000,
    onAccountPaise: 0,
    totalPaise: 3_625_000,
    ...overrides,
  };
}

export function shipperAccount(overrides: Partial<ShipperAccount> = {}): ShipperAccount {
  const invoice = (id: string, number: string, paise: number) => ({
    id,
    number,
    bookingId: "booking-1",
    invoiceDate: "2026-12-01",
    dueOn: "2026-12-10",
    overdueDays: 6,
    amountPaise: paise,
    outstandingPaise: paise,
  });
  return {
    shipperId: "shipper-1",
    shipper: "Chennai Mills",
    ref: "TB-SH-000001",
    status: "active",
    creditLimitPaise: 0,
    outstandingPaise: 3_625_000,
    openInvoices: [
      invoice("inv-9", "TB/26-27/00009", 1_000_000),
      invoice("inv-1", "TB/26-27/00001", 2_625_000),
    ],
    payments: [],
    statement: [
      {
        entryDate: "2026-12-01",
        kind: "invoice",
        memo: "Invoice TB/26-27/00001",
        amountPaise: 2_625_000,
      },
    ],
    ...overrides,
  };
}

export function transporterDue(overrides: Partial<TransporterDue> = {}): TransporterDue {
  return {
    transporterId: "transporter-1",
    transporter: "Kumar Roadways",
    grossPaise: 4_000_000,
    tdsRatePct: 1,
    tdsPaise: 40_000,
    netPaise: 3_960_000,
    tdsNote: "Load over the single limit",
    accountMasked: "XXXXXX7890",
    blocked: null,
    hasPan: true,
    declared: false,
    payables: [
      {
        id: "payable-1",
        kind: "balance",
        bookingId: "booking-1",
        bookingRef: "TB-BK-000001",
        amountPaise: 4_000_000,
        deductionsPaise: 0,
        deductionReason: null,
        dueOn: "2026-12-15",
      },
    ],
    ...overrides,
  };
}

export function refundRow(overrides: Partial<RefundRow> = {}): RefundRow {
  return {
    id: "refund-1",
    ref: "TB-RF-000001",
    shipper: "Chennai Mills",
    shipperId: "shipper-1",
    amountPaise: 700_000,
    holderName: "Chennai Mills Pvt Ltd",
    accountNumber: "12345678901",
    ifsc: "HDFC0001234",
    status: "requested",
    requestedAt: "2026-12-20T05:00:00Z",
    dueBy: "2026-12-27",
    decidedBy: null,
    decidedByMe: false,
    decisionReason: null,
    paidOn: null,
    utr: null,
    ...overrides,
  };
}

export function bankCreditRow(overrides: Partial<BankCreditRow> = {}): BankCreditRow {
  return {
    id: "credit-1",
    ref: "TB-BC-000001",
    utr: "HDFCN52026122000001",
    accountNumber: "TBSAMPLE00000099",
    mode: "neft",
    amountPaise: 250_000,
    receivedOn: "2026-12-20",
    payerName: "CHENNAI MILLS",
    status: "unmatched",
    shipper: null,
    receipt: null,
    note: null,
    ...overrides,
  };
}

export function payoutRow(overrides: Partial<PayoutRow> = {}): PayoutRow {
  return {
    id: "payout-1",
    ref: "TB-PO-000001",
    batchRef: "TB-PB-000001",
    transporter: "Kumar Roadways",
    accountMasked: "XXXXXX7890",
    bookings: "TB-BK-000001",
    grossPaise: 4_000_000,
    tdsRatePct: 1,
    tdsPaise: 40_000,
    tdsNote: "Load over the single limit",
    amountPaise: 3_960_000,
    status: "requested",
    utr: null,
    paidOn: null,
    reason: null,
    fileAt: null,
    preparedBy: "staff-other",
    preparedByName: "Ravi",
    approvedByName: null,
    ...overrides,
  };
}

const TOTALS = {
  incomePaise: 2_000_000,
  costPaise: 1_500_000,
  gstPaise: 100_000,
  tdsPaise: 0,
  receivedPaise: 0,
  paidPaise: 0,
};

export function monthEnd(overrides: Partial<MonthEnd> = {}): MonthEnd {
  return {
    month: "2026-11-01",
    over: true,
    period: null,
    checks: [
      {
        key: "uninvoiced",
        label: "Delivered, POD verified, not invoiced",
        count: 2,
        amountPaise: 500_000,
        blocking: false,
      },
      {
        key: "unbalanced",
        label: "Journal debits less credits",
        count: 0,
        amountPaise: 0,
        blocking: true,
      },
    ],
    totals: TOTALS,
    ...overrides,
  };
}

/** In-memory FinanceApi: records writes, enforces nothing (the database does that). */
export function createFakeFinanceApi() {
  const state = {
    money: bookingMoney(),
    rules: financeRules(),
    monthEnd: monthEnd(),
    payables: [transporterDue()],
    payouts: [] as PayoutRow[],
    refunds: [] as RefundRow[],
    bankCredits: [] as BankCreditRow[],
    ageing: [ageingRow()],
    writeOffs: [] as WriteOffRow[],
    account: shipperAccount(),
    disputeMoney: [] as DisputeMoneyRow[],
    invoiceQueue: [invoiceQueueRow()],
    preview: invoicePreview(),
    invoices: [invoiceRow()],
    writes: [] as { name: string; args: unknown[] }[],
  };
  const log = (name: string, ...args: unknown[]) => {
    state.writes.push({ name, args });
    return Promise.resolve();
  };
  const api: FinanceApi = {
    bookingMoney: () => Promise.resolve(state.money),
    financeOverview: () =>
      Promise.resolve({
        toInvoice: 3,
        toInvoiceLate: 1,
        owedPaise: 3_625_000,
        overduePaise: 1_000_000,
        payablePaise: 4_000_000,
        payoutsToApprove: 1,
        payoutsToPay: 0,
        creditNotesWaiting: 0,
        writeOffsWaiting: 0,
        month: TOTALS,
        lastMonth: { month: "2026-11-01", status: "open" },
      }),
    disputeMoney: () => Promise.resolve(state.disputeMoney),
    applyAdjustment: async (...args) => {
      await log("applyAdjustment", ...args);
      return "deduct";
    },
    margins: () => Promise.resolve([]),
    monthEnd: () => Promise.resolve(state.monthEnd),
    requestMonthLock: (...args) => log("requestMonthLock", ...args),
    decideMonthLock: (...args) => log("decideMonthLock", ...args),
    reopenMonth: (...args) => log("reopenMonth", ...args),
    gstRegister: () => Promise.resolve([]),
    tdsRegister: () => Promise.resolve([]),
    tallyExport: () => Promise.resolve({ xml: "", count: 0, ledgers: [] }),
    payables: () => Promise.resolve(state.payables),
    payoutPreview: (_account, ids) =>
      Promise.resolve(state.payables.filter((d) => d.payables.some((p) => ids.includes(p.id)))),
    preparePayouts: async (...args) => {
      await log("preparePayouts", ...args);
      return { batch: "TB-PB-000001", count: 1 };
    },
    payouts: () => Promise.resolve(state.payouts),
    decidePayout: (...args) => log("decidePayout", ...args),
    payoutFile: async (...args) => {
      await log("payoutFile", ...args);
      return { csv: "", count: 1 };
    },
    recordUtr: (...args) => log("recordUtr", ...args),
    failPayout: (...args) => log("failPayout", ...args),
    setDeduction: (...args) => log("setDeduction", ...args),
    setTdsDeclaration: (...args) => log("setTdsDeclaration", ...args),
    receivables: () => Promise.resolve({ ageing: state.ageing, writeOffs: state.writeOffs }),
    findShippers: () => Promise.resolve([{ id: "shipper-1", name: "Chennai Mills" }]),
    refunds: () => Promise.resolve(state.refunds),
    decideRefund: (...args) => log("decideRefund", ...args),
    markRefundPaid: (...args) => log("markRefundPaid", ...args),
    bankCredits: () => Promise.resolve(state.bankCredits),
    assignBankCredit: async (...args) => {
      await log("assignBankCredit", ...args);
      return { receipt: "TB-RC-000042" };
    },
    returnBankCredit: (...args) => log("returnBankCredit", ...args),
    shipperAccount: () => Promise.resolve(state.account),
    recordPayment: async (...args) => {
      await log("recordPayment", ...args);
      return { id: "pay-9", ref: "TB-RC-000001" };
    },
    allocatePayment: (...args) => log("allocatePayment", ...args),
    unallocatePayment: (...args) => log("unallocatePayment", ...args),
    bouncePayment: (...args) => log("bouncePayment", ...args),
    requestWriteOff: (...args) => log("requestWriteOff", ...args),
    decideWriteOff: (...args) => log("decideWriteOff", ...args),
    logFinanceExport: (...args) => log("logFinanceExport", ...args),
    gstStates: () =>
      Promise.resolve([
        { code: "29", name: "Karnataka" },
        { code: "33", name: "Tamil Nadu" },
      ]),
    invoiceQueue: () => Promise.resolve(state.invoiceQueue),
    invoicePreview: (_booking, extras, place) =>
      Promise.resolve({
        ...state.preview,
        placeCode: state.preview.placeCode ?? place,
        lines: [
          ...state.preview.lines,
          ...extras.map((e) => ({
            source: "extra",
            description: e.description,
            sac: "996511",
            amountPaise: e.kind === "deduction" ? -e.amountPaise : e.amountPaise,
          })),
        ],
      }),
    issueInvoice: async (...args) => {
      await log("issueInvoice", ...args);
      return { id: "inv-2", number: "TB/26-27/00002" };
    },
    invoices: () => Promise.resolve(state.invoices),
    requestCreditNote: (...args) => log("requestCreditNote", ...args),
    decideCreditNote: async (...args) => {
      await log("decideCreditNote", ...args);
      return "TBC/26-27/00001";
    },
    invoicePdf: async (...args) => {
      await log("invoicePdf", ...args);
      return { number: "TB/26-27/00001", url: "https://files.test/invoice.pdf" };
    },
    financeRules: () => Promise.resolve(state.rules),
    requestRuleConfirmation: (...args) => log("requestRuleConfirmation", ...args),
    decideRuleConfirmation: (...args) => log("decideRuleConfirmation", ...args),
  };
  return { api, state };
}
