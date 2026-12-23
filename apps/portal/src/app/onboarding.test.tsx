import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PortalError } from "@/lib/api";
import { FAKE_OTP } from "@/lib/fake-api";
import { READY, renderPortal } from "@/test/render";

describe("sign in and sign up", () => {
  it("takes a new shipper from a website rate to the booking form", async () => {
    const { user, router, state } = renderPortal(
      "/book?from=chennai&to=coimbatore&truck=truck-22ft",
    );

    // Not signed in: sent to sign-in, keeping where they were going.
    await screen.findByRole("heading", { name: "Sign in to book" });
    expect(router.state.location.search).toContain(
      encodeURIComponent("/book?from=chennai&to=coimbatore&truck=truck-22ft"),
    );

    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByText("Enter a 10-digit Indian mobile number")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Mobile number/), "98000 00001");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText(/We sent a code to/);
    expect(state.otpSent).toEqual([{ phone: "+919800000001" }]);
    expect(screen.getByRole("button", { name: /Send a new code in \d+ s/ })).toBeDisabled();

    await user.type(screen.getByLabelText(/6-digit code/), "000000");
    await user.click(screen.getByRole("button", { name: "Verify and continue" }));
    expect(await screen.findByText(/expired or is wrong/)).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/6-digit code/));
    await user.type(screen.getByLabelText(/6-digit code/), FAKE_OTP);
    await user.click(screen.getByRole("button", { name: "Verify and continue" }));

    // First time: name, role and consent.
    await screen.findByRole("heading", { name: "Welcome to TruckBuck" });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Enter your full name")).toBeInTheDocument();
    expect(screen.getByText(/Tick the box/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Your name/), "Asha Kumar");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Continue" }));

    // Then the company, with an optional GSTIN that must be valid.
    await screen.findByRole("heading", { name: "Your business" });
    await user.type(screen.getByLabelText(/Company or trading name/), "Asha Textiles");
    await user.type(screen.getByLabelText(/^City/), "Coimbatore");
    await user.type(screen.getByLabelText(/GSTIN/), "33ABCDE1234F1Z0");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText(/That GSTIN is not valid/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/GSTIN/));
    await user.click(screen.getByRole("button", { name: "Save and continue" }));

    // Back where they started, with the trip filled in.
    await screen.findByRole("heading", { name: "Book a truck" });
    expect(router.state.location.pathname).toBe("/book");
    expect(screen.getByLabelText(/Pickup city/)).toHaveValue("chennai");
    expect(screen.getByLabelText(/Drop city/)).toHaveValue("coimbatore");
    expect(screen.getByLabelText("Truck")).toHaveValue("truck-22ft");
    expect(state.company?.name).toBe("Asha Textiles");
    expect(state.profile?.roles).toEqual(["shipper"]);
  });

  it("explains a GSTIN that already has an account", async () => {
    const { user, state } = renderPortal("/company", {
      ...READY,
      company: null,
    });
    await screen.findByRole("heading", { name: "Your business" });
    state.failNext.registerCompany = new PortalError("GSTIN in use", "gstin_taken");
    await user.type(screen.getByLabelText(/Company or trading name/), "Asha Textiles");
    await user.type(screen.getByLabelText(/^City/), "Coimbatore");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText(/already has an account with us/)).toBeInTheDocument();
  });

  it("sends truck owners to their own page", async () => {
    const { user } = renderPortal("/book", { signedIn: true, phone: "+919800000009" });
    await screen.findByRole("heading", { name: "Welcome to TruckBuck" });
    await user.type(screen.getByLabelText(/Your name/), "Ravi Transport");
    await user.click(screen.getByRole("radio", { name: "Find loads for my truck" }));
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(
      await screen.findByRole("heading", { name: "Find loads for your trucks" }),
    ).toBeInTheDocument();
    // They cannot reach the booking form.
    expect(screen.queryByRole("link", { name: "Book a truck" })).not.toBeInTheDocument();
  });

  it("turns staff logins away", async () => {
    const { state } = renderPortal("/book", { signedIn: true });
    state.failNext.me = new PortalError(
      "Staff accounts cannot use the customer portal",
      "staff_account",
    );
    expect(
      await screen.findByRole("heading", { name: "This is a staff login" }),
    ).toBeInTheDocument();
  });

  it("stops a paused account", async () => {
    renderPortal("/book", {
      ...READY,
      profile: { full_name: "Asha", roles: ["shipper"], status: "blocked" },
    });
    expect(
      await screen.findByRole("heading", { name: "Your account is paused" }),
    ).toBeInTheDocument();
  });

  it("does not show sign-up steps again once done, and ignores outside redirects", async () => {
    const { router } = renderPortal("/welcome?next=https://evil.example", READY);
    await waitFor(() => expect(router.state.location.pathname).toBe("/book"));
  });

  it("signs out", async () => {
    const { user, router, state } = renderPortal("/bookings", READY);
    await screen.findByRole("heading", { name: "My bookings" });
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
    expect(state.signedIn).toBe(false);
  });
});
