import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";
import { systemRolePermissions } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import type { ConsoleApi } from "@/data/console-api";
import {
  normalisePhone,
  normaliseVehicleNumber,
  transporterMoves,
} from "@/directory/directory-utils";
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

describe("directory helpers", () => {
  it("normalises Indian mobile numbers", () => {
    expect(normalisePhone("+91 98765 43210")).toBe("9876543210");
    expect(normalisePhone("09876543210")).toBe("9876543210");
    expect(normalisePhone("12345")).toBeNull();
    expect(normalisePhone("5876543210")).toBeNull();
  });

  it("normalises vehicle numbers", () => {
    expect(normaliseVehicleNumber("tn 01-ab 1234")).toBe("TN01AB1234");
  });

  it("offers activation only to approvers, with a reason", () => {
    const agent = transporterMoves("under_review", systemRolePermissions("dispatch_agent"));
    expect(agent.map((m) => m.to)).not.toContain("active");
    const manager = transporterMoves("under_review", systemRolePermissions("ops_manager"));
    expect(manager.find((m) => m.to === "active")?.needsReason).toBe(true);
    expect(transporterMoves("blacklisted", systemRolePermissions("dispatch_agent"))).toEqual([]);
  });
});

describe("phase 3 screens", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("creates a shipper from a call in three fields", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    const { router } = renderApp("/shippers", "shipper_agent", fake.api);
    await signIn(user);

    await user.click(await screen.findByRole("button", { name: /New shipper/ }));
    await user.type(await screen.findByLabelText("Name"), "Kaveri Mills");
    await user.type(screen.getByLabelText("Mobile"), "98765 43210");
    await user.type(screen.getByLabelText("City"), "Erode");
    await user.click(screen.getByRole("button", { name: "Create shipper" }));

    await screen.findByText("Shipper created");
    expect(fake.quickCreates).toEqual([
      { name: "Kaveri Mills", phone: "9876543210", city: "Erode" },
    ]);
    expect(router.state.location.pathname).toBe("/shippers/shipper-1");
  });

  it("refuses a quick create without a valid mobile", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/shippers", "shipper_agent", fake.api);
    await signIn(user);
    await user.click(await screen.findByRole("button", { name: /New shipper/ }));
    await user.type(await screen.findByLabelText("Name"), "Kaveri Mills");
    await user.type(screen.getByLabelText("Mobile"), "12345");
    await user.type(screen.getByLabelText("City"), "Erode");
    await user.click(screen.getByRole("button", { name: "Create shipper" }));
    expect(await screen.findByText("Enter a 10-digit mobile number")).toBeInTheDocument();
    expect(fake.quickCreates).toEqual([]);
  });

  it("approves a document only after the checklist is ticked", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/verification", "verification_agent", fake.api);
    await signIn(user);

    const queue = await screen.findByRole("list", { name: "Documents" });
    await user.click(within(queue).getByRole("button", { name: /PAN card/ }));
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Tick every checklist item first")).toBeInTheDocument();
    expect(fake.reviews).toEqual([]);

    await user.click(screen.getByLabelText("PAN format valid"));
    await user.click(screen.getByLabelText("Name matches legal name"));
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText("Document approved");
    expect(fake.reviews).toEqual([{ documentId: "doc-1", decision: "approved" }]);
  });

  it("asks for a reason before requesting a re-upload", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/verification", "verification_agent", fake.api);
    await signIn(user);

    const queue = await screen.findByRole("list", { name: "Documents" });
    await user.click(within(queue).getByRole("button", { name: /PAN card/ }));
    await user.click(await screen.findByRole("button", { name: "Request re-upload" }));
    await user.click(await screen.findByRole("button", { name: "Photo blurred or cut off" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Request re-upload" }));
    await screen.findByText(/WhatsApp message queued/);
    expect(fake.reviews).toEqual([
      { documentId: "doc-1", decision: "reupload_requested", reason: "Photo blurred or cut off" },
    ]);
  });

  it("activates a transporter only with a reason, and hides the move from agents", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/transporters/tr-1", "ops_manager", fake.api);
    await signIn(user);

    const toolbar = await screen.findByRole("toolbar", { name: "Transporter status" });
    await user.click(within(toolbar).getByRole("button", { name: "Activate" }));
    await user.type(await screen.findByLabelText(/Reason/), "Documents verified on call");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Activate" }));
    await screen.findByText("Status: active");
    expect(fake.statusChanges).toEqual([
      { id: "tr-1", status: "active", reason: "Documents verified on call" },
    ]);
    expect(await screen.findByText("75%")).toBeInTheDocument();
  });

  it("shows the transporter agent no activation", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/transporters/tr-1", "dispatch_agent", fake.api);
    await signIn(user);
    await screen.findByRole("heading", { name: "Trucks" });
    expect(screen.queryByRole("button", { name: "Activate" })).not.toBeInTheDocument();
  });
});
