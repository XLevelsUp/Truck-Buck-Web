import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import type { ConsoleApi } from "@/data/console-api";
import { createFakeApi, membership } from "@/test/fixtures";

import { AppProviders } from "./providers";
import { createRoutes } from "./router";

interface RenderOptions {
  role?: StaffRole;
  api?: ConsoleApi;
  staff?: boolean;
}

function renderApp(
  path: string,
  { role = "shipper_agent", api = createFakeApi().api, staff = true }: RenderOptions = {},
) {
  const auth = new MockAuthProvider(staff ? [membership(role)] : []);
  const router = createMemoryRouter(createRoutes(), { initialEntries: [path] });
  render(
    <AppProviders authProvider={auth} api={api}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { router, auth };
}

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Email"), "asha@truckbuck.test");
  await user.type(screen.getByLabelText("Password"), "correct-horse");
  await user.click(screen.getByRole("button", { name: "Sign in with password" }));
}

describe("ops console", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  it("guards routes and returns the agent to the requested page after sign-in", async () => {
    const user = userEvent.setup();
    const { router } = renderApp("/leads?status=open");

    expect(
      await screen.findByRole("heading", { name: "Sign in to TruckBuck Ops Console" }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");

    await signIn(user);

    expect(await screen.findByRole("heading", { name: "Leads" })).toBeInTheDocument();
    expect(router.state.location.pathname + router.state.location.search).toBe(
      "/leads?status=open",
    );
    expect(await screen.findByText("Ramesh Sharma")).toBeInTheDocument();
    // Masked, never the raw number.
    expect(screen.getByText("+91 •••••• 3210")).toBeInTheDocument();
  });

  it("shows the no-access page to a signed-in user who is not staff", async () => {
    const user = userEvent.setup();
    renderApp("/", { staff: false });
    await signIn(user);
    expect(await screen.findByRole("heading", { name: "No access yet" })).toBeInTheDocument();
  });

  it("hides screens a role cannot use", async () => {
    const user = userEvent.setup();
    renderApp("/audit", { role: "dispatch_agent" });
    await signIn(user);
    expect(
      await screen.findByRole("heading", { name: "Not available for your role" }),
    ).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: /Leads/ })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: /Audit log/ })).not.toBeInTheDocument();
  });

  it("finds a lead from the command palette by the last digits of the phone", async () => {
    const user = userEvent.setup();
    const { router } = renderApp("/");
    await signIn(user);
    await screen.findByRole("heading", { name: /Hello/ });

    await user.keyboard("{Control>}k{/Control}");
    const input = await screen.findByPlaceholderText("Phone, name, GSTIN, booking, vehicle…");
    await user.type(input, "3210");
    const option = await screen.findByRole("option", { name: /Ramesh Sharma/ });
    expect(option).toHaveTextContent("LD-1042");
    await user.keyboard("{Enter}");

    // Navigation waits for the lazy route chunk, so wait for the page first.
    expect(await screen.findByRole("heading", { name: /Ramesh Sharma/ })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/leads/lead-1");
  });

  it("asks for a reason before an override and sends it with the change", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/leads/lead-1", { api: fake.api });
    await signIn(user);
    await screen.findByRole("heading", { name: /Ramesh Sharma/ });

    await user.keyboard("s");
    await user.click(await screen.findByRole("button", { name: /Lost/ }));
    expect(await screen.findByRole("heading", { name: "Mark as lost" })).toBeInTheDocument();

    // Too short: blocked in the browser before the database would refuse it.
    await user.type(screen.getByLabelText(/Reason/), "no");
    await user.click(screen.getByRole("button", { name: "Save status" }));
    expect(await screen.findByText(/at least 5 characters/)).toBeInTheDocument();
    expect(fake.updates).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Price too high" }));
    await user.click(screen.getByRole("button", { name: "Save status" }));
    await screen.findByText("Marked lost");
    expect(fake.updates).toEqual([{ id: "lead-1", status: "lost", reason: "Price too high" }]);
  });

  it("reveals a phone number only with a reason, then shows it", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/leads/lead-1", { api: fake.api });
    await signIn(user);
    await screen.findByRole("heading", { name: /Ramesh Sharma/ });

    await user.keyboard("r");
    await user.click(await screen.findByRole("button", { name: "Calling back about the enquiry" }));
    await user.click(screen.getByRole("button", { name: "Reveal" }));
    expect(await screen.findByRole("link", { name: "+91 98765 43210" })).toHaveAttribute(
      "href",
      "tel:+919876543210",
    );
    expect(fake.reveals).toEqual([{ id: "lead-1", reason: "Calling back about the enquiry" }]);
  });

  it("keeps QA read-only on a lead", async () => {
    const user = userEvent.setup();
    renderApp("/leads/lead-1", { role: "qa_auditor" });
    await signIn(user);
    await screen.findByRole("heading", { name: /Ramesh Sharma/ });
    expect(screen.getByText("Read-only for your role.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reveal/ })).not.toBeInTheDocument();
  });

  it("groups search results by type", async () => {
    const user = userEvent.setup();
    renderApp("/", { role: "ops_manager" });
    await signIn(user);
    await screen.findByRole("heading", { name: /Hello/ });
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByPlaceholderText(/Phone, name/), "ramesh");
    expect(await screen.findByRole("group", { name: "Bookings" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Website leads" })).toBeInTheDocument();
  });

  it("offers only the booking moves the role may make, and asks for a reason", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/bookings/booking-1", { role: "trip_agent", api: fake.api });
    await signIn(user);
    const toolbar = await screen.findByRole("toolbar", { name: "Booking actions" });
    expect(within(toolbar).getByRole("button", { name: "Move to at drop" })).toBeInTheDocument();
    expect(
      within(toolbar).queryByRole("button", { name: "Cancel booking" }),
    ).not.toBeInTheDocument();

    await user.click(within(toolbar).getByRole("button", { name: "Move to exception" }));
    await user.type(await screen.findByLabelText(/Reason/), "Breakdown near Hosur");
    await user.click(screen.getByRole("button", { name: "Move booking" }));
    await screen.findByText("Moved to exception");
    expect(fake.transitions).toEqual([
      { id: "booking-1", to: "exception", reason: "Breakdown near Hosur" },
    ]);
  });

  it("shows Export only to roles that may export, and logs it through the API", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    const created: string[] = [];
    URL.createObjectURL = () => {
      created.push("csv");
      return "blob:test";
    };
    URL.revokeObjectURL = () => undefined;
    renderApp("/bookings", { role: "ops_manager", api: fake.api });
    await signIn(user);
    await screen.findByText("TB-BK-000001");
    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    await screen.findByText("Exported 1 rows");
    expect(fake.exports).toEqual(["bookings"]);
    expect(created).toHaveLength(1);
  });

  it("hides Export from the shipper desk", async () => {
    const user = userEvent.setup();
    renderApp("/bookings", { role: "shipper_agent" });
    await signIn(user);
    await screen.findByText("TB-BK-000001");
    expect(screen.queryByRole("button", { name: "Export CSV" })).not.toBeInTheDocument();
  });

  it("shows modules a role has, with the phase that builds them", async () => {
    const user = userEvent.setup();
    renderApp("/dispatch", { role: "dispatch_agent" });
    await signIn(user);
    expect(await screen.findByRole("heading", { name: "Dispatch" })).toBeInTheDocument();
    expect(screen.getByText("Arrives in phase 5.")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: /Finance/ })).not.toBeInTheDocument();
  });
});
