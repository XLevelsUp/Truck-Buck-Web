import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import { createFakeApi, membership } from "@/test/fixtures";
import { adjustment, ticket, ticketRow } from "@/test/tickets-fixtures";
import { ticketDue, timelineTitle } from "@/tickets/ticket-utils";

import { AppProviders } from "./providers";
import { createRoutes } from "./router";

async function open(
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
  return { user, tickets: fake.tickets };
}

describe("tickets", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("shows the deadline that matters now", () => {
    const now = new Date("2026-12-17T10:00:00Z");
    const t = ticketRow({
      replyDueAt: "2026-12-17T10:20:00Z",
      dueAt: "2026-12-17T18:00:00Z",
    });
    expect(ticketDue(t, now)).toEqual({ text: "Reply: due in 20 min", overdue: false });
    expect(ticketDue({ ...t, firstRepliedAt: "2026-12-17T10:00:00Z" }, now).text).toMatch(/^Solve/);
    expect(ticketDue({ ...t, dueAt: "2026-12-17T09:00:00Z" }, now).overdue).toBe(true);
    expect(ticketDue({ ...t, firstRepliedAt: "2026-12-17T10:00:00Z", dueAt: null }, now).text).toBe(
      "Clock stopped",
    );
    expect(ticketDue({ ...t, status: "resolved" }, now).overdue).toBe(false);
  });

  it("names timeline entries in plain words", () => {
    const entry = ticket().timeline[0];
    if (!entry) throw new Error("no entry");
    expect(timelineTitle(entry)).toBe("Opened");
    expect(timelineTitle({ ...entry, payload: { from: "open", to: "waiting_customer" } })).toMatch(
      /waiting customer/i,
    );
    expect(
      timelineTitle({ ...entry, kind: "assignment", payload: { from: "x", toName: null } }),
    ).toBe("Put back to unassigned");
  });

  it("opens an internal ticket from the desk", async () => {
    const { user, tickets } = await open("shipper_agent", "/tickets?show=unassigned");
    expect(await screen.findByText("Two bags short")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New ticket" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("About"), "app_help");
    await user.type(within(dialog).getByLabelText("Subject"), "Printer is down");
    await user.click(within(dialog).getByRole("button", { name: "Open ticket" }));
    await waitFor(() => expect(tickets.writes).toHaveLength(1));
    expect(tickets.writes[0]?.args[0]).toMatchObject({
      side: "internal",
      category: "app_help",
      take: true,
      notify: false,
    });
  });

  it("takes an unowned ticket, and offers no solving before that", async () => {
    const { user, tickets } = await open("shipper_agent", "/tickets/ticket-1");
    const actions = await screen.findByRole("toolbar", { name: "Ticket actions" });
    expect(within(actions).queryByRole("button", { name: /^Solve/ })).not.toBeInTheDocument();
    await user.click(within(actions).getByRole("button", { name: /^Take it/ }));
    await waitFor(() =>
      expect(tickets.writes).toEqual([
        { name: "assignTicket", args: ["ticket-1", "staff-shipper_agent", undefined] },
      ]),
    );
  });

  it("solves with a code and a note", async () => {
    const { user, tickets } = await open("shipper_agent", "/tickets/ticket-1", (f) => {
      f.tickets.ticket = ticket({
        status: "open",
        ownerId: "staff-shipper_agent",
        mine: true,
        canWork: true,
      });
    });
    await user.click(await screen.findByRole("button", { name: /^Solve/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark solved" }));
    expect(within(dialog).getByRole("alert")).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText("How it ended"), "fixed");
    await user.type(within(dialog).getByLabelText("What was done"), "Found at the hub");
    await user.click(within(dialog).getByRole("button", { name: "Mark solved" }));
    await waitFor(() =>
      expect(tickets.writes).toEqual([
        { name: "moveTicket", args: ["ticket-1", "resolved", "Found at the hub", "fixed"] },
      ]),
    );
  });

  it("escalates with a reason and shows who is alerted", async () => {
    const { user, tickets } = await open("shipper_agent", "/tickets/ticket-1", (f) => {
      f.tickets.ticket = ticket({ status: "open", ownerId: "staff-2", escalationLevel: 2 });
    });
    expect(await screen.findByText(/with team leads/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Escalate" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/alerts ops managers/)).toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox"), "No answer from the hub");
    await user.click(within(dialog).getByRole("button", { name: "Escalate" }));
    await waitFor(() =>
      expect(tickets.writes).toEqual([
        { name: "escalateTicket", args: ["ticket-1", "No answer from the hub"] },
      ]),
    );
  });

  it("proposes an amount, never more than is left", async () => {
    const { user, tickets } = await open("shipper_agent", "/tickets/ticket-1", (f) => {
      f.tickets.ticket = ticket({ status: "open", ownerId: "staff-1", canWork: true });
    });
    await user.click(await screen.findByRole("button", { name: "Propose amount" }));
    const form = screen.getByRole("form", { name: "Propose amount" });
    await user.type(within(form).getByLabelText("Amount before GST (₹)"), "25000");
    await user.type(within(form).getByLabelText("Why this amount"), "Two bags missing");
    await user.click(within(form).getByRole("button", { name: "Send for approval" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("₹24,999.99");
    await user.clear(within(form).getByLabelText("Amount before GST (₹)"));
    await user.type(within(form).getByLabelText("Amount before GST (₹)"), "1,250.50");
    await user.click(within(form).getByRole("button", { name: "Send for approval" }));
    await waitFor(() =>
      expect(tickets.writes).toEqual([
        {
          name: "proposeAdjustment",
          args: ["ticket-1", "credit_shipper", 125_050, "Two bags missing"],
        },
      ]),
    );
  });

  it("shows the approve button only within the limit, and asks for a reason", async () => {
    const { user, tickets } = await open("team_lead", "/tickets/ticket-1", (f) => {
      f.tickets.ticket = ticket({
        status: "open",
        ownerId: "staff-2",
        adjustments: [
          adjustment(),
          adjustment({ id: "adjustment-2", kind: "deduct_transporter", canApprove: false }),
        ],
      });
    });
    expect(await screen.findByText(/Above your limit/)).toBeInTheDocument();
    const approve = screen.getAllByRole("button", { name: "Approve" });
    expect(approve).toHaveLength(1);
    await user.click(approve[0]!);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox"), "Counted at the dock");
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(tickets.writes).toEqual([
        { name: "decideAdjustment", args: ["adjustment-1", true, "Counted at the dock"] },
      ]),
    );
  });

  it("types in a score once; only a team lead may change it", async () => {
    const { user, tickets } = await open("shipper_agent", "/tickets/ticket-1", (f) => {
      f.tickets.ticket = ticket({ status: "resolved", ownerId: "staff-1", canWork: true });
    });
    await user.click(await screen.findByRole("button", { name: "Type in score" }));
    const form = screen.getByRole("form", { name: "Customer's score" });
    await user.click(within(form).getByRole("button", { name: "Save score" }));
    expect(within(form).getByRole("alert")).toHaveTextContent("Choose 1 to 5");
    await user.selectOptions(within(form).getByLabelText("What they said"), "4");
    await user.click(within(form).getByRole("button", { name: "Save score" }));
    await waitFor(() =>
      expect(tickets.writes).toEqual([
        { name: "recordScore", args: [{ ticketId: "ticket-1" }, 4, null] },
      ]),
    );
  });

  it("shows a given score without a change button for an agent", async () => {
    await open("shipper_agent", "/tickets/ticket-1", (f) => {
      f.tickets.ticket = ticket({
        status: "closed",
        score: 2,
        scoreSource: "whatsapp",
        scoredAt: "2026-12-17T10:00:00Z",
      });
    });
    expect(await screen.findByText("2 of 5")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change score" })).not.toBeInTheDocument();
  });

  it("only lets people without edit rights add a note", async () => {
    const { user, tickets } = await open("dispatch_agent", "/tickets/ticket-1", (f) => {
      f.tickets.ticket = ticket({ canEdit: false });
    });
    const form = await screen.findByRole("form", { name: "Add a note" });
    expect(screen.queryByRole("button", { name: /^Take it/ })).not.toBeInTheDocument();
    await user.type(within(form).getByLabelText("Add a note"), "Truck is at the yard");
    await user.selectOptions(within(form).getByLabelText("Alert a colleague"), "staff-2");
    await user.click(within(form).getByRole("button", { name: "Add note" }));
    await waitFor(() =>
      expect(tickets.writes[0]?.args).toEqual([
        "ticket-1",
        { body: "Truck is at the yard", told: false, mentions: ["staff-2"] },
      ]),
    );
  });
});
