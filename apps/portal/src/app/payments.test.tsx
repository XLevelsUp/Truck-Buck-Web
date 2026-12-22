import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BookingInput } from "@/lib/api";
import { createFakeApi, type FakeState } from "@/lib/fake-api";
import { istDate, toPaise } from "@/lib/format";
import { READY, renderPortal } from "@/test/render";

const LOAD: BookingInput = {
  pickup_date: istDate(2),
  pickup_slot: "morning",
  pickup_address: "12 Mill Road, Peelamedu",
  drop_address: "4 Depot Street, Guindy",
  material: "Cotton bales",
  weight_tonnes: 3.5,
  payment_option: "after_loading",
};
const REF = "TB-BK-000101";

const as = (role: string): Partial<FakeState> => ({
  ...READY,
  company: { ...READY.company!, role },
});

async function withBooking(role = "owner") {
  const seed = createFakeApi(READY);
  await seed.api.createBooking({ from: "coimbatore", to: "chennai", truck: "lcv-14ft" }, LOAD);
  return { ...as(role), bookings: seed.state.bookings };
}

let open: { mockRestore: () => void };
beforeEach(() => {
  open = vi.spyOn(window, "open").mockImplementation(() => null);
});
afterEach(() => open.mockRestore());

describe("who sees what", () => {
  it("shows owners booking, payments and team", async () => {
    renderPortal("/bookings", as("owner"));
    const nav = await screen.findByRole("navigation", { name: "Portal" });
    await waitFor(() =>
      expect(within(nav).getByRole("link", { name: "Team" })).toBeInTheDocument(),
    );
    expect(within(nav).getByRole("link", { name: "Payments" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Book a truck" })).toBeInTheDocument();
  });

  it("keeps money away from bookers", async () => {
    const { router } = renderPortal("/payments", as("booker"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/book"));
    const nav = screen.getByRole("navigation", { name: "Portal" });
    expect(within(nav).queryByRole("link", { name: "Payments" })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Team" })).not.toBeInTheDocument();
  });

  it("keeps booking away from accounts users", async () => {
    const { router } = renderPortal("/book", await withBooking("accounts"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/payments"));
    const nav = screen.getByRole("navigation", { name: "Portal" });
    expect(within(nav).queryByRole("link", { name: "Book a truck" })).not.toBeInTheDocument();

    await router.navigate(`/bookings/${REF}`);
    await screen.findByRole("heading", { name: "Payment" });
    expect(screen.queryByRole("link", { name: "Book again" })).not.toBeInTheDocument();
  });

  it("hides the payment section from bookers on a booking", async () => {
    renderPortal(`/bookings/${REF}`, await withBooking("booker"));
    await screen.findByRole("heading", { name: "Trip details" });
    expect(screen.queryByRole("heading", { name: "Payment" })).not.toBeInTheDocument();
  });
});

describe("paying", () => {
  it("pays ticked invoices online in test mode and opens the PDF", async () => {
    const fake = renderPortal("/bookings", await withBooking());
    const invoice = fake.issueInvoice(REF, 1_942_500);
    await fake.router.navigate("/payments");
    const list = await screen.findByRole("list", { name: "Invoices" });
    expect(within(list).getByText("Due")).toBeInTheDocument();

    await fake.user.click(within(list).getByRole("button", { name: "PDF" }));
    await waitFor(() => expect(fake.state.openedInvoices).toEqual([invoice.id]));

    expect(screen.getByRole("button", { name: "Tick invoices to pay" })).toBeDisabled();
    await fake.user.click(screen.getByRole("checkbox", { name: `Pay ${invoice.number}` }));
    await fake.user.click(screen.getByRole("button", { name: "Pay ₹19,425 online" }));
    const checkout = await screen.findByRole("generic", { name: "Payment" });
    expect(within(checkout).getByText("Test payment")).toBeInTheDocument();
    await fake.user.click(within(checkout).getByRole("button", { name: "Pay (test)" }));
    expect(await within(checkout).findByText(/Paid\. Receipt TB-RC-000001/)).toBeInTheDocument();
    await waitFor(() => expect(within(list).getByText("Paid")).toBeInTheDocument());
    expect(fake.state.money.invoices[0]?.outstanding_paise).toBe(0);
  });

  it("takes no money when the test payment is declined", async () => {
    const fake = renderPortal("/bookings", await withBooking());
    const invoice = fake.issueInvoice(REF, 500_000);
    await fake.router.navigate("/payments");
    await fake.user.click(await screen.findByRole("checkbox", { name: `Pay ${invoice.number}` }));
    await fake.user.click(screen.getByRole("button", { name: "Pay ₹5,000 online" }));
    await fake.user.click(await screen.findByRole("button", { name: "Decline (test)" }));
    expect(
      await screen.findByText(/did not go through: Test payment declined/),
    ).toBeInTheDocument();
    expect(fake.state.money.payments).toHaveLength(0);
  });

  it("pays a booking's advance, then sets it against the invoice", async () => {
    const fake = renderPortal("/bookings", await withBooking());
    fake.assignTruck(REF, 0);
    await fake.router.navigate(`/bookings/${REF}`);
    // 18,500 + 5% GST = 19,425; 90% advance = 17,483 (rounded to the paisa).
    await fake.user.click(await screen.findByRole("button", { name: "Pay advance ₹17,482.50" }));
    await fake.user.click(await screen.findByRole("button", { name: "Pay (test)" }));
    await screen.findByText(/Paid\. Receipt/);
    expect(fake.state.money.advances[REF]).toBe(1_748_250);

    fake.issueInvoice(REF, 1_942_500);
    await fake.router.navigate("/payments");
    const list = await screen.findByRole("list", { name: "Invoices" });
    expect(within(list).getByText("Part paid")).toBeInTheDocument();
    expect(within(list).getByText("₹1,942.50 left")).toBeInTheDocument();
  });

  it("tops up the wallet, uses it for dues and asks for a refund of the rest", async () => {
    const fake = renderPortal("/bookings", await withBooking());
    fake.issueInvoice(REF, 300_000);
    await fake.router.navigate("/payments");

    await fake.user.type(await screen.findByLabelText("Amount (₹)"), "50");
    await fake.user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Enter between ₹100 and ₹10,00,000")).toBeInTheDocument();
    await fake.user.clear(screen.getByLabelText("Amount (₹)"));
    await fake.user.type(screen.getByLabelText("Amount (₹)"), "10,000");
    await fake.user.click(screen.getByRole("button", { name: "Continue" }));
    await fake.user.click(await screen.findByRole("button", { name: "Pay ₹10,000 online" }));
    await fake.user.click(await screen.findByRole("button", { name: "Pay (test)" }));
    await screen.findByText(/Paid\. Receipt/);
    expect(fake.state.money.wallet).toBe(1_000_000);

    await fake.user.click(await screen.findByRole("button", { name: "Use wallet for dues" }));
    expect(await screen.findByText(/₹3,000 from your wallet/)).toBeInTheDocument();
    expect(fake.state.money.wallet).toBe(700_000);

    await fake.user.click(screen.getByRole("button", { name: "Ask for a refund" }));
    const form = screen.getByRole("form", { name: "Refund request" });
    await fake.user.type(within(form).getByLabelText("Amount (₹)"), "7000");
    await fake.user.type(within(form).getByLabelText("Account holder"), "Asha Textiles");
    await fake.user.type(within(form).getByLabelText("Bank account number"), "12345678901");
    await fake.user.type(within(form).getByLabelText("IFSC"), "hdfc0001234");
    await fake.user.click(within(form).getByRole("button", { name: "Request refund" }));
    expect(await screen.findByText(/Refund TB-RF-\d+ requested/)).toBeInTheDocument();
    const refunds = screen.getByRole("list", { name: "Refund requests" });
    expect(within(refunds).getByText(/To XXXX8901 \(HDFC0001234\)/)).toBeInTheDocument();
    expect(fake.state.money.wallet).toBe(0);

    await fake.user.click(within(refunds).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(fake.state.money.wallet).toBe(700_000));
  });

  it("shows the sample bank account and matches a test transfer", async () => {
    const fake = renderPortal("/payments", as("accounts"));
    await fake.user.click(await screen.findByRole("button", { name: "Show my account number" }));
    expect(await screen.findByText("TBSAMPLE00000001")).toBeInTheDocument();
    expect(screen.getByText(/Do not send real money/)).toBeInTheDocument();
    await fake.user.type(screen.getByLabelText("Test transfer amount (₹)"), "2500");
    await fake.user.click(screen.getByRole("button", { name: "Send test transfer" }));
    expect(await screen.findByText("Test transfer received and matched.")).toBeInTheDocument();
    expect(fake.state.money.wallet).toBe(250_000);
  });

  it("says when online payment is off", async () => {
    const fake = renderPortal("/bookings", await withBooking());
    fake.state.money.online = { enabled: false, test_mode: false };
    fake.issueInvoice(REF, 100_000);
    await fake.router.navigate("/payments");
    await screen.findByRole("list", { name: "Invoices" });
    expect(
      screen.queryByRole("heading", { name: "Add money to your wallet" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /online/ })).not.toBeInTheDocument();
  });
});

describe("team", () => {
  const TEAM: Partial<FakeState> = {
    ...READY,
    team: {
      members: [
        {
          id: "m1",
          name: "Asha Kumar",
          phone_masked: "+9198******01",
          role: "owner",
          is_me: true,
          since: "2026-12-01T00:00:00Z",
        },
        {
          id: "m2",
          name: "Ravi",
          phone_masked: "+9197******02",
          role: "booker",
          is_me: false,
          since: "2026-12-02T00:00:00Z",
        },
      ],
      invites: [],
      max_members: 20,
    },
  };

  it("invites by mobile number and withdraws it", async () => {
    const fake = renderPortal("/team", TEAM);
    await fake.user.type(await screen.findByLabelText("Mobile number"), "12345");
    await fake.user.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByText("Enter a 10-digit Indian mobile number")).toBeInTheDocument();
    await fake.user.clear(screen.getByLabelText("Mobile number"));
    await fake.user.type(screen.getByLabelText("Mobile number"), "98765 43210");
    await fake.user.selectOptions(screen.getByLabelText("Role"), "accounts");
    await fake.user.click(screen.getByRole("button", { name: "Send invitation" }));
    const waiting = await screen.findByRole("list", { name: "Waiting invitations" });
    expect(within(waiting).getByText("+9198******10")).toBeInTheDocument();
    expect(within(waiting).getByText("Accounts")).toBeInTheDocument();
    await fake.user.click(within(waiting).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(fake.state.team.invites).toHaveLength(0));
  });

  it("changes roles, removes people and keeps the last owner", async () => {
    const fake = renderPortal("/team", TEAM);
    await fake.user.selectOptions(await screen.findByLabelText("Role for Ravi"), "accounts");
    await waitFor(() => expect(fake.state.team.members[1]?.role).toBe("accounts"));
    await fake.user.selectOptions(screen.getByLabelText("Role for Asha Kumar"), "booker");
    expect(await screen.findByText(/needs at least one owner/)).toBeInTheDocument();
    const people = screen.getByRole("list", { name: "Team members" });
    expect(within(people).getAllByRole("button", { name: "Remove" })).toHaveLength(1);
    await fake.user.click(within(people).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(fake.state.team.members).toHaveLength(1));
  });

  it("lets an invited number join the company as its role", async () => {
    const fake = renderPortal("/book", {
      ...READY,
      company: null,
      invites: [
        {
          id: "inv-1",
          company: "Asha Textiles",
          city: "Coimbatore",
          role: "accounts",
          invited_by: "Asha Kumar",
          expires_at: "2027-01-05T00:00:00Z",
        },
      ],
    });
    await screen.findByRole("heading", { name: "You have been invited" });
    expect(fake.router.state.location.pathname).toBe("/invite");
    expect(screen.getByText(/invited you as/)).toHaveTextContent("Accounts");
    await fake.user.click(screen.getByRole("button", { name: "Join Asha Textiles" }));
    await waitFor(() => expect(fake.router.state.location.pathname).toBe("/payments"));
    expect(fake.state.company?.role).toBe("accounts");
  });

  it("goes on to company sign-up after declining", async () => {
    const fake = renderPortal("/book", {
      ...READY,
      company: null,
      invites: [
        {
          id: "inv-1",
          company: "Other Co",
          city: null,
          role: "booker",
          invited_by: "Raj",
          expires_at: "2027-01-05T00:00:00Z",
        },
      ],
    });
    await fake.user.click(await screen.findByRole("button", { name: "Decline" }));
    await waitFor(() => expect(fake.router.state.location.pathname).toBe("/company"));
  });
});

describe("amounts", () => {
  it("reads rupees typed by customers", () => {
    expect(toPaise("10,000")).toBe(1_000_000);
    expect(toPaise("₹ 250.5")).toBe(25_050);
    expect(toPaise("12.345")).toBeNull();
    expect(toPaise("abc")).toBeNull();
    expect(toPaise("")).toBeNull();
  });
});
