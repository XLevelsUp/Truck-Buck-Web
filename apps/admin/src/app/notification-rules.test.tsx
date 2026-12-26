import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import { createFakeApi, membership } from "@/test/fixtures";

import { AppProviders } from "./providers";
import { createRoutes } from "./router";

async function openRules(role: StaffRole) {
  const user = userEvent.setup();
  const fake = createFakeApi();
  const auth = new MockAuthProvider([membership(role)]);
  const router = createMemoryRouter(createRoutes(), {
    initialEntries: ["/settings/notifications"],
  });
  render(
    <AppProviders authProvider={auth} api={fake.api}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await user.type(await screen.findByLabelText("Email"), "asha@truckbuck.test");
  await user.type(screen.getByLabelText("Password"), "correct-horse");
  await user.click(screen.getByRole("button", { name: "Sign in with password" }));
  await screen.findByRole("table", { name: "Automatic messages" });
  return { user, comms: fake.comms };
}

describe("notification rules", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("saves a change with a reason", async () => {
    const { user, comms } = await openRules("super_admin");
    await user.selectOptions(screen.getByLabelText("How Truck assigned is sent"), "sms");
    const dialog = await screen.findByRole("dialog", { name: "Change truck assigned" });
    expect(dialog).toHaveTextContent("SMS only. At night: waits for the morning.");
    expect(comms.rules[0]?.channels).toBe("whatsapp_then_sms");
    await user.type(within(dialog).getByRole("textbox"), "Client prefers SMS");
    await user.click(within(dialog).getByRole("button", { name: "Save rule" }));
    await waitFor(() => expect(comms.rules[0]?.channels).toBe("sms"));
    expect(comms.ruleReasons).toEqual(["Client prefers SMS"]);
  });

  it("offers SMS only where there is an SMS text", async () => {
    await openRules("super_admin");
    const how = screen.getByLabelText("How Trip loaded is sent");
    expect(within(how).getByRole("option", { name: "SMS only" })).toBeDisabled();
    expect(within(how).getByRole("option", { name: "WhatsApp only" })).toBeEnabled();
  });

  it("is read-only for an ops manager", async () => {
    await openRules("ops_manager");
    expect(screen.getByLabelText("Send Truck assigned")).toBeDisabled();
    expect(screen.getByLabelText("Truck assigned at night")).toBeDisabled();
  });
});
