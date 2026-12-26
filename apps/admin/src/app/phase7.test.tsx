import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import { messageStatusLabel } from "@/comms/comms-utils";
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

describe("message status labels", () => {
  it("says what happened in words, not only colour", () => {
    expect(messageStatusLabel({ status: "queued", direction: "outbound" })).toBe("Sending");
    expect(messageStatusLabel({ status: "held", direction: "outbound" })).toBe("Needs you");
    expect(messageStatusLabel({ status: "failed", direction: "outbound" })).toBe("Not delivered");
    expect(messageStatusLabel({ status: "read", direction: "outbound" })).toBe("Read");
    expect(messageStatusLabel({ status: null, direction: "inbound" })).toBe("Received");
  });
});

describe("phase 7 messages panel", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("shows a booking's messages with masked numbers and why one is held", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    fake.comms.messages.forEach((m) => {
      if (m.bookingId) m.bookingId = "booking-1";
    });
    renderApp("/bookings/booking-1", "trip_agent", fake.api);
    await signIn(user);

    const list = await screen.findByRole("list", { name: "Messages" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(within(items[0]!).getByText("Needs you")).toBeInTheDocument();
    expect(
      within(items[0]!).getByText("No WhatsApp consent from this contact"),
    ).toBeInTheDocument();
    expect(within(items[1]!).getByText("Delivered")).toBeInTheDocument();
    expect(list).toHaveTextContent("+91 •••••• 3210");
    expect(list).not.toHaveTextContent(/\+91\d{10}/);
  });

  it("sends a held message again with a reason", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    fake.comms.messages.forEach((m) => {
      if (m.bookingId) m.bookingId = "booking-1";
    });
    renderApp("/bookings/booking-1", "trip_agent", fake.api);
    await signIn(user);

    const list = await screen.findByRole("list", { name: "Messages" });
    await user.click(within(list).getByRole("button", { name: "Send again" }));
    const dialog = await screen.findByRole("dialog", { name: "Send this message again" });
    await user.click(within(dialog).getByRole("button", { name: "Consent given on the call" }));
    await user.click(within(dialog).getByRole("button", { name: "Send again" }));

    await waitFor(() =>
      expect(fake.comms.retries).toEqual([{ id: "msg-held", reason: "Consent given on the call" }]),
    );
    expect(await within(list).findByText("Sending")).toBeInTheDocument();
  });

  it("sends a queued message now", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    fake.comms.messages.forEach((m) => {
      if (m.bookingId) m.bookingId = "booking-1";
    });
    fake.comms.messages[0]!.status = "queued";
    fake.comms.messages[0]!.lastError = null;
    renderApp("/bookings/booking-1", "trip_agent", fake.api);
    await signIn(user);

    const list = await screen.findByRole("list", { name: "Messages" });
    await user.click(within(list).getByRole("button", { name: "Send now" }));
    await waitFor(() => expect(fake.comms.sentNow).toEqual(["msg-held"]));
    expect(await within(list).findAllByText("Sent")).not.toHaveLength(0);
  });

  it("lets QA read messages but not act on them", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    fake.comms.messages.forEach((m) => {
      if (m.bookingId) m.bookingId = "booking-1";
    });
    renderApp("/bookings/booking-1", "qa_auditor", fake.api);
    await signIn(user);

    const list = await screen.findByRole("list", { name: "Messages" });
    // Only the audited attachment opener: nothing that sends or cancels.
    expect(
      within(list)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Open attachment"]);
  });

  it("shows a reply as received and opens its attachment through the audited link", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    fake.comms.messages.forEach((m) => {
      if (m.bookingId) m.bookingId = "booking-1";
    });
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(new Blob(["x"]))));
    const createUrl = vi.fn(() => "blob:local");
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }),
    );
    try {
      renderApp("/bookings/booking-1", "trip_agent", fake.api);
      await signIn(user);
      const list = await screen.findByRole("list", { name: "Messages" });
      const reply = within(list).getAllByRole("listitem")[2]!;
      expect(within(reply).getByText("Received")).toBeInTheDocument();
      expect(reply).toHaveTextContent("From +91 •••••• 3210");
      await user.click(within(reply).getByRole("button", { name: "Open attachment" }));
      await waitFor(() => expect(fake.comms.mediaOpened).toEqual(["msg-reply"]));
      await waitFor(() => expect(open).toHaveBeenCalledWith("blob:local", "_blank", "noopener"));
    } finally {
      open.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
