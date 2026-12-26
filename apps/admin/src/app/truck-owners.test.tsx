import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";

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

describe("truck owners in the console", () => {
  it("puts a booking on the load board at a rate inside the margin", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/dispatch?booking=booking-d1", "dispatch_agent", fake.api);
    await signIn(user);

    const panel = await screen.findByRole("region", { name: "Truck owner load board" });
    expect(await within(panel).findByText("On the board")).toBeInTheDocument();
    expect(within(panel).getByText(/the target cost/)).toBeInTheDocument();

    await user.type(within(panel).getByLabelText("Board rate (₹)"), "19000");
    await user.click(within(panel).getByRole("button", { name: "Save rate" }));
    expect(
      await screen.findByText("The board rate must leave the minimum margin"),
    ).toBeInTheDocument();

    await user.clear(within(panel).getByLabelText("Board rate (₹)"));
    await user.type(within(panel).getByLabelText("Board rate (₹)"), "17,500");
    await user.click(within(panel).getByRole("button", { name: "Save rate" }));
    expect(await within(panel).findByText(/\(set here\)/)).toBeInTheDocument();
    expect(fake.dispatch.board.ratePaise).toBe(1_750_000);

    await user.click(within(panel).getByRole("button", { name: "Take off the board" }));
    expect(await within(panel).findByText("Off the board")).toBeInTheDocument();
    expect(fake.dispatch.board).toMatchObject({ open: false, ratePaise: 1_750_000 });
  });

  it("gives a transporter's contact portal access and takes it away with a reason", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/transporters/tr-1", "ops_manager", fake.api);
    await signIn(user);

    const panel = await screen.findByRole("region", { name: "Truck owner portal" });
    expect(
      await within(panel).findByText("No one signs in for this transporter yet."),
    ).toBeInTheDocument();
    await user.selectOptions(within(panel).getByLabelText("Give access to"), "contact-1");
    await user.click(within(panel).getByRole("button", { name: "Give portal access" }));
    expect(await within(panel).findByText("Waiting to sign in")).toBeInTheDocument();

    await user.click(within(panel).getByRole("button", { name: "Remove access" }));
    await user.type(await screen.findByLabelText(/Reason/), "Left the company");
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Remove access" }),
    );
    await waitFor(() => expect(fake.ownerAccess).toEqual([]));
    expect(
      await within(panel).findByText("No one signs in for this transporter yet."),
    ).toBeInTheDocument();
  });

  it("does not let a view-only role change portal access", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/transporters/tr-1", "dispatch_agent", fake.api);
    await signIn(user);
    const panel = await screen.findByRole("region", { name: "Truck owner portal" });
    expect(
      within(panel).queryByRole("button", { name: "Give portal access" }),
    ).not.toBeInTheDocument();
  });
});
