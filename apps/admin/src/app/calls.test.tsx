import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import { type StaffRole, systemRolePermissions } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import { callLength, callTitle, likelyOutcome, outcomeLabel } from "@/calls/call-utils";
import { myCall } from "@/test/calls-fixtures";
import { createFakeApi, membership } from "@/test/fixtures";

import { AppProviders } from "./providers";
import { createRoutes } from "./router";

describe("call helpers", () => {
  it("shows the length as minutes and seconds", () => {
    expect([0, 65, 3700].map(callLength)).toEqual(["0:00", "1:05", "1:01:40"]);
  });

  it("names the other side, or shows the masked number", () => {
    expect(callTitle(myCall())).toBe("Om Steel Works · Priya");
    expect(callTitle(myCall({ partyName: null, contactName: null }))).toBe("+91 •••••• 3210");
  });

  it("starts from the outcome the provider already gave", () => {
    expect(likelyOutcome(myCall({ endReason: "no_answer" }))).toBe("no_answer");
    expect(likelyOutcome(myCall({ endReason: "completed" }))).toBe("");
    expect(outcomeLabel({ state: "ended", disposition: null })).toBe("No outcome yet");
    expect(outcomeLabel({ state: "ringing", disposition: null })).toBe("In progress");
  });

  it("lets leads and QA play recordings, not agents", () => {
    const can = (role: StaffRole) => systemRolePermissions(role).includes("interactions.listen");
    expect((["team_lead", "qa_auditor", "ops_manager"] as const).every(can)).toBe(true);
    expect((["shipper_agent", "dispatch_agent", "trip_agent", "finance"] as const).some(can)).toBe(
      false,
    );
  });
});

async function open(role: StaffRole, path: string, setup?: (f: FakeApi) => void) {
  const user = userEvent.setup();
  const fake = createFakeApi();
  setup?.(fake);
  const auth = new MockAuthProvider([membership(role)]);
  const router = createMemoryRouter(createRoutes(), { initialEntries: [path] });
  render(
    <AppProviders authProvider={auth} api={fake.api}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await user.type(await screen.findByLabelText("Email"), "asha@truckbuck.test");
  await user.type(screen.getByLabelText("Password"), "correct-horse");
  await user.click(screen.getByRole("button", { name: "Sign in with password" }));
  return { user, fake, router };
}
type FakeApi = ReturnType<typeof createFakeApi>;

describe("calls", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("calls from a shipper page, ends, and insists on an outcome", async () => {
    const { user, fake } = await open("shipper_agent", "/shippers/shipper-1");
    await user.click(await screen.findByRole("button", { name: "Call Om Steel Works" }));
    expect(fake.calls.started).toEqual([{ target: "shipper", id: "shipper-1", bookingId: null }]);

    const bar = await screen.findByRole("region", { name: "Current call" });
    expect(within(bar).getByRole("status")).toHaveTextContent("On a call with Om Steel Works");
    expect(within(bar).getByRole("timer")).toBeInTheDocument();
    expect(within(bar).getByRole("link", { name: "TB-BK-000001" })).toHaveAttribute(
      "href",
      "/bookings/booking-1",
    );
    await user.click(within(bar).getByRole("button", { name: "End call" }));

    const dialog = await screen.findByRole("dialog", { name: "What came of the call?" });
    await user.keyboard("{Escape}");
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Save the outcome");
    await user.click(within(dialog).getByRole("button", { name: "Save outcome" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Choose an outcome");

    await user.selectOptions(within(dialog).getByLabelText("Outcome"), "callback");
    await user.click(within(dialog).getByRole("button", { name: "Save outcome" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Choose when to call back");
    await user.type(within(dialog).getByLabelText("Call back at (IST)"), "2026-12-16T10:30");
    await user.selectOptions(within(dialog).getByLabelText("About booking"), "booking-1");
    await user.type(within(dialog).getByLabelText("Note (optional)"), "Wants a rate");
    await user.click(within(dialog).getByRole("button", { name: "Save outcome" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(fake.calls.outcomes).toEqual([
      {
        callId: "call-1",
        disposition: "callback",
        note: "Wants a rate",
        bookingId: "booking-1",
        callbackAt: "2026-12-16T05:00:00.000Z",
      },
    ]);
  });

  it("pops up an incoming call with the caller's bookings", async () => {
    const { fake } = await open("shipper_agent", "/calls");
    await screen.findByRole("heading", { name: "Calls" });
    expect(screen.queryByRole("region", { name: "Current call" })).not.toBeInTheDocument();
    fake.calls.call = myCall({ direction: "inbound", state: "ringing", answeredAt: null });
    act(() => fake.calls.notify());

    const bar = await screen.findByRole("region", { name: "Current call" });
    expect(within(bar).getByRole("status")).toHaveTextContent("Incoming call");
    expect(within(bar).getByText("Hindi")).toBeInTheDocument();
    expect(within(bar).queryByRole("button", { name: "End call" })).not.toBeInTheDocument();
    expect(within(bar).getByRole("link", { name: "Book for this caller" })).toHaveAttribute(
      "href",
      "/bookings/new?shipper=shipper-1",
    );
  });

  it("lists who is waiting to be called back and rings them", async () => {
    const { user, fake } = await open("shipper_agent", "/calls");
    await user.click(await screen.findByRole("button", { name: "To call back" }));
    expect(await screen.findByText("Missed")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Call Transport Co 1/ }));
    expect(fake.calls.started[0]).toMatchObject({ target: "transporter", id: "tr-1" });
    expect(screen.queryByRole("button", { name: /^Listen/ })).not.toBeInTheDocument();
  });

  it("lets QA listen but not call", async () => {
    await open("qa_auditor", "/calls");
    expect(await screen.findByRole("button", { name: /^Listen/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Call / })).not.toBeInTheDocument();
  });
});
