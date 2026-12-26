import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import { previewTemplate, replyWindow, usableTemplates } from "@/comms/comms-utils";
import { createFakeApi, membership } from "@/test/fixtures";

import { AppProviders } from "./providers";
import { createRoutes } from "./router";

const HOUR = 3_600_000;

describe("inbox helpers", () => {
  it("allows free text only within 24 hours of their last message", () => {
    const now = new Date("2026-12-15T12:00:00Z");
    const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
    expect(replyWindow(ago(2 * HOUR), now)).toEqual({
      open: true,
      text: "22 h left to reply freely",
    });
    expect(replyWindow(ago(23.5 * HOUR), now)).toEqual({ open: true, text: "30 min left" });
    expect(replyWindow(ago(24 * HOUR), now).open).toBe(false);
    expect(replyWindow(null, now).open).toBe(false);
  });

  it("shows missing template values as gaps", () => {
    expect(previewTemplate("{{ref}} on {{truck_no}}", { ref: "TB-1", truck_no: " " })).toBe(
      "TB-1 on [truck no]",
    );
  });

  it("offers drafts only in the sandbox", () => {
    const base = { key: "a", language: "en" as const, body: "", variables: [] };
    const all = [
      { ...base, status: "approved" as const },
      { ...base, status: "draft" as const },
      { ...base, status: "rejected" as const },
    ];
    expect(usableTemplates(all, false).map((t) => t.status)).toEqual(["approved"]);
    expect(usableTemplates(all, true).map((t) => t.status)).toEqual(["approved", "draft"]);
  });
});

async function openInbox(role: StaffRole, path = "/inbox") {
  const user = userEvent.setup();
  const fake = createFakeApi();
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
  const list = await screen.findByRole("list", { name: "Conversations" });
  return { user, comms: fake.comms, list };
}

describe("shared inbox", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("lists who is waiting, with masked numbers for strangers", async () => {
    const { list } = await openInbox("shipper_agent");
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Cauvery Mills");
    expect(items[0]).toHaveTextContent("5 min overdue");
    expect(items[1]).toHaveTextContent("+91 •••••• 5566");
    expect(list).not.toHaveTextContent(/\+91\d{10}/);
    expect(screen.getByText("2 past the reply time")).toBeInTheDocument();
  });

  it("opens, reads and answers a conversation from the keyboard", async () => {
    const { user, comms } = await openInbox("shipper_agent");
    await user.keyboard("{Enter}");
    const thread = await screen.findByRole("region", { name: "Conversation with Cauvery Mills" });
    expect(await within(thread).findByText("Where is my truck?")).toBeInTheDocument();
    await waitFor(() => expect(comms.conversations[0]!.unreadCount).toBe(0));

    await user.keyboard("r");
    const box = within(thread).getByLabelText("Your reply");
    await waitFor(() => expect(box).toHaveFocus());
    await user.keyboard("Reaching by 6 pm{Control>}{Enter}{/Control}");

    await waitFor(() =>
      expect(comms.replies).toEqual([
        { id: "conv-1", reply: { text: "Reaching by 6 pm", file: null } },
      ]),
    );
    expect(await within(thread).findByText("Reaching by 6 pm")).toBeInTheDocument();
    expect(comms.sentNow).toEqual(["reply-1"]);
    expect(box).toHaveValue("");
  });

  it("asks for a template, and every value, once 24 hours have passed", async () => {
    const { user, comms } = await openInbox("shipper_agent", "/inbox?c=conv-2");
    expect(await screen.findByText(/WhatsApp only allows a template/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Your reply")).not.toBeInTheDocument();

    const picker = screen.getByLabelText("Template");
    await within(picker).findByRole("option", { name: "Trip loaded" });
    expect(within(picker).queryByRole("option", { name: "Load offer" })).not.toBeInTheDocument();
    await user.selectOptions(picker, "trip_loaded");
    await user.type(screen.getByLabelText("Ref"), "TB-9");
    await user.click(screen.getByRole("button", { name: /^Send/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent('Fill in "vehicle"');
    expect(comms.replies).toHaveLength(0);

    await user.type(screen.getByLabelText("Vehicle"), "TN30AB7002");
    expect(screen.getByTestId("template-preview")).toHaveTextContent("TB-9: loaded on TN30AB7002.");
    await user.click(screen.getByRole("button", { name: /^Send/ }));
    await waitFor(() =>
      expect(comms.replies[0]?.reply).toEqual({
        templateKey: "trip_loaded",
        language: "en",
        values: { ref: "TB-9", vehicle: "TN30AB7002" },
      }),
    );
  });

  it("takes an unassigned conversation and closes it with a reason", async () => {
    const { user, comms } = await openInbox("shipper_agent", "/inbox?c=conv-1");
    await user.click(await screen.findByRole("button", { name: /^Take/ }));
    await waitFor(() =>
      expect(comms.assigned).toEqual([
        { id: "conv-1", staffId: "staff-shipper_agent", reason: undefined },
      ]),
    );
    const thread = screen.getByRole("region", { name: "Conversation with Cauvery Mills" });
    await user.click(within(thread).getByRole("button", { name: /^Close/ }));
    await user.click(await screen.findByRole("button", { name: "Answered" }));
    await user.click(screen.getByRole("button", { name: "Close conversation" }));
    await waitFor(() => expect(comms.closed).toEqual([{ id: "conv-1", reason: "Answered" }]));
  });

  it("leaves a colleague's conversation alone, unless you lead the team", async () => {
    await openInbox("shipper_agent", "/inbox?c=conv-3");
    expect(await screen.findByText(/Ravi Kumar is handling this conversation/)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Reply" })).not.toBeInTheDocument();
  });

  it("lets a team lead move it, with a reason", async () => {
    const { user, comms } = await openInbox("team_lead", "/inbox?c=conv-3");
    await user.click(await screen.findByRole("button", { name: /^Hand over/ }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("To"), "staff-team_lead");
    await user.click(within(dialog).getByRole("button", { name: "Hand over" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Give a reason");
    await user.type(within(dialog).getByLabelText("Reason"), "Ravi is off today");
    await user.click(within(dialog).getByRole("button", { name: "Hand over" }));
    await waitFor(() =>
      expect(comms.assigned).toEqual([
        { id: "conv-3", staffId: "staff-team_lead", reason: "Ravi is off today" },
      ]),
    );
  });

  it("lets QA read without replying or clearing the unread count", async () => {
    const { comms } = await openInbox("qa_auditor", "/inbox?c=conv-1");
    expect(
      await screen.findByText("Your role can read messages but not reply."),
    ).toBeInTheDocument();
    expect(comms.conversations[0]!.unreadCount).toBe(1);
  });
});
