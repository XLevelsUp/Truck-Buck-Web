import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import type { ConsoleApi } from "@/data/console-api";
import { timeToPickup } from "@/lib/format";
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

const offersTable = () => screen.findByRole("table", { name: "Offers" });
const rowFor = async (name: string) =>
  within(await offersTable())
    .getAllByRole("row")
    .find((r) => r.textContent?.includes(name))!;

describe("dispatch formats", () => {
  it("says how long until pickup and how urgent it is", () => {
    const now = new Date("2026-12-05T10:00:00Z");
    expect(timeToPickup("2026-12-05T13:20:00Z", now)).toEqual({
      text: "in 3 h 20 min",
      tone: "soon",
    });
    expect(timeToPickup("2026-12-06T10:00:00Z", now)).toEqual({
      text: "in 24 h 0 min",
      tone: "ok",
    });
    expect(timeToPickup("2026-12-05T09:20:00Z", now)).toEqual({
      text: "40 min late",
      tone: "late",
    });
  });
});

describe("phase 5 dispatch desk", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("opens the first booking in the queue with ranked candidates and the score explained", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/dispatch", "dispatch_agent", fake.api);
    await signIn(user);

    const queue = await screen.findByRole("list", { name: "Dispatch queue" });
    expect(within(queue).getByText("TB-BK-000101")).toBeInTheDocument();
    const candidates = await screen.findByRole("table", { name: "Candidates" });
    const rows = within(candidates).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("Erode Roadways");
    expect(rows[2]).toHaveTextContent("Lane Carriers");

    await user.click(within(rows[1]!).getByRole("button", { name: /Why this score/ }));
    const why = screen.getByRole("list", { name: "Why Erode Roadways scores 54.0" });
    expect(within(why).getByText("Lane history")).toBeInTheDocument();
    expect(within(why).getByText("3 trips on this lane")).toBeInTheDocument();
    expect(within(why).getAllByRole("listitem")).toHaveLength(8);
  });

  it("offers at the target, records the acceptance and assigns a valid truck and driver", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/dispatch?booking=booking-d1", "dispatch_agent", fake.api);
    await signIn(user);

    await screen.findByRole("table", { name: "Candidates" });
    expect(screen.getByLabelText("Rate to offer (₹)")).toHaveValue("17600");
    await user.click(screen.getByRole("checkbox", { name: "Offer to Erode Roadways" }));
    await user.click(screen.getByRole("checkbox", { name: "Offer to Lane Carriers" }));
    // Keyboard: o sends the offer.
    await user.click(document.body);
    await user.keyboard("o");
    await waitFor(() =>
      expect(fake.dispatch.offered).toEqual([
        { transporterIds: ["tr-1", "tr-2"], ratePaise: 1_760_000, channel: "whatsapp" },
      ]),
    );

    const erode = await rowFor("Erode Roadways");
    await user.click(within(erode).getByRole("button", { name: "Accepted" }));
    await waitFor(() => expect(fake.dispatch.booking.status).toBe("accepted"));
    expect(fake.dispatch.offers.find((o) => o.transporterId === "tr-2")?.status).toBe("withdrawn");

    const assign = await screen.findByRole("region", {
      name: /Assign a truck from Erode Roadways/,
    });
    const truck = within(assign).getByLabelText("Truck");
    expect(
      within(truck).getByRole("option", { name: /TN33AB5012.*Documents not valid/ }),
    ).toBeDisabled();
    expect(
      within(assign).getByRole("option", { name: /Selvam.*Licence not valid/ }),
    ).toBeDisabled();
    await user.selectOptions(truck, "truck-1");
    await user.selectOptions(within(assign).getByLabelText("Driver"), "driver-1");
    await user.click(within(assign).getByRole("button", { name: "Assign truck" }));
    await waitFor(() =>
      expect(fake.dispatch.assigned).toEqual([{ truckId: "truck-1", driverId: "driver-1" }]),
    );
  });

  it("needs a reason to record a decline", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/dispatch?booking=booking-d1", "dispatch_agent", fake.api);
    await signIn(user);
    await user.click(await screen.findByRole("checkbox", { name: "Offer to Lane Carriers" }));
    await user.click(screen.getByRole("button", { name: /Offer to 1/ }));

    await user.click(
      within(await rowFor("Lane Carriers")).getByRole("button", { name: "Declined" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(fake.dispatch.responses).toHaveLength(0);
    await user.type(within(dialog).getByRole("textbox"), "No truck free");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(fake.dispatch.responses).toEqual([
        { offerId: "offer-tr-2", outcome: "declined", reason: "No truck free" },
      ]),
    );
  });

  it("sends a counter above the margin to a team lead, who approves it", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    const agent = renderApp("/dispatch?booking=booking-d1", "dispatch_agent", fake.api);
    await signIn(user);
    await user.click(await screen.findByRole("checkbox", { name: "Offer to Erode Roadways" }));
    await user.click(screen.getByRole("button", { name: /Offer to 1/ }));

    await user.click(
      within(await rowFor("Erode Roadways")).getByRole("button", { name: "Counter" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Their price (₹)"), "19000");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fake.dispatch.offers[0]?.counterRatePaise).toBe(1_900_000));

    await user.click(
      within(await rowFor("Erode Roadways")).getByRole("button", { name: "Accept counter" }),
    );
    expect(await screen.findByText(/less than the minimum margin/)).toBeInTheDocument();
    expect(fake.dispatch.booking.status).toBe("offered");
    await user.click(
      within(await rowFor("Erode Roadways")).getByRole("button", { name: "Ask approval" }),
    );
    const ask = await screen.findByRole("dialog");
    await user.type(within(ask).getByRole("textbox"), "Only truck free for this pickup");
    await user.click(within(ask).getByRole("button", { name: "Ask approval" }));
    await waitFor(() => expect(fake.dispatch.offers[0]?.approvalStatus).toBe("pending"));
    agent.unmount();

    renderApp("/bookings/approvals", "team_lead", fake.api);
    await signIn(user);
    const table = await screen.findByRole("table", { name: "Counter approvals" });
    expect(table).toHaveTextContent("TB-BK-000101");
    expect(table).toHaveTextContent("Only truck free for this pickup");
    await user.click(within(table).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(fake.dispatch.offers[0]?.approvalStatus).toBe("approved"));
  });

  it("lets a shipper agent see the desk but not offer", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/dispatch?booking=booking-d1", "shipper_agent", fake.api);
    await signIn(user);
    await screen.findByRole("table", { name: "Candidates" });
    expect(screen.getByRole("checkbox", { name: "Offer to Erode Roadways" })).toBeDisabled();
    expect(screen.queryByLabelText("Rate to offer (₹)")).not.toBeInTheDocument();
  });
});
