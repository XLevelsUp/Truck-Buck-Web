import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import type { ConsoleApi } from "@/data/console-api";
import { createFakeApi, membership } from "@/test/fixtures";

import { AppProviders } from "./providers";
import { createRoutes } from "./router";

function renderApp(path: string, role: StaffRole, api: ConsoleApi) {
  const auth = new MockAuthProvider([membership(role)]);
  const router = createMemoryRouter(createRoutes(), { initialEntries: [path] });
  return render(
    <AppProviders authProvider={auth} api={api}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Email"), "asha@truckbuck.test");
  await user.type(screen.getByLabelText("Password"), "correct-horse");
  await user.click(screen.getByRole("button", { name: "Sign in with password" }));
}

let restore: () => void;
beforeEach(() => {
  const spy = vi.spyOn(window, "open").mockImplementation(() => null);
  restore = () => spy.mockRestore();
});
afterEach(() => restore());

describe("trip papers in the console", () => {
  it("opens the LR, takes the signed copy and the e-way bill", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/trips?booking=booking-t2", "trip_agent", fake.api);
    await signIn(user);

    const panel = await screen.findByRole("region", { name: "Papers" });
    expect(await within(panel).findByText("TB-LR-000041")).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "LR PDF" }));
    await waitFor(() =>
      expect(fake.trips.paperOpens).toEqual([{ bookingId: "booking-t2", kind: "lr_pdf" }]),
    );

    await user.click(within(panel).getByRole("button", { name: "Upload signed LR" }));
    let dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Choose the scan or photo")).toBeInTheDocument();
    await user.upload(
      within(dialog).getByLabelText("Signed LR"),
      new File(["%PDF"], "lr-signed.pdf", { type: "application/pdf" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(panel).findByRole("button", { name: "Signed copy" })).toBeInTheDocument();

    await user.click(within(panel).getByRole("button", { name: "Add e-way bill" }));
    dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("E-way bill number"), "1234");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("Enter the 12-digit e-way bill number"),
    ).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText("E-way bill number"));
    await user.type(within(dialog).getByLabelText("E-way bill number"), "1234 5678 9012");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(panel).findByText("123456789012")).toBeInTheDocument();
    expect(fake.trips.uploads).toEqual([
      { bookingId: "booking-t2", folder: "lr-signed", name: "lr-signed.pdf" },
    ]);
  });

  it("creates a sample e-way bill, marks it as not valid, and cancels it with a reason", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/trips?booking=booking-t2", "trip_agent", fake.api);
    await signIn(user);
    const panel = await screen.findByRole("region", { name: "Papers" });

    await user.click(await within(panel).findByRole("button", { name: "Create e-way bill" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Sender's GSTIN (or URP)")).toHaveValue("27AAPFU0939F1ZV");
    expect(within(dialog).getByLabelText("Pickup pincode")).toHaveValue("641001");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(dialog).findByText("Enter the value of the goods")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Invoice or challan number"), "INV/22");
    await user.type(within(dialog).getByLabelText("Value of the goods (₹)"), "2,50,000");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(panel).findByText("999900000001")).toBeInTheDocument();
    expect(await within(panel).findByText("Sample, not valid on the road")).toBeInTheDocument();
    expect(fake.trips.ewayRequests[0]).toMatchObject({
      action: "create",
      details: { doc_number: "INV/22", value_paise: "25000000", goods: "Cotton bales" },
    });

    await user.click(within(panel).getByRole("button", { name: "Cancel e-way bill" }));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel e-way bill" }));
    expect(await within(dialog).findByText("Give a reason for cancelling")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Reason"), "Wrong value");
    await user.click(within(dialog).getByRole("button", { name: "Cancel e-way bill" }));
    expect(await within(panel).findByText("None yet")).toBeInTheDocument();
    expect(fake.trips.ewayRequests[1]).toMatchObject({
      action: "cancel",
      details: { reason: "Wrong value" },
    });
  });

  it("offers Issue LR only for a loaded trip without one", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    fake.trips.papers["booking-t1"] = {
      lr: null,
      canIssueLr: true,
      ewayBill: { number: null, validUntil: null, hasFile: false, at: null },
    };
    renderApp("/trips?booking=booking-t1", "trip_agent", fake.api);
    await signIn(user);
    const panel = await screen.findByRole("region", { name: "Papers" });
    await user.click(await within(panel).findByRole("button", { name: "Issue LR" }));
    expect(await within(panel).findByText("TB-LR-000042")).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Issue LR" })).not.toBeInTheDocument();
  });
});

describe("cancelling from the console", () => {
  it("starts from the standard charge the customer sees, and lets the server apply it", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    fake.desk.cancelQuotePaise = 185_000;
    await fake.api.transitionBooking("booking-1", "confirmed");
    renderApp("/bookings/booking-1", "shipper_agent", fake.api);
    await signIn(user);

    await user.click(await screen.findByRole("button", { name: "Cancel booking" }));
    const dialog = await screen.findByRole("dialog");
    const charge = within(dialog).getByLabelText("Cancellation charge (₹)");
    await waitFor(() => expect(charge).toHaveValue("1850"));
    expect(
      within(dialog).getByText(/Standard charge .*₹1850 \(sample rates\)/),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Material not ready" }));
    await user.click(within(dialog).getByRole("button", { name: "Cancel booking" }));
    await waitFor(() =>
      expect(fake.desk.cancels).toEqual([
        { id: "booking-1", reason: "Material not ready", chargePaise: null },
      ]),
    );
  });
});
