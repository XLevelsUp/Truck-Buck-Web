import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import type { MarginRow } from "@/data/finance-api";
import { groupMargins, monthRange, parseUtrs } from "@/finance/finance-utils";
import {
  bankCreditRow,
  financeRules,
  invoicePreview,
  invoiceQueueRow,
  invoiceRow,
  payoutRow,
  refundRow,
  transporterDue,
} from "@/test/finance-fixtures";
import { createFakeApi, membership } from "@/test/fixtures";

import { AppProviders } from "./providers";
import { createRoutes } from "./router";

async function openFinance(
  role: StaffRole,
  path: string,
  setup: (fake: ReturnType<typeof createFakeApi>) => void = () => undefined,
) {
  const user = userEvent.setup();
  const fake = createFakeApi();
  setup(fake);
  const router = createMemoryRouter(createRoutes(), { initialEntries: [path] });
  render(
    <AppProviders authProvider={new MockAuthProvider([membership(role)])} api={fake.api}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await user.type(await screen.findByLabelText("Email"), "asha@truckbuck.test");
  await user.type(screen.getByLabelText("Password"), "correct-horse");
  await user.click(screen.getByRole("button", { name: "Sign in with password" }));
  return { user, finance: fake.finance };
}

const CONFIRMATION = {
  id: "conf-1",
  caName: "CA Meena",
  confirmedOn: "2026-12-12",
  status: "requested" as const,
  note: null,
  requestedBy: "staff-other",
  requestedByName: "Ravi",
  decidedByName: null,
  current: true,
};

describe("finance", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("records the CA's confirmation while a real account is locked", async () => {
    const { user, finance } = await openFinance("finance", "/finance?tab=rules");
    const panel = await screen.findByRole("region", { name: "Tax rules" });
    expect(await within(panel).findByText("Locked")).toBeInTheDocument();
    await user.type(within(panel).getByLabelText("CA's name"), "CA Meena");
    await user.click(within(panel).getByRole("button", { name: "Record confirmation" }));
    await waitFor(() => expect(finance.writes[0]?.name).toBe("requestRuleConfirmation"));
    expect(finance.writes[0]?.args[1]).toMatchObject({ caName: "CA Meena" });
  });

  it("lets a second person approve it, never the one who recorded it", async () => {
    const { user, finance } = await openFinance("super_admin", "/finance?tab=rules", (f) => {
      f.finance.rules = financeRules({ confirmation: CONFIRMATION });
    });
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox"), "Checked the letter");
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(finance.writes).toEqual([
        { name: "decideRuleConfirmation", args: ["conf-1", true, "Checked the letter"] },
      ]),
    );
  });

  it("hides the approval from the person who recorded it", async () => {
    await openFinance("super_admin", "/finance?tab=rules", (f) => {
      f.finance.rules = financeRules({
        confirmation: { ...CONFIRMATION, requestedBy: "staff-super_admin" },
      });
    });
    expect(await screen.findByText(/waiting for approval/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("issues an invoice with an extra charge, after the place of supply is picked", async () => {
    const { user, finance } = await openFinance("finance", "/finance?tab=invoices", (f) => {
      f.finance.invoiceQueue = [invoiceQueueRow({ hasGstin: false })];
      f.finance.preview = invoicePreview({ placeCode: null });
    });
    await user.click(await screen.findByRole("button", { name: /Prepare invoice/ }));
    const draft = await screen.findByRole("region", { name: "Invoice for TB-BK-000001" });
    const issue = await within(draft).findByRole("button", { name: "Issue invoice" });
    expect(issue).toBeDisabled();
    await user.type(within(draft).getByLabelText("Amount (₹)"), "1,250.50");
    await user.type(within(draft).getByLabelText("What for"), "4 hours at the drop");
    await user.click(within(draft).getByRole("button", { name: "Add line" }));
    expect(await within(draft).findByText("₹1,250.50")).toBeInTheDocument();
    await user.selectOptions(await within(draft).findByLabelText("Place of supply"), "33");
    await waitFor(() => expect(issue).toBeEnabled());
    await user.click(issue);
    await waitFor(() =>
      expect(finance.writes).toEqual([
        {
          name: "issueInvoice",
          args: [
            "booking-1",
            [{ kind: "detention", description: "4 hours at the drop", amountPaise: 125_050 }],
            "33",
          ],
        },
      ]),
    );
  });

  it("asks for a reason to credit, and leaves the approval to someone else", async () => {
    const { user, finance } = await openFinance("finance", "/finance?tab=invoices", (f) => {
      f.finance.invoices = [
        invoiceRow(),
        invoiceRow({
          id: "cn-1",
          kind: "credit_note",
          number: null,
          status: "draft",
          originalNumber: "TB/26-27/00009",
          requestedBy: "staff-finance",
        }),
      ];
    });
    await user.click(await screen.findByRole("button", { name: "Credit TB/26-27/00001" }));
    expect(screen.queryByRole("button", { name: /Approve credit/ })).not.toBeInTheDocument();
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Request credit note" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Give a reason");
    await user.type(within(dialog).getByLabelText(/Reason/), "Two cartons short");
    await user.click(within(dialog).getByRole("button", { name: "Request credit note" }));
    await waitFor(() =>
      expect(finance.writes).toEqual([
        { name: "requestCreditNote", args: ["inv-1", null, "Two cartons short"] },
      ]),
    );
  });

  it("splits a payment over invoices, oldest first, with the TDS kept back", async () => {
    const { user, finance } = await openFinance("finance", "/finance?tab=receivables");
    const ageing = await screen.findByRole("region", { name: "What shippers owe" });
    expect(await within(ageing).findByText("₹36,250.00")).toBeInTheDocument();
    await user.click(within(ageing).getByRole("button", { name: "Chennai Mills" }));
    await user.click(await screen.findByRole("button", { name: "Record payment" }));
    const form = await screen.findByRole("form", { name: "Record payment" });
    await user.type(within(form).getByLabelText("Amount received (₹)"), "20000");
    await user.type(within(form).getByLabelText("UTR or reference"), "UTR123456");
    await user.type(within(form).getByLabelText("TDS kept back on TB/26-27/00009"), "200");
    await user.click(within(form).getByRole("button", { name: "Oldest first" }));
    expect(within(form).getByLabelText("Amount for TB/26-27/00009")).toHaveValue("9800.00");
    expect(within(form).getByLabelText("Amount for TB/26-27/00001")).toHaveValue("10200.00");
    await user.click(within(form).getByRole("button", { name: "Save payment" }));
    await waitFor(() => expect(finance.writes[0]?.name).toBe("recordPayment"));
    expect(finance.writes[0]?.args[0]).toMatchObject({
      reference: "UTR123456",
      amountPaise: 2_000_000,
      allocations: [
        { invoiceId: "inv-9", amountPaise: 980_000, tdsPaise: 20_000 },
        { invoiceId: "inv-1", amountPaise: 1_020_000, tdsPaise: 0 },
      ],
    });
  });

  it("prepares a payout for the ticked loads, and stops one without a bank account", async () => {
    const { user, finance } = await openFinance("finance", "/finance?tab=payouts", (fake) => {
      fake.finance.payables = [
        transporterDue(),
        transporterDue({
          transporterId: "transporter-2",
          transporter: "No Bank Lines",
          blocked: "No approved bank account",
          payables: [],
        }),
      ];
    });
    expect(await screen.findByLabelText("Pay No Bank Lines")).toBeDisabled();
    await user.click(screen.getByLabelText("Pay Kumar Roadways"));
    const prepare = await screen.findByRole("button", { name: "Prepare payouts" });
    await waitFor(() => expect(prepare).toBeEnabled());
    await user.click(prepare);
    await waitFor(() => expect(finance.writes[0]?.name).toBe("preparePayouts"));
    expect(finance.writes[0]?.args[1]).toEqual(["payable-1"]);
  });

  it("keeps payouts that were already in a bank file out of the next one", async () => {
    const { user, finance } = await openFinance("super_admin", "/finance?tab=payouts", (fake) => {
      fake.finance.payouts = [
        payoutRow({ status: "approved" }),
        payoutRow({
          id: "payout-2",
          ref: "TB-PO-000002",
          status: "approved",
          fileAt: "2026-12-16T06:00:00Z",
        }),
      ];
    });
    await user.click(await screen.findByRole("button", { name: "Bank file (1)" }));
    await waitFor(() => expect(finance.writes[0]?.name).toBe("payoutFile"));
    expect(finance.writes[0]?.args[1]).toEqual(["payout-1"]);
  });

  it("reads pasted UTRs and reports the lines it cannot read", () => {
    expect(
      parseUtrs("TB-PO-000001\tHDFCR1\nTB-PO-000009 X1\nTB-PO-000002, SBIN2\n", [
        "TB-PO-000001",
        "TB-PO-000002",
      ]),
    ).toEqual({
      found: [
        { ref: "TB-PO-000001", utr: "HDFCR1" },
        { ref: "TB-PO-000002", utr: "SBIN2" },
      ],
      bad: ["TB-PO-000009 X1"],
    });
  });

  it("opens on what needs finance today", async () => {
    await openFinance("finance", "/finance");
    expect(await screen.findByRole("link", { name: /To invoice\s*3/ })).toHaveTextContent(
      "1 past the 24-hour target",
    );
  });

  it("asks a second person to lock a month, and stops when a check fails", async () => {
    const { user, finance } = await openFinance("finance", "/finance?tab=month");
    await user.click(await screen.findByRole("button", { name: "Ask to lock the month" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox"), "All checked");
    await user.click(within(dialog).getByRole("button", { name: "Ask for approval" }));
    await waitFor(() => expect(finance.writes[0]?.name).toBe("requestMonthLock"));
    expect(finance.writes[0]?.args[2]).toBe("All checked");
  });

  it("does not offer the lock while a blocking check is open", async () => {
    await openFinance("finance", "/finance?tab=month", (fake) => {
      fake.finance.monthEnd.checks = fake.finance.monthEnd.checks.map((c) => ({ ...c, count: 1 }));
    });
    expect(await screen.findByRole("button", { name: "Ask to lock the month" })).toBeDisabled();
    expect(screen.getByText("Fix first")).toBeInTheDocument();
  });

  it("adds up margins by lane, best first", () => {
    const row = (lane: string, marginPaise: number): MarginRow => ({
      bookingId: `${lane}${marginPaise}`,
      ref: "",
      status: "settled",
      postedOn: "2026-11-05",
      shipper: "",
      transporter: null,
      lane,
      incomePaise: 1_000,
      costPaise: 1_000 - marginPaise,
      marginPaise,
    });
    const rows = [row("A to B", 100), row("C to D", 250), row("A to B", 100)];
    expect(groupMargins(rows, "lane").map((g) => [g.name, g.count, g.marginPaise])).toEqual([
      ["C to D", 1, 250],
      ["A to B", 2, 200],
    ]);
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("shows fare, cost and margin on a booking, only to finance roles", async () => {
    await openFinance("finance", "/bookings/booking-1");
    const panel = await screen.findByRole("region", { name: "Money" });
    expect(panel).toHaveTextContent("₹5,000 (20.0%) · expected");
    expect(panel).toHaveTextContent("Balance ₹6,000");
  });
});

describe("refunds and bank transfers from the portal", () => {
  it("approves a wallet refund with a reason", async () => {
    const { user, finance } = await openFinance("finance", "/finance?tab=customer", (fake) => {
      fake.finance.refunds = [refundRow()];
    });
    await user.click(await screen.findByRole("button", { name: "Approve: TB-RF-000001" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason/), "Wallet balance checked");
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(finance.writes[0]?.name).toBe("decideRefund"));
    expect(finance.writes[0]?.args).toEqual(["refund-1", true, "Wallet balance checked"]);
  });

  it("lets someone other than the approver record the UTR", async () => {
    const { user, finance } = await openFinance("finance", "/finance?tab=customer", (fake) => {
      fake.finance.refunds = [
        refundRow({ status: "approved", decidedBy: "Ravi" }),
        refundRow({
          id: "refund-2",
          ref: "TB-RF-000002",
          status: "approved",
          decidedBy: "Asha",
          decidedByMe: true,
        }),
      ];
    });
    expect(await screen.findByText(/By Asha \(you\)/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Paid: TB-RF-000002" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Paid: TB-RF-000001" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("UTR"), "HDFCN52026122200001");
    await user.click(within(dialog).getByRole("button", { name: "Save UTR" }));
    await waitFor(() => expect(finance.writes[0]?.name).toBe("markRefundPaid"));
    expect(finance.writes[0]?.args[0]).toBe("refund-1");
    expect(finance.writes[0]?.args[1]).toBe("HDFCN52026122200001");
  });

  it("gives an unmatched bank transfer to the customer who sent it", async () => {
    const { user, finance } = await openFinance("finance", "/finance?tab=customer", (fake) => {
      fake.finance.bankCredits = [
        bankCreditRow(),
        bankCreditRow({
          id: "credit-2",
          ref: "TB-BC-000002",
          status: "matched",
          shipper: "Chennai Mills",
          receipt: "TB-RC-000007",
        }),
      ];
    });
    expect(await screen.findByText(/Chennai Mills · TB-RC-000007/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Give to a customer: TB-BC-000002" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Give to a customer: TB-BC-000001" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "Chennai Mills" }));
    await user.click(within(dialog).getByRole("button", { name: "Give to Chennai Mills" }));
    await waitFor(() => expect(finance.writes[0]?.name).toBe("assignBankCredit"));
    expect(finance.writes[0]?.args).toEqual(["credit-1", "shipper-1"]);
  });

  it("shows ops managers the queue without approve or send-back", async () => {
    await openFinance("ops_manager", "/finance?tab=customer", (fake) => {
      fake.finance.refunds = [refundRow()];
      fake.finance.bankCredits = [bankCreditRow()];
    });
    expect(await screen.findByText("TB-RF-000001")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve: TB-RF-000001" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Send back: TB-BC-000001" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Give to a customer: TB-BC-000001" }),
    ).toBeInTheDocument();
  });
});
