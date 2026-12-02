import { describe, expect, it } from "vitest";

import {
  can,
  canAssignRole,
  canReadLead,
  canRevealLead,
  canWorkLead,
  LEAD_STATUSES,
  leadStatusNeedsReason,
  PERMISSION_KEYS,
  ReasonSchema,
  STAFF_ROLES,
  type StaffRole,
  systemRolePermissions,
} from "./ops";

const perms = (role: StaffRole) => systemRolePermissions(role);

describe("permission catalogue", () => {
  it("has 80 module.action keys, all unique", () => {
    expect(PERMISSION_KEYS).toHaveLength(80);
    expect(new Set(PERMISSION_KEYS).size).toBe(80);
  });

  it("expands system roles to the same counts the database installs", () => {
    // Pinned against `select key, count(*) from roles join role_permissions ...` after migration.
    const counts = Object.fromEntries(STAFF_ROLES.map((role) => [role, perms(role).length]));
    expect(counts).toEqual({
      super_admin: 80,
      ops_manager: 77,
      team_lead: 46,
      shipper_agent: 29,
      dispatch_agent: 18,
      trip_agent: 18,
      verification_agent: 20,
      finance: 22,
      qa_auditor: 22,
    });
  });
});

describe("lead purpose rules (mirror app.lead_module)", () => {
  it("lets only managers and QA read account-deletion requests", () => {
    const readers = STAFF_ROLES.filter((role) => canReadLead(perms(role), "account_deletion"));
    expect(readers).toEqual(["super_admin", "ops_manager", "qa_auditor"]);
  });

  it("routes transporter leads to verification, not the shipper desk", () => {
    expect(canReadLead(perms("verification_agent"), "transporter_application")).toBe(true);
    expect(canReadLead(perms("shipper_agent"), "transporter_application")).toBe(false);
    expect(canReadLead(perms("verification_agent"), "quote")).toBe(false);
    expect(canReadLead(perms("shipper_agent"), "quote")).toBe(true);
  });

  it("gives dispatch, trip and finance no lead access", () => {
    for (const role of ["dispatch_agent", "trip_agent", "finance"] as const) {
      expect(canReadLead(perms(role), "quote")).toBe(false);
      expect(canReadLead(perms(role), "transporter")).toBe(false);
    }
  });

  it("keeps QA read-only and without phone numbers", () => {
    expect(canReadLead(perms("qa_auditor"), "quote")).toBe(true);
    expect(canWorkLead(perms("qa_auditor"), "quote")).toBe(false);
    expect(canRevealLead(perms("qa_auditor"), "quote")).toBe(false);
    expect(perms("qa_auditor").some((key) => key.endsWith(".see_phone"))).toBe(false);
  });
});

describe("leadStatusNeedsReason (mirror app.lead_status_needs_reason)", () => {
  it("lets the normal forward path through without a reason", () => {
    expect(leadStatusNeedsReason("new", "contacted")).toBe(false);
    expect(leadStatusNeedsReason("contacted", "converted")).toBe(false);
  });

  it("asks for a reason when closing as lost or spam, or reopening", () => {
    expect(leadStatusNeedsReason("new", "lost")).toBe(true);
    expect(leadStatusNeedsReason("contacted", "spam")).toBe(true);
    expect(leadStatusNeedsReason("converted", "contacted")).toBe(true);
    expect(leadStatusNeedsReason("lost", "new")).toBe(true);
  });

  it("never asks when the status does not change", () => {
    for (const status of LEAD_STATUSES) expect(leadStatusNeedsReason(status, status)).toBe(false);
  });
});

describe("staff and role management", () => {
  it("limits staff management to super admins and ops managers", () => {
    expect(STAFF_ROLES.filter((role) => can(perms(role), "staff.manage"))).toEqual([
      "super_admin",
      "ops_manager",
    ]);
    expect(can(null, "staff.view")).toBe(false);
  });

  it("lets ops managers assign only weaker roles (mirror app.can_assign_role)", () => {
    const manager = perms("ops_manager");
    expect(canAssignRole(manager, perms("shipper_agent"))).toBe(true);
    expect(canAssignRole(manager, perms("ops_manager"))).toBe(false);
    expect(canAssignRole(manager, perms("super_admin"))).toBe(false);
    expect(canAssignRole(perms("super_admin"), perms("ops_manager"))).toBe(true);
  });

  it("keeps payout approval with finance (maker-checker), not ops managers", () => {
    expect(perms("finance")).toContain("finance.approve");
    expect(perms("ops_manager")).not.toContain("finance.approve");
  });

  it("opens the whole audit log to managers and QA only", () => {
    expect(STAFF_ROLES.filter((role) => can(perms(role), "audit.view_all"))).toEqual([
      "super_admin",
      "ops_manager",
      "qa_auditor",
    ]);
  });
});

describe("ReasonSchema", () => {
  it("requires at least 5 characters after trimming", () => {
    expect(ReasonSchema.safeParse("  ok  ").success).toBe(false);
    expect(ReasonSchema.parse("  Customer cancelled  ")).toBe("Customer cancelled");
  });
});
