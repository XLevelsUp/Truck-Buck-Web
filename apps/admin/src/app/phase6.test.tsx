import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import type { StaffRole } from "@truckbuck/types/ops";

import { MockAuthProvider } from "@/auth/mock-auth-provider";
import type { ConsoleApi } from "@/data/console-api";
import type { TripBoardItem, TripDetail } from "@/data/trips-api";
import { detentionText, sinceText } from "@/lib/format";
import { splitByCoordinates } from "@/lib/map/map-provider";
import { createFakeApi, membership } from "@/test/fixtures";
import {
  allowedMoves,
  flattenLanes,
  groupTrips,
  myCheckCalls,
  podOpen,
  ruleLabel,
} from "@/trips/trip-utils";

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

function trip(id: string, extra: Partial<TripBoardItem>): TripBoardItem {
  return {
    bookingId: id,
    tripId: `trip-${id}`,
    ref: id,
    status: "in_transit",
    exceptionFromState: null,
    shipperName: null,
    fromCity: "Erode",
    toCity: "Chennai",
    pickupWindowStart: "2026-12-08T04:00:00Z",
    vehicleNumber: null,
    driverName: null,
    driverPhoneMasked: null,
    transporterName: null,
    ownerId: null,
    ownerName: null,
    eta: null,
    delayRisk: "none",
    lastEventAt: null,
    lastSource: null,
    lastLocationText: null,
    lastLat: null,
    lastLng: null,
    nextCheckId: null,
    nextCheckDueAt: null,
    nextCheckRule: null,
    overdue: false,
    openExceptions: 0,
    driverUpdatesToReview: 0,
    detentionMinutes: 0,
    podStatus: null,
    ...extra,
  };
}

describe("trip tower helpers", () => {
  it("puts overdue and stopped trips in their own lanes, once each, most urgent first", () => {
    const lanes = groupTrips([
      trip("a", { status: "assigned" }),
      trip("b", { overdue: true, nextCheckDueAt: "2026-12-08T06:00:00Z" }),
      trip("c", { overdue: true, nextCheckDueAt: "2026-12-08T05:00:00Z" }),
      trip("d", { status: "exception", overdue: true }),
      trip("e", { status: "unloaded" }),
      trip("f", { status: "pod_collected" }),
    ]);
    const byKey = Object.fromEntries(lanes.map((l) => [l.key, l.trips.map((t) => t.bookingId)]));
    expect(byKey.overdue).toEqual(["c", "b"]);
    expect(byKey.exception).toEqual(["d"]);
    expect(byKey.to_pickup).toEqual(["a"]);
    expect(byKey.in_transit).toEqual([]);
    expect(byKey.pod_pending).toEqual(["e"]);
    expect(byKey.pod_to_verify).toEqual(["f"]);
    expect(flattenLanes(lanes).map((t) => t.bookingId)).toEqual(["c", "b", "d", "a", "e", "f"]);
  });

  it("builds my check-call queue from my trips and unowned ones, due soonest first", () => {
    const queue = myCheckCalls(
      [
        trip("mine-late", { ownerId: "me", nextCheckDueAt: "2026-12-08T09:00:00Z" }),
        trip("team", { ownerId: null, nextCheckDueAt: "2026-12-08T08:00:00Z" }),
        trip("theirs", { ownerId: "other", nextCheckDueAt: "2026-12-08T07:00:00Z" }),
        trip("none-due", { ownerId: "me" }),
      ],
      "me",
    );
    expect(queue.map((t) => t.bookingId)).toEqual(["team", "mine-late"]);
  });

  it("offers only allowed moves, and POD only once unloaded or after a rejection", () => {
    expect(
      allowedMoves([
        { to: "loaded", requiresReason: false, allowed: true },
        { to: "pod_collected", requiresReason: false, allowed: true },
        { to: "reached_drop", requiresReason: false, allowed: false },
      ]).map((m) => m.to),
    ).toEqual(["loaded"]);
    const detail = (status: string, podStatus?: "pending" | "rejected") =>
      ({
        booking: { status },
        pods: podStatus ? [{ status: podStatus }] : [],
      }) as unknown as TripDetail;
    expect(podOpen(detail("unloaded"))).toBe(true);
    expect(podOpen(detail("pod_collected", "pending"))).toBe(false);
    expect(podOpen(detail("pod_collected", "rejected"))).toBe(true);
    expect(podOpen(detail("in_transit"))).toBe(false);
  });

  it("formats detention, last update and check-call rules", () => {
    expect(detentionText(0)).toBe("none");
    expect(detentionText(45)).toBe("45 min");
    expect(detentionText(120)).toBe("2 h");
    expect(detentionText(80)).toBe("1 h 20 min");
    const now = new Date("2026-12-08T10:00:00Z");
    expect(sinceText(null, null, now)).toBe("no update yet");
    expect(sinceText("2026-12-08T08:00:00Z", "whatsapp", now)).toBe("2 h ago · WhatsApp");
    expect(sinceText("2026-12-08T09:55:00Z", "call", now)).toBe("5 min ago · call");
    expect(ruleLabel("loading_end")).toBe("Loading should be done");
    expect(ruleLabel(null)).toBe("—");
  });

  it("puts trips without valid coordinates in the side list instead of the map", () => {
    const { located, unlocated } = splitByCoordinates([
      trip("gps", { lastLat: 12.9, lastLng: 77.6 }),
      trip("none", {}),
      trip("bad", { lastLat: 120, lastLng: 77 }),
    ]);
    expect(located.map((t) => t.bookingId)).toEqual(["gps"]);
    expect(unlocated.map((t) => t.bookingId)).toEqual(["none", "bad"]);
  });
});

describe("phase 6 trip tower", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("shows the overdue trip on top and logs a check-call that moves the trip", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/trips", "trip_agent", fake.api);
    await signIn(user);

    const overdue = await screen.findByRole("list", { name: "Overdue" });
    expect(within(overdue).getByText("TB-BK-000202")).toBeInTheDocument();
    expect(within(overdue).getByText(/\+91 ••••••0012/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "To pickup" })).toHaveTextContent("TB-BK-000201");

    // j walks the board in lane order: the overdue trip first, then the one going to pickup.
    await user.keyboard("j");
    await screen.findByRole("region", { name: "Trip" });
    await user.keyboard("j");
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Trip" })).toHaveTextContent("TB-BK-000201"),
    );

    await user.keyboard("c");
    const dialog = await screen.findByRole("dialog", { name: /Check-call: TB-BK-000201/ });
    await user.selectOptions(within(dialog).getByLabelText("Outcome"), "reached");
    await user.selectOptions(within(dialog).getByLabelText("Move the trip to"), "reached_pickup");
    await user.type(within(dialog).getByLabelText("Location"), "SIPCOT gate 2");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    // The toast, and the new status event in the timeline with where it was logged.
    expect(await screen.findByText("Moved to Reached pickup")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Timeline" })).toHaveTextContent(
        "Moved to Reached pickup · SIPCOT gate 2",
      ),
    );
    expect(fake.trips.updates).toEqual([
      expect.objectContaining({
        bookingId: "booking-t1",
        checkCallId: "cc-booking-t1",
        outcome: "reached",
        stateTo: "reached_pickup",
        locationText: "SIPCOT gate 2",
        notifyShipper: true,
        source: "call",
      }),
    ]);
    expect(fake.trips.trips.find((t) => t.bookingId === "booking-t1")?.status).toBe(
      "reached_pickup",
    );
  });

  it("raises a breakdown that stops the trip; only a team lead may resume it", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    fake.trips.canApprove = false;
    renderApp("/trips?booking=booking-t2", "trip_agent", fake.api);
    await signIn(user);
    await screen.findByRole("region", { name: "Trip" });

    await user.keyboard("e");
    const dialog = await screen.findByRole("dialog", { name: /Raise an exception/ });
    await user.selectOptions(within(dialog).getByLabelText("What went wrong"), "breakdown");
    expect(within(dialog).getByText("Driver and load safe")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Raise" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Say what happened");
    await user.type(within(dialog).getByLabelText("What happened"), "Clutch gone near Hosur");
    await user.click(within(dialog).getByRole("button", { name: "Raise" }));

    await screen.findByText("Breakdown: trip stopped");
    expect(fake.trips.trips.find((t) => t.bookingId === "booking-t2")?.status).toBe("exception");
    const panel = await screen.findByRole("region", { name: /Exceptions/ });
    expect(
      within(panel).getByText("A team lead resolves this and resumes the trip."),
    ).toBeVisible();
    expect(within(panel).queryByRole("button", { name: /Resolve/ })).not.toBeInTheDocument();
  });

  it("takes the POD once unloaded and a team lead verifies it from approvals", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    const t1 = fake.trips.trips.find((t) => t.bookingId === "booking-t1")!;
    t1.status = "unloaded";
    const view = renderApp("/trips?booking=booking-t1", "trip_agent", fake.api);
    await signIn(user);
    await screen.findByRole("region", { name: "Trip" });

    await user.keyboard("p");
    const dialog = await screen.findByRole("dialog", { name: /POD: TB-BK-000201/ });
    await user.click(within(dialog).getByRole("button", { name: "Submit POD" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Attach the POD");
    const file = new File(["jpeg"], "pod.jpg", { type: "image/jpeg" });
    await user.upload(within(dialog).getByLabelText("POD files"), file);
    await user.type(within(dialog).getByLabelText("Received by"), "Store keeper Anand");
    await user.type(within(dialog).getByLabelText("Packages received"), "38");
    await user.click(within(dialog).getByRole("button", { name: "Submit POD" }));

    await screen.findByText("POD submitted: waiting for a team lead to verify");
    expect(t1.status).toBe("pod_collected");
    expect(fake.trips.pods[0]?.input).toMatchObject({
      accountId: "acc-1",
      receivedBy: "Store keeper Anand",
      packagesReceived: 38,
    });
    view.unmount();

    renderApp("/bookings/approvals", "team_lead", fake.api);
    await signIn(user);
    const table = await screen.findByRole("table", { name: "PODs to verify" });
    expect(table).toHaveTextContent("TB-BK-000201");
    expect(table).toHaveTextContent("38 / 40");
    await user.click(within(table).getByRole("button", { name: "Verify" }));
    await screen.findByText("POD verified: delivery message queued");
    expect(fake.trips.pods[0]?.status).toBe("verified");
  });

  it("shows a new tracking link once, with a copy button", async () => {
    const user = userEvent.setup();
    const fake = createFakeApi();
    renderApp("/trips?booking=booking-t2", "trip_agent", fake.api);
    await signIn(user);
    const panel = await screen.findByRole("region", { name: "Tracking link" });
    await user.click(within(panel).getByRole("button", { name: "New link" }));
    const dialog = await screen.findByRole("dialog", { name: "New tracking link" });
    await user.click(within(dialog).getByRole("button", { name: "Create link" }));
    expect(await within(dialog).findByLabelText("Link")).toHaveValue(
      "https://truckbuck.in/track/tok123",
    );
    expect(within(dialog).getByRole("button", { name: "Copy link" })).toBeInTheDocument();
    expect(fake.trips.links).toEqual([{ id: "link-1", bookingId: "booking-t2", revoked: false }]);
  });

  it("lists the trips shortcuts in the help dialog", async () => {
    const user = userEvent.setup();
    renderApp("/trips", "trip_agent", createFakeApi().api);
    await signIn(user);
    await screen.findByRole("list", { name: "Overdue" });
    await user.keyboard("?");
    const group = await screen.findByRole("heading", { name: "Trips" });
    expect(group).toBeInTheDocument();
    expect(screen.getByText("Log a check-call")).toBeInTheDocument();
  });
});
