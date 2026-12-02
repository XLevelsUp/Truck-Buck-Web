import { describe, expect, it } from "vitest";

import {
  assignableRoles,
  can,
  canReadLead,
  canWorkLead,
  LEAD_STATUSES,
  leadStatusNeedsReason,
  ReasonSchema,
  STAFF_ROLES,
} from "./ops";

describe("lead purpose rules (mirror app.lead_reader_roles)", () => {
  it("lets only managers and QA read account-deletion requests", () => {
    const readers = STAFF_ROLES.filter((role) => canReadLead(role, "account_deletion"));
    expect(readers).toEqual(["super_admin", "ops_manager", "qa_auditor"]);
  });

  it("routes transporter leads to verification, not the shipper desk", () => {
    expect(canReadLead("verification_agent", "transporter_application")).toBe(true);
    expect(canReadLead("shipper_agent", "transporter_application")).toBe(false);
    expect(canReadLead("verification_agent", "quote")).toBe(false);
    expect(canReadLead("shipper_agent", "quote")).toBe(true);
  });

  it("gives dispatch, trip and finance no lead access", () => {
    for (const role of ["dispatch_agent", "trip_agent", "finance"] as const) {
      expect(canReadLead(role, "quote")).toBe(false);
      expect(canReadLead(role, "transporter")).toBe(false);
    }
  });

  it("keeps QA read-only", () => {
    expect(canReadLead("qa_auditor", "quote")).toBe(true);
    expect(canWorkLead("qa_auditor", "quote")).toBe(false);
  });
});

describe("leadStatusNeedsReason (mirror app.lead_status_needs_reason)", () => {
  it("lets the normal forward path through without a reason", () => {
    expect(leadStatusNeedsReason("new", "contacted")).toBe(false);
    expect(leadStatusNeedsReason("contacted", "converted")).toBe(false);
    expect(leadStatusNeedsReason("new", "converted")).toBe(false);
  });

  it("asks for a reason when closing as lost or spam", () => {
    expect(leadStatusNeedsReason("new", "lost")).toBe(true);
    expect(leadStatusNeedsReason("contacted", "spam")).toBe(true);
  });

  it("asks for a reason when reopening a closed lead", () => {
    expect(leadStatusNeedsReason("converted", "contacted")).toBe(true);
    expect(leadStatusNeedsReason("lost", "new")).toBe(true);
    expect(leadStatusNeedsReason("spam", "contacted")).toBe(true);
  });

  it("never asks when the status does not change", () => {
    for (const status of LEAD_STATUSES) expect(leadStatusNeedsReason(status, status)).toBe(false);
  });
});

describe("capabilities", () => {
  it("limits staff management to super admins and ops managers", () => {
    expect(STAFF_ROLES.filter((role) => can(role, "staff.manage"))).toEqual([
      "super_admin",
      "ops_manager",
    ]);
    expect(can(null, "staff.view")).toBe(false);
  });

  it("stops ops managers assigning manager roles", () => {
    expect(assignableRoles("ops_manager")).not.toContain("super_admin");
    expect(assignableRoles("ops_manager")).not.toContain("ops_manager");
    expect(assignableRoles("ops_manager")).toContain("shipper_agent");
    expect(assignableRoles("super_admin")).toContain("ops_manager");
    expect(assignableRoles("shipper_agent")).toEqual([]);
  });

  it("opens the full audit log to managers and QA only", () => {
    expect(STAFF_ROLES.filter((role) => can(role, "audit.view_all"))).toEqual([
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
