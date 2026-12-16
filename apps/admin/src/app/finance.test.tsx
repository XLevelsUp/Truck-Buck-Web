import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import { financeRules } from "@/test/finance-fixtures";
import { createFakeApi, membership } from "@/test/fixtures";

import { AppProviders } from "./providers";
import { createRoutes } from "./router";

async function openFinance(
  role: StaffRole,
  path: string,
  setup: (fake: ReturnType<typeof createFakeApi>) => void = () => undefined,
) {
  const user = userEvent.setup();
  const fake = createFakeApi();
  setup(fake);
  const router = createMemoryRouter(createRoutes(), { initialEntries: [path] });
  render(
    <AppProviders authProvider={new MockAuthProvider([membership(role)])} api={fake.api}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await user.type(await screen.findByLabelText("Email"), "asha@truckbuck.test");
  await user.type(screen.getByLabelText("Password"), "correct-horse");
  await user.click(screen.getByRole("button", { name: "Sign in with password" }));
  return { user, finance: fake.finance };
}

const CONFIRMATION = {
  id: "conf-1",
  caName: "CA Meena",
  confirmedOn: "2026-12-12",
  status: "requested" as const,
  note: null,
  requestedBy: "staff-other",
  requestedByName: "Ravi",
  decidedByName: null,
  current: true,
};

describe("finance", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("records the CA's confirmation while a real account is locked", async () => {
    const { user, finance } = await openFinance("finance", "/finance?tab=rules");
    const panel = await screen.findByRole("region", { name: "Tax rules" });
    expect(await within(panel).findByText("Locked")).toBeInTheDocument();
    await user.type(within(panel).getByLabelText("CA's name"), "CA Meena");
    await user.click(within(panel).getByRole("button", { name: "Record confirmation" }));
    await waitFor(() => expect(finance.writes[0]?.name).toBe("requestRuleConfirmation"));
    expect(finance.writes[0]?.args[1]).toMatchObject({ caName: "CA Meena" });
  });

  it("lets a second person approve it, never the one who recorded it", async () => {
    const { user, finance } = await openFinance("super_admin", "/finance?tab=rules", (f) => {
      f.finance.rules = financeRules({ confirmation: CONFIRMATION });
    });
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox"), "Checked the letter");
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(finance.writes).toEqual([
        { name: "decideRuleConfirmation", args: ["conf-1", true, "Checked the letter"] },
      ]),
    );
  });

  it("hides the approval from the person who recorded it", async () => {
    await openFinance("super_admin", "/finance?tab=rules", (f) => {
      f.finance.rules = financeRules({
        confirmation: { ...CONFIRMATION, requestedBy: "staff-super_admin" },
      });
    });
    expect(await screen.findByText(/waiting for approval/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("shows fare, cost and margin on a booking, only to finance roles", async () => {
    await openFinance("finance", "/bookings/booking-1");
    const panel = await screen.findByRole("region", { name: "Money" });
    expect(panel).toHaveTextContent("₹5,000 (20.0%) · expected");
    expect(panel).toHaveTextContent("Balance ₹6,000");
  });
});
