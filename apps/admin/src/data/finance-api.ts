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
  lines: { source: string; description: string; sac: string; amountPaise: number }[];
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

export interface FinanceApi {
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
  financeRules(accountId: string): Promise<FinanceRules>;
  requestRuleConfirmation(
    accountId: string,
    input: { caName: string; confirmedOn: string; note: string },
  ): Promise<void>;
  decideRuleConfirmation(id: string, approve: boolean, reason: string): Promise<void>;
}
