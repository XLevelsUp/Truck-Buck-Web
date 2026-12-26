import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BookingInput } from "@/lib/api";
import { PortalError } from "@/lib/api";
import { createFakeApi } from "@/lib/fake-api";
import { istDate } from "@/lib/format";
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

async function withBooking() {
  const seed = createFakeApi(READY);
  await seed.api.createBooking({ from: "coimbatore", to: "chennai", truck: "truck-22ft" }, LOAD);
  return { ...READY, bookings: seed.state.bookings };
}

/** The page with a truck assigned and the truck check already answered. */
async function onTrip() {
  const fake = renderPortal("/bookings", await withBooking());
  fake.assignTruck(REF, 0);
  await fake.router.navigate(`/bookings/${REF}`);
  await screen.findByRole("heading", { name: "Where is my truck?" });
  return fake;
}

let open: { mockRestore: () => void };
const openCalls = () => (window.open as unknown as { mock: { calls: unknown[][] } }).mock.calls;
beforeEach(() => {
  open = vi.spyOn(window, "open").mockImplementation(() => null);
});
afterEach(() => open.mockRestore());

describe("following a trip", () => {
  it("shows where the truck is, with milestones and no papers before loading", async () => {
    await onTrip();
    expect(screen.getByText("Near Salem bypass")).toBeInTheDocument();
    expect(screen.getByText(/Expected at drop/)).toBeInTheDocument();
    const steps = screen.getByRole("list", { name: "Trip milestones" });
    expect(within(steps).getAllByText("Not yet")).toHaveLength(4);
    const tolls = screen.getByRole("list", { name: "Toll crossings" });
    expect(within(tolls).getAllByRole("listitem")[0]).toHaveTextContent("Sample toll plaza 2");
    expect(screen.getByText(/The LR is issued when your goods are loaded/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download LR" })).not.toBeInTheDocument();
    expect(screen.queryByText("Running late")).not.toBeInTheDocument();
  });

  it("makes a tracking link to share", async () => {
    const { user } = await onTrip();
    await user.click(screen.getByRole("button", { name: "Share tracking link" }));
    expect(await screen.findByLabelText("Tracking link")).toHaveValue(
      "https://truckbuck.in/track/fake-tb-bk-000101-token",
    );
    expect(screen.getByRole("link", { name: "Send on WhatsApp" }).getAttribute("href")).toContain(
      encodeURIComponent("https://truckbuck.in/track/"),
    );
  });

  it("opens the LR and the POD once they exist", async () => {
    const fake = renderPortal("/bookings", await withBooking());
    fake.assignTruck(REF, 0);
    fake.advanceTrip(REF, "delivered");
    await fake.router.navigate(`/bookings/${REF}`);
    await fake.user.click(await screen.findByRole("button", { name: "Download LR" }));
    await waitFor(() =>
      expect(openCalls()).toContainEqual([
        "https://files.example.test/lr_pdf",
        "_blank",
        "noopener,noreferrer",
      ]),
    );
    expect(screen.getByText("TB-LR-000007")).toBeInTheDocument();
    await fake.user.click(screen.getByRole("button", { name: "POD 1" }));
    await waitFor(() => expect(fake.state.opened).toHaveLength(2));
    expect(fake.state.opened[1]).toEqual({
      ref: REF,
      document: { kind: "pod_file", id: "0b7c6a8e-1d2f-4c3b-9a8e-7f6d5c4b3a21" },
    });
    expect(screen.getByText(/Received by Store keeper/)).toBeInTheDocument();
    // Loaded: no online cancel any more.
    expect(screen.queryByRole("button", { name: /Cancel this/ })).not.toBeInTheDocument();
  });

  it("checks the e-way bill number before saving it", async () => {
    const { user, state } = await onTrip();
    await user.click(screen.getByRole("button", { name: "Add e-way bill" }));
    await user.type(screen.getByLabelText("E-way bill number"), "12345");
    await user.click(screen.getByRole("button", { name: "Save e-way bill" }));
    expect(await screen.findByText("Enter the 12-digit e-way bill number")).toBeInTheDocument();
    await user.clear(screen.getByLabelText("E-way bill number"));
    await user.type(screen.getByLabelText("E-way bill number"), "1234 5678 9012");
    await user.upload(
      screen.getByLabelText(/Copy of the e-way bill/),
      new File(["%PDF"], "ewb.pdf", { type: "application/pdf" }),
    );
    await user.click(screen.getByRole("button", { name: "Save e-way bill" }));
    expect(await screen.findByText("123456789012")).toBeInTheDocument();
    expect(state.trips[REF]!.eway_bill).toMatchObject({ number: "123456789012", has_file: true });
    await user.click(screen.getByRole("button", { name: "Open e-way bill" }));
    await waitFor(() => expect(state.opened.at(-1)?.document).toEqual({ kind: "eway_bill" }));
  });

  it("sends a help request to the agent and shows the reply deadline", async () => {
    const { user, state } = await onTrip();
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("Choose what it is about")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("What is it about?"), "pod");
    await user.type(screen.getByLabelText("Your message"), "Please send the POD copy");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText(/Sent as TB-TK-/)).toBeInTheDocument();
    expect(screen.getByText(/We will reply by/)).toBeInTheDocument();
    expect(state.trips[REF]!.help).toHaveLength(1);
  });
});

describe("cancelling after a truck is assigned", () => {
  it("shows the charge first and sends that exact figure", async () => {
    const { user, state } = await onTrip();
    await user.click(screen.getByRole("button", { name: "Cancel this booking" }));
    expect(screen.getByText("₹1,850")).toBeInTheDocument();
    expect(screen.getAllByText("Sample charge").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("radio", { name: "Our plan changed" }));
    await user.click(screen.getByRole("button", { name: "Cancel and pay ₹1,850" }));
    expect(await screen.findByRole("heading", { name: "Cancelled" })).toBeInTheDocument();
    expect(state.bookings[0]).toMatchObject({
      status: "cancelled",
      cancellation_charge_paise: 185_000,
    });
  });

  it("refuses when the charge changed and shows the new figure", async () => {
    const { user, state } = await onTrip();
    await user.click(screen.getByRole("button", { name: "Cancel this booking" }));
    state.failNext.cancelBooking = new PortalError(
      "The cancellation charge is now 462500",
      "charge_changed",
    );
    state.trips[REF]!.cancel.charge_paise = 462_500;
    await user.click(screen.getByRole("radio", { name: "Our plan changed" }));
    await user.click(screen.getByRole("button", { name: "Cancel and pay ₹1,850" }));
    expect(await screen.findByText(/charge is now/)).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Cancel and pay ₹4,625" }),
    ).toBeInTheDocument();
    expect(state.bookings[0]!.status).toBe("assigned");
  });
});
