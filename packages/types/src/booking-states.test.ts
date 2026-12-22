import { describe, expect, it } from "vitest";

import { allowedTransitions, BOOKING_STATES, BOOKING_TRANSITIONS, isRef } from "./booking-states";
import { STAFF_ROLES, systemRolePermissions } from "./ops";

describe("booking state machine (mirror of booking_transitions)", () => {
  it("has 18 states and 45 transitions, like the database", () => {
    expect(BOOKING_STATES).toHaveLength(18);
    expect(BOOKING_TRANSITIONS).toHaveLength(45);
    const pairs = BOOKING_TRANSITIONS.map((t) => `${t.from}>${t.to}`);
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it("gives every transition an owner role that can also see bookings", () => {
    for (const t of BOOKING_TRANSITIONS) {
      const owners = STAFF_ROLES.filter((role) => {
        const perms = systemRolePermissions(role);
        return perms.includes(t.permission) && perms.includes("bookings.view");
      });
      expect(owners, `${t.from} -> ${t.to}`).not.toHaveLength(0);
    }
  });

  it("never leaves a terminal state", () => {
    const terminal = BOOKING_STATES.filter((s) => s.terminal).map((s) => s.key);
    expect(BOOKING_TRANSITIONS.filter((t) => (terminal as string[]).includes(t.from))).toEqual([]);
  });

  it("requires a reason for every cancellation and exception move", () => {
    for (const t of BOOKING_TRANSITIONS) {
      if (t.to === "cancelled" || t.to === "exception" || t.from === "exception") {
        expect(t.requiresReason, `${t.from} -> ${t.to}`).toBe(true);
      }
    }
  });

  it("routes each desk to its own next steps", () => {
    const next = (
      role: (typeof STAFF_ROLES)[number],
      from: (typeof BOOKING_STATES)[number]["key"],
    ) => allowedTransitions(from, systemRolePermissions(role)).map((t) => t.to);
    expect(next("dispatch_agent", "confirmed")).toEqual(["offered"]); // exceptions belong to the trip desk
    expect(next("trip_agent", "loaded")).toEqual(["in_transit", "exception"]);
    expect(next("trip_agent", "pod_collected")).toEqual(["exception"]); // verifying POD needs approval
    expect(next("team_lead", "pod_collected")).toContain("pod_verified");
    expect(next("finance", "paid")).toEqual(["settled"]);
    expect(next("shipper_agent", "assigned")).toEqual([]); // late cancellation needs approval
    expect(next("shipper_agent", "requested")).toEqual(["confirmed", "cancelled"]); // portal requests
  });

  it("resumes an exception only to where it came from", () => {
    const moves = allowedTransitions(
      "exception",
      systemRolePermissions("ops_manager"),
      "in_transit",
    ).map((t) => t.to);
    expect(moves.sort()).toEqual(["cancelled", "in_transit"]);
  });

  it("recognises human references", () => {
    expect(isRef("TB-BK-000123", "booking")).toBe(true);
    expect(isRef("TB-SH-000001")).toBe(true);
    expect(isRef("TB-BK-123", "booking")).toBe(false);
    expect(isRef("TB-SH-000001", "booking")).toBe(false);
  });
});
