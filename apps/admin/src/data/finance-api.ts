/** Finance (phase 9): the ledger behind a booking, invoices, receipts and payouts. Money is integer paise. */

export type InvoiceStatus = "draft" | "issued" | "cancelled" | "credit_noted";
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

export interface FinanceApi {
  bookingMoney(bookingId: string): Promise<BookingMoney>;
  financeRules(accountId: string): Promise<FinanceRules>;
  requestRuleConfirmation(
    accountId: string,
    input: { caName: string; confirmedOn: string; note: string },
  ): Promise<void>;
  decideRuleConfirmation(id: string, approve: boolean, reason: string): Promise<void>;
}
