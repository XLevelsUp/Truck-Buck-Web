import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import type { ConsoleApi } from "@/data/console-api";
import { formatDue, isoToIstLocal, istLocalToIso } from "@/lib/format";
import { createFakeApi, membership } from "@/test/fixtures";

import { AppProviders } from "./providers";
import { createRoutes } from "./router";

function renderApp(path: string, role: StaffRole, api: ConsoleApi) {
  const auth = new MockAuthProvider([membership(role)]);
  const router = createMemoryRouter(createRoutes(), { initialEntries: [path] });
  render(
    <AppProviders authProvider={auth} api={api}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { router };
}

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Email"), "asha@truckbuck.test");
  await user.type(screen.getByLabelText("Password"), "correct-horse");
  await user.click(screen.getByRole("button", { name: "Sign in with password" }));
}

/** Keyboard only: fill the desk for the fake repeat shipper, Erode to Chennai. */
async function fillRepeatBooking(user: ReturnType<typeof userEvent.setup>) {
  const phone = await screen.findByLabelText("Caller's mobile");
  await waitFor(() => expect(phone).toHaveFocus());
  await user.keyboard("9876500001");
  await screen.findByRole("link", { name: "Om Steel Works" });

  await user.click(screen.getByRole("combobox", { name: "Pickup" }));
  await user.keyboard("Erode");
  await screen.findByRole("option", { name: /Factory: SIPCOT/ });
  await user.keyboard("{Enter}");
  await user.click(screen.getByRole("combobox", { name: "Drop" }));
  await user.keyboard("Chen");
  await screen.findByRole("option", { name: /Chennai/ });
  await user.keyboard("{Enter}");
  await user.selectOptions(screen.getByLabelText("Truck"), "truck-22ft");
  await screen.findByText("TB-QT-000001");
}

describe("desk formats", () => {
  it("reads datetime-local values as IST", () => {
    expect(istLocalToIso("2026-12-06T09:00")).toBe("2026-12-06T03:30:00.000Z");
    expect(isoToIstLocal("2026-12-06T03:30:00.000Z")).toBe("2026-12-06T09:00");
    expect(istLocalToIso("")).toBeNull();
  });

  it("says how far a deadline is", () => {
    const now = new Date("2026-12-05T10:00:00Z");
    expect(formatDue("2026-12-05T10:12:00Z", now)).toEqual({
      text: "due in 12 min",
      overdue: false,
    });
    expect(formatDue("2026-12-05T09:56:00Z", now)).toEqual({
      text: "4 min overdue",
      overdue: true,
    });
    // A day or more late reads in days: 6 d 7 h, not 151 h.
    expect(formatDue("2026-11-29T03:00:00Z", now).text).toBe("6 d 7 h overdue");
  });
});

describe("phase 4 booking desk", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("shows the team queue with the overdue first contact and lets an agent take it", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/enquiries", "shipper_agent", fake.api);
    await signIn(user);

    expect(await screen.findByText("Nothing assigned to you.")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Team queue" }));
    const row = (await screen.findByText("TB-EN-000001")).closest("tr")!;
    expect(within(row).getByText(/overdue/)).toBeInTheDocument();
    expect(screen.getByText("1 past the first-contact deadline")).toBeInTheDocument();

    await user.click(within(row).getByRole("button", { name: "Take" }));
    await waitFor(() => expect(fake.desk.claims).toEqual([{ id: "enq-1", claim: true }]));
    expect(within(row).getByRole("link", { name: "Book" })).toHaveAttribute(
      "href",
      "/bookings/new?enquiry=enq-1",
    );
  });

  it("books a repeat shipper with the keyboard: phone, saved address, place, truck, Ctrl+Enter", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    const { router } = renderApp("/bookings/new", "shipper_agent", fake.api);
    await signIn(user);

    await fillRepeatBooking(user);
    expect(screen.getByLabelText("Fare per truck (₹, before GST)")).toHaveValue("20000");
    // No customer credit: the shipper's old 15-day terms are neither shown nor sent.
    expect(screen.queryByLabelText("Payment terms (days)")).not.toBeInTheDocument();
    // The agent sees the same figure the caller sees on the website.
    expect(screen.getByTestId("website-rate")).toHaveTextContent("₹21,000 with GST");

    await user.click(screen.getByLabelText("Call recording reference"));
    await user.keyboard("REC-77");
    await user.keyboard("{Control>}{Enter}{/Control}");

    await waitFor(() => expect(router.state.location.pathname).toBe("/bookings/booking-new-1"));
    const draft = fake.desk.bookings[0]!;
    expect(draft).toMatchObject({
      shipperId: "shipper-1",
      quoteId: "quote-1",
      truckTypeSlug: "truck-22ft",
      farePaise: 2_000_000,
      paymentTermsDays: 0,
      quantity: 1,
      confirmedVia: "call",
      confirmationRef: "REC-77",
    });
    expect(draft.pickup).toMatchObject({ addressId: "addr-1", city: "Erode" });
    expect(draft.drop).toMatchObject({ city: "Chennai" });
  });

  it("finds a served city by its old name, listed once", async () => {
    const user = userEvent.setup();
    renderApp("/bookings/new", "shipper_agent", createFakeApi().api);
    await signIn(user);
    const pickup = await screen.findByRole("combobox", { name: "Pickup" });
    await user.click(pickup);
    await user.keyboard("bangalore");
    await user.click(await screen.findByRole("option", { name: /Bengaluru/ }));
    await waitFor(() => expect(pickup).toHaveValue("Bengaluru, Karnataka"));

    const drop = screen.getByRole("combobox", { name: "Drop" });
    await user.click(drop);
    await user.keyboard("Beng");
    // The address search returns the city too; findBy fails if it shows twice.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(await screen.findByRole("option", { name: /Bengaluru/ })).toBeInTheDocument();
  });

  it("books a new caller: asks the name and creates the shipper on confirm", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    const { router } = renderApp("/bookings/new", "shipper_agent", fake.api);
    await signIn(user);

    const phone = await screen.findByLabelText("Caller's mobile");
    await waitFor(() => expect(phone).toHaveFocus());
    await user.keyboard("9123456780");
    const name = await screen.findByLabelText("New shipper: name");

    await user.click(screen.getByRole("combobox", { name: "Pickup" }));
    await user.keyboard("Chen");
    await screen.findByRole("option", { name: /Chennai/ });
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("combobox", { name: "Drop" }));
    await user.keyboard("Chen");
    await screen.findByRole("option", { name: /Chennai/ });
    await user.keyboard("{Enter}");
    await user.selectOptions(screen.getByLabelText("Truck"), "truck-22ft");
    await screen.findByText("TB-QT-000001");
    await user.type(screen.getByLabelText("Call recording reference"), "REC-90");

    // No name yet: confirm asks for it and creates nothing.
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("Enter the shipper's name")).toBeInTheDocument();
    expect(fake.quickCreates).toHaveLength(0);

    await user.type(name, "Lakshmi Traders");
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/bookings/booking-new-1"));
    // City defaults to the pickup city.
    expect(fake.quickCreates).toEqual([
      { name: "Lakshmi Traders", phone: "9123456780", city: "Chennai" },
    ]);
    expect(fake.desk.bookings[0]).toMatchObject({
      shipperId: "shipper-1",
      confirmationRef: "REC-90",
    });
  });

  it("will not confirm a fare below the agent's limit without an approval", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/bookings/new", "shipper_agent", fake.api);
    await signIn(user);
    await fillRepeatBooking(user);

    const fare = screen.getByLabelText("Fare per truck (₹, before GST)");
    await user.clear(fare);
    await user.type(fare, "18000");
    expect(
      await screen.findByText(/below your limit. A team lead must approve it/),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText("Call recording reference"), "REC-78");
    await user.click(screen.getByRole("button", { name: /Confirm booking/ }));
    expect(await screen.findByText(/Below your limit \(₹19,000\)/)).toBeInTheDocument();
    expect(fake.desk.bookings).toHaveLength(0);

    await user.type(screen.getByLabelText("Why this fare?"), "Repeat lane, regular shipper");
    await user.click(screen.getByRole("button", { name: "Request approval" }));
    await waitFor(() =>
      expect(fake.desk.approvals).toEqual([
        { quoteId: "quote-1", farePaise: 1_800_000, reason: "Repeat lane, regular shipper" },
      ]),
    );
    expect(
      await screen.findByText(/Waiting for a team lead to approve ₹18,000/),
    ).toBeInTheDocument();
  });

  it("sends the quote as a PDF with a queued WhatsApp message", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/bookings/new", "shipper_agent", fake.api);
    await signIn(user);
    await fillRepeatBooking(user);

    await user.click(screen.getByRole("button", { name: /Send quote/ }));
    await waitFor(() =>
      expect(fake.desk.sent).toEqual([{ quoteId: "quote-1", farePaise: 2_000_000 }]),
    );
  });

  it("lets a team lead approve a fare request", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    await fake.api.requestFareApproval("quote-1", 1_800_000, "Repeat lane");
    renderApp("/bookings/approvals", "team_lead", fake.api);
    await signIn(user);

    const row = (await screen.findByText("TB-QT-000001")).closest("tr")!;
    expect(within(row).getByText("₹18,000")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(fake.desk.approvalStatus).toBe("approved"));
  });

  it("hides fare approvals from shipper agents", async () => {
    const user = userEvent.setup();
    renderApp("/bookings/approvals", "shipper_agent", createFakeApi().api);
    await signIn(user);
    expect(await screen.findByText("Not available for your role")).toBeInTheDocument();
  });

  it("shows the booking timeline and cancels with a reason and a charge", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    await fake.api.transitionBooking("booking-1", "confirmed");
    renderApp("/bookings/booking-1", "shipper_agent", fake.api);
    await signIn(user);

    expect(await screen.findByText("Booking created (confirmed)")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Book again" })).toHaveAttribute(
      "href",
      "/bookings/new?from=booking-1",
    );
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Shipper postponed the order" }));
    const charge = within(dialog).getByLabelText("Cancellation charge (₹)");
    await user.clear(charge);
    await user.type(charge, "1500");
    await user.click(within(dialog).getByRole("button", { name: "Cancel booking" }));
    await waitFor(() =>
      expect(fake.desk.cancels).toEqual([
        { id: "booking-1", reason: "Shipper postponed the order", chargePaise: 150_000 },
      ]),
    );
  });

  it("shows live bookings on the board with SLA colours", async () => {
    const user = userEvent.setup();
    renderApp("/bookings/board", "shipper_agent", createFakeApi().api);
    await signIn(user);
    const card = await screen.findByRole("link", { name: /TB-BK-000001/ });
    expect(within(card).getByText(/SLA .*overdue/)).toBeInTheDocument();
    expect(card.className).toContain("border-l-danger");
  });
});
