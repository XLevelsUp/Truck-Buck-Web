import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import { createFakeApi, membership } from "@/test/fixtures";

import { AppProviders } from "./providers";
import { createRoutes } from "./router";

async function openPilot(role: StaffRole) {
  const user = userEvent.setup();
  const fake = createFakeApi();
  const auth = new MockAuthProvider([membership(role)]);
  const router = createMemoryRouter(createRoutes(), { initialEntries: ["/pilot"] });
  render(
    <AppProviders authProvider={auth} api={fake.api}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await user.type(await screen.findByLabelText("Email"), "asha@truckbuck.test");
  await user.type(screen.getByLabelText("Password"), "correct-horse");
  await user.click(screen.getByRole("button", { name: "Sign in with password" }));
  await screen.findByRole("heading", { name: "Reported problems" });
  return { user, pilot: fake.pilot };
}

describe("pilot page", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("sorts a reported problem and counts it", async () => {
    const { user } = await openPilot("super_admin");
    expect(screen.getByText(/0 critical open, 1 not sorted yet/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("How serious"), "critical");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/1 critical open, 0 not sorted yet/)).toBeInTheDocument();
  });

  it("invites a number and limits the portal with a reason", async () => {
    const { user, pilot } = await openPilot("super_admin");
    await user.type(screen.getByLabelText("Name"), "Bala Traders");
    await user.type(screen.getByLabelText("Mobile number"), "9800000012");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    expect(await screen.findByText(/0012 · Not joined yet/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Limit to the pilot" }));
    const dialog = await screen.findByRole("dialog", { name: "Limit the portal" });
    await user.type(within(dialog).getByRole("textbox"), "Pilot starts today");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(pilot.pilot.enabled).toBe(true));
    expect(pilot.reasons).toEqual(["Pilot starts today"]);
  });

  it("lets a shipper agent sort problems but not change the limits", async () => {
    await openPilot("shipper_agent");
    expect(screen.getByLabelText("How serious")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Limit to the pilot" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Invite" })).not.toBeInTheDocument();
  });
});
