import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PortalError } from "@/lib/api";
import { istDate } from "@/lib/format";
import { READY, renderPortal } from "@/test/render";

async function fillTrip(user: ReturnType<typeof renderPortal>["user"]) {
  await user.type(screen.getByLabelText(/Pickup address/), "12 Mill Road, Peelamedu");
  await user.type(screen.getByLabelText(/Drop address/), "4 Depot Street, Guindy");
  await user.type(screen.getByLabelText(/What are you sending/), "Cotton bales");
  await user.type(screen.getByLabelText(/Weight/), "3.5");
}

describe("booking a truck", () => {
  it("prices the trip as a sample and sends the request to an agent", async () => {
    const { user, router, state } = renderPortal(
      `/book?from=coimbatore&to=chennai&truck=truck-22ft&date=${istDate(3)}`,
      READY,
    );
    await screen.findByRole("heading", { name: "Book a truck" });
    expect(screen.getByLabelText(/^Date/)).toHaveValue(istDate(3));

    const price = await screen.findByTestId("price");
    expect(within(price).getByText("Sample price")).toBeInTheDocument();
    expect(within(price).getByText(/19,425/)).toBeInTheDocument(); // ₹18,500 + 5% GST
    expect(
      within(price).getByText(/sample price while we load our live rates/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Request booking" }));
    expect(await screen.findByText("Enter the full pickup address")).toBeInTheDocument();
    expect(state.created).toHaveLength(0);

    await fillTrip(user);
    await user.selectOptions(screen.getByLabelText(/^Time/), "afternoon");
    await user.click(screen.getByRole("radio", { name: "Pay on delivery" }));
    await user.type(screen.getAllByLabelText(/Their mobile/)[1]!, "12345");
    await user.click(screen.getByRole("button", { name: "Request booking" }));
    expect(await screen.findByText("Enter a 10-digit Indian mobile number")).toBeInTheDocument();
    await user.clear(screen.getAllByLabelText(/Their mobile/)[1]!);
    await user.click(screen.getByRole("button", { name: "Request booking" }));

    await screen.findByText(/Request sent\. Booking TB-BK-000101/);
    expect(router.state.location.pathname).toBe("/bookings/TB-BK-000101");
    expect(state.created).toEqual([
      {
        route: { from: "coimbatore", to: "chennai", truck: "truck-22ft" },
        booking: {
          pickup_date: istDate(3),
          pickup_slot: "afternoon",
          pickup_address: "12 Mill Road, Peelamedu",
          drop_address: "4 Depot Street, Guindy",
          material: "Cotton bales",
          weight_tonnes: 3.5,
          payment_option: "on_delivery",
        },
      },
    ]);
    // The browser never sends a price: the server works it out.
    expect(JSON.stringify(state.created)).not.toMatch(/paise|fare/);
    expect(screen.getByText("Waiting for your agent")).toBeInTheDocument();
    expect(screen.getByText("Priya")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Call us" })).toHaveAttribute(
      "href",
      "tel:+914400000000",
    );
    expect(screen.getByRole("link", { name: "WhatsApp us" }).getAttribute("href")).toContain(
      "https://wa.me/914400000000?text=",
    );
    expect(screen.getAllByText("Sample price").length).toBeGreaterThan(0);
  });

  it("asks for a choice before pricing and refuses the same city twice", async () => {
    const { user } = renderPortal("/book", READY);
    await screen.findByRole("heading", { name: "Book a truck" });
    expect(screen.getByText(/Choose both cities and a truck/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/Pickup city/), "chennai");
    await user.selectOptions(screen.getByLabelText(/Drop city/), "chennai");
    await user.selectOptions(screen.getByLabelText("Truck"), "mcv-20ft");
    await user.click(screen.getByRole("button", { name: "Request booking" }));
    expect(await screen.findByText("Choose a different drop city")).toBeInTheDocument();
  });

  it("shows the server's refusal next to the right field", async () => {
    const { user, state } = renderPortal("/book?from=chennai&to=bengaluru&truck=mcv-20ft", READY);
    await screen.findByTestId("price");
    await fillTrip(user);
    state.failNext.createBooking = new PortalError("That pickup time has passed", "invalid_slot");
    await user.click(screen.getByRole("button", { name: "Request booking" }));
    expect(await screen.findByText("That pickup time has passed")).toBeInTheDocument();
    state.failNext.createBooking = new PortalError(
      "You have too many requests waiting.",
      "too_many_open",
    );
    await user.click(screen.getByRole("button", { name: "Request booking" }));
    expect(await screen.findByText(/too many requests waiting/)).toBeInTheDocument();
  });

  it("shows a pricing failure instead of a price", async () => {
    const { state, user } = renderPortal("/book", READY);
    state.failNext.price = new PortalError("We cannot price this truck yet. Call us.", "no_price");
    await screen.findByRole("heading", { name: "Book a truck" });
    await user.selectOptions(screen.getByLabelText(/Pickup city/), "chennai");
    await user.selectOptions(screen.getByLabelText(/Drop city/), "bengaluru");
    await user.selectOptions(screen.getByLabelText("Truck"), "truck-22ft");
    expect(await screen.findByText(/cannot price this truck yet/)).toBeInTheDocument();
  });

  it("ignores a bad date or city in the link", async () => {
    renderPortal("/book?from=../x&date=2020-01-01", READY);
    await screen.findByRole("heading", { name: "Book a truck" });
    expect(screen.getByLabelText(/Pickup city/)).toHaveValue("");
    expect(screen.getByLabelText(/^Date/)).toHaveValue(istDate(1));
  });
});
