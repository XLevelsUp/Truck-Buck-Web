import { act, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { BookingInput } from "@/lib/api";
import { createFakeApi } from "@/lib/fake-api";
import { istDate } from "@/lib/format";
import { READY, renderPortal } from "@/test/render";

const TRIP: BookingInput = {
  pickup_date: istDate(2),
  pickup_slot: "morning",
  pickup_address: "12 Mill Road, Peelamedu",
  drop_address: "4 Depot Street, Guindy",
  material: "Cotton bales",
  weight_tonnes: 3.5,
  payment_option: "after_loading",
  contact_name: "Ravi",
  contact_phone: "+919800000005",
};

/** A shipper with one booking already requested. */
async function withBooking() {
  const seed = createFakeApi(READY);
  await seed.api.createBooking({ from: "coimbatore", to: "chennai", truck: "truck-22ft" }, TRIP);
  return { ...READY, bookings: seed.state.bookings };
}

describe("my bookings", () => {
  it("is empty at first, with a way to book", async () => {
    renderPortal("/bookings", READY);
    expect(await screen.findByText("No bookings yet")).toBeInTheDocument();
    // One in the menu, one in the empty list.
    expect(screen.getAllByRole("link", { name: "Book a truck" })).toHaveLength(2);
  });

  it("lists bookings and books one again with the same trip", async () => {
    const { user, router } = renderPortal("/bookings", await withBooking());
    expect(await screen.findByRole("link", { name: "Coimbatore → Chennai" })).toBeInTheDocument();
    expect(screen.getByText("Waiting for your agent")).toBeInTheDocument();
    expect(screen.getByText(/sample price/)).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Book again" }));
    await screen.findByRole("heading", { name: "Book this trip again" });
    expect(router.state.location.search).toBe("?again=TB-BK-000101");
    await waitFor(() =>
      expect(screen.getByLabelText(/Pickup address/)).toHaveValue(TRIP.pickup_address),
    );
    expect(screen.getByLabelText(/Pickup city/)).toHaveValue("Coimbatore");
    expect(screen.getByLabelText(/What are you sending/)).toHaveValue("Cotton bales");
    expect(screen.getByLabelText(/Weight/)).toHaveValue("3.5");
    expect(screen.getByLabelText(/Contact at pickup/)).toHaveValue("Ravi");
    // A new date, never the old one.
    expect(screen.getByLabelText(/^Date/)).toHaveValue(istDate(1));
  });

  it("cancels free while the request waits, with a reason", async () => {
    const { user, state } = renderPortal("/bookings/TB-BK-000101", await withBooking());
    await screen.findByText("Waiting for your agent");
    await user.click(await screen.findByRole("button", { name: "Cancel this request" }));
    expect(screen.getByText(/Cancelling now is free/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    expect(await screen.findByText("Tell us why you are cancelling")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Why are you cancelling/), "Plans changed");
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    expect(await screen.findByRole("heading", { name: "Cancelled" })).toBeInTheDocument();
    expect(state.bookings[0]).toMatchObject({ status: "cancelled", cancellation_charge_paise: 0 });
    expect(screen.queryByRole("button", { name: "Cancel this request" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Call us" })).not.toBeInTheDocument();
  });

  it("lets the customer accept the assigned truck within 30 minutes", async () => {
    const seed = await withBooking();
    const fake = renderPortal("/bookings/TB-BK-000101", seed);
    act(() => fake.assignTruck("TB-BK-000101", 25));
    await fake.router.navigate("/bookings");
    await fake.router.navigate("/bookings/TB-BK-000101");
    expect(await screen.findByText("TN 38 AB 1234")).toBeInTheDocument();
    expect(screen.getByText(/25 min/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel this request" })).not.toBeInTheDocument();
    await fake.user.click(screen.getByRole("button", { name: "This truck is fine" }));
    expect(await screen.findByText(/You confirmed this truck/)).toBeInTheDocument();
    expect(fake.state.bookings[0]!.truck_check?.answer).toBe("confirmed");
  });

  it("asks why when the customer wants another truck", async () => {
    const fake = renderPortal("/bookings", await withBooking());
    fake.assignTruck("TB-BK-000101", 10);
    await fake.router.navigate("/bookings/TB-BK-000101");
    await fake.user.click(await screen.findByRole("button", { name: "Ask for a change" }));
    await fake.user.click(screen.getByRole("button", { name: "Send to my agent" }));
    expect(await screen.findByText("Tell us what is wrong with the truck")).toBeInTheDocument();
    await fake.user.type(screen.getByLabelText(/What should change/), "Need a closed body truck");
    await fake.user.click(screen.getByRole("button", { name: "Send to my agent" }));
    expect(await screen.findByText(/You asked for a change/)).toBeInTheDocument();
    expect(fake.state.bookings[0]!.truck_check?.answer).toBe("change_requested");
  });

  it("closes the truck check when time is up", async () => {
    const fake = renderPortal("/bookings", await withBooking());
    fake.assignTruck("TB-BK-000101", 0);
    await fake.router.navigate("/bookings/TB-BK-000101");
    expect(await screen.findByText(/time to check the truck has passed/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "This truck is fine" })).not.toBeInTheDocument();
  });

  it("shows another company's booking as not found", async () => {
    renderPortal("/bookings/TB-BK-999999", READY);
    expect(await screen.findByRole("heading", { name: "Booking not found" })).toBeInTheDocument();
  });
});
