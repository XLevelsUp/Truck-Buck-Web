import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { READY, renderPortal } from "@/test/render";

describe("help", () => {
  it("shows a customer the booking guide only, linked from every page", async () => {
    const { user } = renderPortal("/bookings", READY);
    await user.click(await screen.findByRole("link", { name: "Help, or report a problem" }));
    expect(await screen.findByRole("heading", { name: "Booking trucks" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Truck owners" })).not.toBeInTheDocument();
  });

  it("sends a problem with the page it was on", async () => {
    const { user, state } = renderPortal("/bookings", READY);
    await user.click(await screen.findByRole("link", { name: "Help, or report a problem" }));
    await user.type(await screen.findByLabelText(/What went wrong/), "The list does not load");
    await user.click(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByText(/we have your report/i)).toBeInTheDocument();
    await waitFor(() =>
      expect(state.problems).toEqual([{ message: "The list does not load", page: "/bookings" }]),
    );
  });

  it("does not offer the report form signed out", async () => {
    renderPortal("/help");
    expect(await screen.findByRole("heading", { name: "Truck owners" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send report" })).not.toBeInTheDocument();
  });
});
