import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import { templateAdvice, templatePlaceholders } from "@/comms/comms-utils";
import { createFakeApi, membership } from "@/test/fixtures";

import { AppProviders } from "./providers";
import { createRoutes } from "./router";

describe("template helpers", () => {
  it("reads placeholders in the order they appear, once each", () => {
    expect(templatePlaceholders("{{b}} and {{a}} and {{b}} {x} {{Bad}}")).toEqual(["b", "a"]);
  });

  it("warns about what Meta refuses and what SMS charges extra for", () => {
    expect(templateAdvice("Track {{ref}} here: {{url}}", "whatsapp")).toHaveLength(1);
    expect(templateAdvice("At {{address}} {{map_link}}.", "whatsapp")).toHaveLength(1);
    expect(templateAdvice("Load {{ref}} is taken.", "whatsapp")).toEqual([]);
    expect(templateAdvice("க".repeat(71), "sms")).toHaveLength(1);
    expect(templateAdvice("a".repeat(150), "sms")).toEqual([]);
  });
});

async function openTemplates(role: StaffRole) {
  const user = userEvent.setup();
  const fake = createFakeApi();
  const auth = new MockAuthProvider([membership(role)]);
  const router = createMemoryRouter(createRoutes(), { initialEntries: ["/settings/templates"] });
  render(
    <AppProviders authProvider={auth} api={fake.api}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await user.type(await screen.findByLabelText("Email"), "asha@truckbuck.test");
  await user.type(screen.getByLabelText("Password"), "correct-horse");
  await user.click(screen.getByRole("button", { name: "Sign in with password" }));
  await screen.findByRole("table", { name: "Templates" });
  return { user, comms: fake.comms };
}

describe("template manager", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("shows which languages are missing, per channel", async () => {
    const { user } = await openTemplates("ops_manager");
    expect(screen.getByRole("button", { name: "Trip loaded, English: Draft" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Trip loaded, Tamil: missing" })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "SMS" }));
    expect(
      screen.getByRole("button", { name: "Load taken, English: missing" }),
    ).toBeInTheDocument();
  });

  it("keeps an approved text in use while a change waits", async () => {
    const { user, comms } = await openTemplates("ops_manager");
    await user.click(screen.getByRole("button", { name: "Load taken, English: Approved" }));
    const box = screen.getByLabelText("Text");
    fireEvent.change(box, { target: { value: "Load {{ref}} has gone. Thank you." } });
    expect(screen.getByTestId("template-preview")).toHaveTextContent(
      "Load TB-BK-000101 has gone. Thank you.",
    );
    await user.click(screen.getByRole("button", { name: "Save change" }));
    await waitFor(() =>
      expect(comms.templateSaves).toEqual([
        {
          key: "load_taken",
          language: "en",
          channel: "whatsapp",
          body: "Load {{ref}} has gone. Thank you.",
          providerTemplate: "load_taken_v1",
        },
      ]),
    );
    expect(await screen.findByText("In use now")).toBeInTheDocument();
    expect(screen.getByText("Load {{ref}} is taken. Thank you.")).toBeInTheDocument();
  });

  it("does not let the writer approve their own text", async () => {
    const { user } = await openTemplates("ops_manager");
    await user.click(screen.getByRole("button", { name: "Load taken, Hindi: Submitted" }));
    expect(screen.getByText(/someone else must approve it/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("lets a second person approve, with Meta's name", async () => {
    const { user, comms } = await openTemplates("super_admin");
    await user.click(screen.getByRole("button", { name: "Load taken, Hindi: Submitted" }));
    const approve = screen.getByRole("button", { name: "Approve" });
    expect(approve).toBeDisabled();
    await user.type(screen.getByLabelText("Meta template name"), "load_taken_hi");
    await user.click(approve);
    await waitFor(() =>
      expect(comms.templateSteps).toEqual([
        { id: "tpl-sent", to: "approved", options: { providerTemplate: "load_taken_hi" } },
      ]),
    );
  });

  it("is read-only for desks", async () => {
    const { user } = await openTemplates("shipper_agent");
    await user.click(screen.getByRole("button", { name: "Trip loaded, English: Draft" }));
    const panel = screen.getByRole("region", { name: /Trip loaded/ });
    expect(within(panel).getByLabelText("Text")).toHaveAttribute("readonly");
    expect(within(panel).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });
});
