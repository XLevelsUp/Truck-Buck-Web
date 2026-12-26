/** Finance (phase 9): the ledger behind a booking, invoices, receipts and payouts. Money is integer paise. */

export type InvoiceStatus = "draft" | "issued" | "cancelled" | "credit_noted";
export type InvoiceKind = "invoice" | "credit_note";
export type PayableKind = "advance" | "balance" | "detention" | "adjustment";
export type PayableStatus = "open" | "in_payout" | "paid" | "cancelled";

/** Where one booking stands with the shipper and the transporter. */
export interface BookingMoney {
  status: string;
  farePaise: number;
  costPaise: number | null;
  cancellationChargePaise: number | null;
  invoices: {
    id: string;
    ref: string;
    kind: InvoiceKind;
    number: string | null;
    status: InvoiceStatus;
    subtotalPaise: number;
    taxPaise: number;
    totalPaise: number;
  }[];
  receivablePaise: number;
  receivedPaise: number;
  payables: {
    id: string;
    kind: PayableKind;
    amountPaise: number;
    deductionsPaise: number;
    status: PayableStatus;
    dueOn: string | null;
    transporter: string;
  }[];
  /** Booked in the journal, without tax. */
  incomePaise: number;
  bookedCostPaise: number;
}

/** A customer's request to have wallet money (paid ahead, unused) sent back to their bank. */
export interface RefundRow {
  id: string;
  ref: string;
  shipper: string;
  shipperId: string;
  amountPaise: number;
  holderName: string;
  /** In full for finance.create; masked for view-only roles. */
  accountNumber: string;
  ifsc: string;
  status: "requested" | "approved" | "paid" | "rejected" | "cancelled";
  requestedAt: string;
  dueBy: string;
  decidedBy: string | null;
  /** The approver cannot also record the payment. */
  decidedByMe: boolean;
  decisionReason: string | null;
  paidOn: string | null;
  utr: string | null;
}

/** Money that reached a customer's virtual account. Unmatched ones wait for finance. */
export interface BankCreditRow {
  id: string;
  ref: string;
  utr: string;
  accountNumber: string;
  mode: string | null;
  amountPaise: number;
  receivedOn: string;
  payerName: string | null;
  status: "matched" | "unmatched" | "returned";
  shipper: string | null;
  receipt: string | null;
  note: string | null;
}

export interface FinanceRules {
  sandbox: boolean;
  /** Invoices may be issued and payouts approved. */
  ready: boolean;
  gstDetails: Record<string, unknown>;
  gstRules: Record<string, unknown>;
  tdsRules: Record<string, unknown>;
  confirmation: {
    id: string;
    caName: string;
    confirmedOn: string;
    status: "requested" | "approved" | "rejected";
    note: string | null;
    requestedBy: string;
    requestedByName: string;
    decidedByName: string | null;
    /** False once any of the rules changed after it was recorded. */
    current: boolean;
  } | null;
}

export type InvoiceExtraKind =
  "detention" | "loading" | "unloading" | "toll" | "other" | "deduction";

/** A line added to the freight. A deduction is a positive amount that is taken off. */
export interface InvoiceExtra {
  kind: InvoiceExtraKind;
  description: string;
  amountPaise: number;
}

export interface InvoiceQueueRow {
  bookingId: string;
  ref: string;
  status: string;
  shipper: string;
  hasGstin: boolean;
  fromCity: string | null;
  toCity: string | null;
  amountPaise: number;
  since: string;
  dueAt: string;
}

export interface InvoicePreview {
  bookingRef: string;
  buyer: { name: string; gstin: string | null; address: string | null };
  mode: "forward" | "reverse";
  ratePct: number;
  placeCode: string | null;
  placeName: string | null;
  lines: {
    source: string;
    description: string;
    sac: string;
    amountPaise: number;
    /** A credit approved on a ticket: added by the database, not removable here. */
    dispute?: boolean;
  }[];
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  dueOn: string;
  detentionMinutes: number;
  warnings: string[];
  /** False while a real account waits for the CA's confirmation. */
  ready: boolean;
}

export type InvoiceScope = "all" | "unpaid" | "credit_notes" | "approval";

export interface InvoiceRow {
  id: string;
  ref: string;
  kind: InvoiceKind;
  number: string | null;
  invoiceDate: string | null;
  status: InvoiceStatus;
  bookingId: string | null;
  bookingRef: string | null;
  shipperId: string;
  shipper: string;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  outstandingPaise: number;
  dueOn: string | null;
  reason: string | null;
  requestedBy: string | null;
  requestedByName: string | null;
  originalNumber: string | null;
}

export interface AgeingRow {
  shipperId: string;
  shipper: string;
  ref: string;
  status: string;
  creditLimitPaise: number;
  notDuePaise: number;
  /** Days past the due date. */
  d015Paise: number;
  d1630Paise: number;
  d3160Paise: number;
  over60Paise: number;
  onAccountPaise: number;
  /** Unpaid invoices less money on account. */
  totalPaise: number;
}

export interface WriteOffRow {
  id: string;
  invoiceId: string;
  number: string;
  shipper: string;
  amountPaise: number;
  reason: string;
  requestedBy: string | null;
  requestedByName: string | null;
}

export interface OpenInvoice {
  id: string;
  number: string;
  bookingId: string | null;
  invoiceDate: string;
  dueOn: string | null;
  overdueDays: number;
  amountPaise: number;
  outstandingPaise: number;
}

export type PaymentMode = "neft" | "rtgs" | "imps" | "upi" | "cheque" | "cash";

export interface PaymentRow {
  id: string;
  ref: string;
  receivedOn: string;
  mode: PaymentMode;
  reference: string | null;
  amountPaise: number;
  unallocatedPaise: number;
  status: "received" | "bounced";
  statusReason: string | null;
  note: string | null;
  allocations: { id: string; number: string; amountPaise: number; tdsPaise: number }[];
}

export interface ShipperAccount {
  shipperId: string;
  shipper: string;
  ref: string;
  status: string;
  creditLimitPaise: number;
  /** Negative when the shipper has paid ahead. */
  outstandingPaise: number;
  openInvoices: OpenInvoice[];
  payments: PaymentRow[];
  statement: { entryDate: string; kind: string; memo: string; amountPaise: number }[];
}

export interface AllocationInput {
  invoiceId: string;
  amountPaise: number;
  tdsPaise: number;
}

export interface PaymentInput {
  accountId: string;
  shipperId: string;
  receivedOn: string;
  mode: PaymentMode;
  reference: string | null;
  amountPaise: number;
  notify: boolean;
  allocations: AllocationInput[];
}

export interface PayableRow {
  id: string;
  kind: string;
  bookingId: string | null;
  bookingRef: string | null;
  amountPaise: number;
  deductionsPaise: number;
  deductionReason: string | null;
  dueOn: string | null;
}

/** One transporter's payout as the database works it out. */
export interface PayoutPlan {
  transporterId: string;
  transporter: string;
  grossPaise: number;
  tdsRatePct: number;
  tdsPaise: number;
  netPaise: number;
  tdsNote: string;
  accountMasked: string | null;
  /** Why it cannot be paid now. */
  blocked: string | null;
}

export interface TransporterDue extends PayoutPlan {
  hasPan: boolean;
  declared: boolean;
  payables: PayableRow[];
}

export interface PayoutRow {
  id: string;
  ref: string;
  batchRef: string | null;
  transporter: string;
  accountMasked: string | null;
  bookings: string | null;
  grossPaise: number;
  tdsRatePct: number;
  tdsPaise: number;
  tdsNote: string | null;
  amountPaise: number;
  status: "requested" | "approved" | "paid" | "rejected" | "failed";
  utr: string | null;
  paidOn: string | null;
  reason: string | null;
  fileAt: string | null;
  preparedBy: string;
  preparedByName: string | null;
  approvedByName: string | null;
}

export interface MonthTotals {
  incomePaise: number;
  costPaise: number;
  gstPaise: number;
  tdsPaise: number;
  receivedPaise: number;
  paidPaise: number;
}

export interface MonthEnd {
  month: string;
  /** Only a month that is over can be locked. */
  over: boolean;
  period: {
    id: string;
    status: "open" | "lock_requested" | "locked";
    note: string | null;
    requestedBy: string | null;
    requestedByName: string | null;
    lockedByName: string | null;
    lockedAt: string | null;
  } | null;
  checks: { key: string; label: string; count: number; amountPaise: number; blocking: boolean }[];
  totals: MonthTotals;
}

export interface FinanceOverview {
  toInvoice: number;
  toInvoiceLate: number;
  owedPaise: number;
  overduePaise: number;
  payablePaise: number;
  payoutsToApprove: number;
  payoutsToPay: number;
  creditNotesWaiting: number;
  writeOffsWaiting: number;
  month: MonthTotals;
  lastMonth: { month: string; status: string };
}

/** What finance can do now with money approved on a ticket. */
export type DisputeStep =
  | "credit_note"
  | "deduct"
  | "waiting_approval"
  | "next_invoice"
  | "in_payout"
  | "too_small"
  | "paid"
  | "no_payable";

export interface DisputeMoneyRow {
  id: string;
  kind: "credit_shipper" | "deduct_transporter";
  amountPaise: number;
  reason: string;
  decidedBy: string | null;
  ticketId: string;
  ticketRef: string;
  bookingRef: string;
  party: string;
  step: DisputeStep;
}

export interface MarginRow {
  bookingId: string;
  ref: string;
  status: string;
  postedOn: string;
  shipper: string;
  transporter: string | null;
  lane: string;
  incomePaise: number;
  costPaise: number;
  marginPaise: number;
}

export interface GstRegisterRow {
  kind: "invoice" | "credit_note";
  number: string;
  invoiceDate: string;
  originalNumber: string | null;
  originalDate: string | null;
  buyer: string;
  gstin: string | null;
  placeCode: string | null;
  placeOfSupply: string | null;
  taxMode: string | null;
  sac: string | null;
  ratePct: number | null;
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
}

export interface TdsRegisterRow {
  ref: string;
  paidOn: string;
  utr: string | null;
  transporter: string;
  pan: string | null;
  grossPaise: number;
  tdsBasePaise: number;
  tdsRatePct: number;
  tdsPaise: number;
  tdsNote: string | null;
}

export interface FinanceApi {
  financeOverview(accountId: string): Promise<FinanceOverview>;
  disputeMoney(accountId: string): Promise<DisputeMoneyRow[]>;
  applyAdjustment(id: string): Promise<"credit_note" | "deduct">;
  margins(accountId: string, from: string, to: string): Promise<MarginRow[]>;
  monthEnd(accountId: string, month: string): Promise<MonthEnd>;
  requestMonthLock(accountId: string, month: string, note: string): Promise<void>;
  decideMonthLock(id: string, approve: boolean, reason: string): Promise<void>;
  reopenMonth(id: string, reason: string): Promise<void>;
  /** These three log themselves as exports. */
  gstRegister(accountId: string, from: string, to: string): Promise<GstRegisterRow[]>;
  tdsRegister(accountId: string, from: string, to: string): Promise<TdsRegisterRow[]>;
  tallyExport(
    accountId: string,
    from: string,
    to: string,
  ): Promise<{ xml: string; count: number; ledgers: string[] }>;
  payables(accountId: string): Promise<TransporterDue[]>;
  payoutPreview(accountId: string, payableIds: string[]): Promise<PayoutPlan[]>;
  preparePayouts(
    accountId: string,
    payableIds: string[],
  ): Promise<{ batch: string; count: number }>;
  payouts(accountId: string, all: boolean): Promise<PayoutRow[]>;
  decidePayout(id: string, approve: boolean, reason: string): Promise<void>;
  /** Full account numbers: approvers only, logged each time, never kept. */
  payoutFile(accountId: string, payoutIds: string[]): Promise<{ csv: string; count: number }>;
  recordUtr(id: string, utr: string, paidOn: string): Promise<void>;
  failPayout(id: string, reason: string): Promise<void>;
  setDeduction(payableId: string, amountPaise: number, reason: string): Promise<void>;
  setTdsDeclaration(transporterId: string, on: boolean, note: string): Promise<void>;
  receivables(accountId: string): Promise<{ ageing: AgeingRow[]; writeOffs: WriteOffRow[] }>;
  findShippers(accountId: string, text: string): Promise<{ id: string; name: string }[]>;
  shipperAccount(shipperId: string): Promise<ShipperAccount>;
  recordPayment(input: PaymentInput): Promise<{ id: string; ref: string }>;
  allocatePayment(paymentId: string, allocations: AllocationInput[]): Promise<void>;
  unallocatePayment(allocationId: string, reason: string): Promise<void>;
  bouncePayment(paymentId: string, reason: string): Promise<void>;
  requestWriteOff(invoiceId: string, amountPaise: number, reason: string): Promise<void>;
  decideWriteOff(id: string, approve: boolean, reason: string): Promise<void>;
  /** Every finance export is written to the audit log before the file is made. */
  logFinanceExport(accountId: string, screen: string, rowCount: number): Promise<void>;
  gstStates(): Promise<{ code: string; name: string }[]>;
  invoiceQueue(accountId: string): Promise<InvoiceQueueRow[]>;
  invoicePreview(
    bookingId: string,
    extras: InvoiceExtra[],
    place: string | null,
  ): Promise<InvoicePreview>;
  issueInvoice(
    bookingId: string,
    extras: InvoiceExtra[],
    place: string | null,
  ): Promise<{ id: string; number: string }>;
  invoices(accountId: string, scope: InvoiceScope, text: string): Promise<InvoiceRow[]>;
  /** Null credits everything that is left. */
  requestCreditNote(invoiceId: string, amountPaise: number | null, reason: string): Promise<void>;
  /** The credit note's number, or null when it was rejected. */
  decideCreditNote(id: string, approve: boolean, reason: string): Promise<string | null>;
  /** A 10-minute link to the PDF; with send it is also queued to the shipper. */
  invoicePdf(id: string, send: boolean): Promise<{ number: string; url: string }>;
  bookingMoney(bookingId: string): Promise<BookingMoney>;
  refunds(accountId: string): Promise<RefundRow[]>;
  decideRefund(id: string, approve: boolean, reason: string): Promise<void>;
  markRefundPaid(id: string, utr: string, paidOn: string): Promise<void>;
  bankCredits(accountId: string): Promise<BankCreditRow[]>;
  assignBankCredit(id: string, shipperId: string): Promise<{ receipt: string }>;
  returnBankCredit(id: string, utr: string, reason: string): Promise<void>;
  financeRules(accountId: string): Promise<FinanceRules>;
  requestRuleConfirmation(
    accountId: string,
    input: { caName: string; confirmedOn: string; note: string },
  ): Promise<void>;
  decideRuleConfirmation(id: string, approve: boolean, reason: string): Promise<void>;
}
