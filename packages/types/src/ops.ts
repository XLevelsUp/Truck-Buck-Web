/**
 * Ops Console domain rules shared by the admin app (and later apps/api).
 *
 * The database is the enforcer: RLS policies and triggers in
 * supabase/migrations/20261202090*_ops_*.sql apply these same rules. This
 * module mirrors them so the UI can hide what a role cannot do and ask for a
 * reason before the database refuses. Keep the two in sync; the RLS tests in
 * supabase/tests/rls and the unit tests in ops.test.ts pin both sides.
 */
import { z } from "zod";

export const STAFF_ROLES = [
  "super_admin",
  "ops_manager",
  "team_lead",
  "shipper_agent",
  "dispatch_agent",
  "trip_agent",
  "verification_agent",
  "finance",
  "qa_auditor",
] as const;
export const StaffRoleSchema = z.enum(STAFF_ROLES);
export type StaffRole = z.infer<typeof StaffRoleSchema>;

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  super_admin: "Super admin",
  ops_manager: "Ops manager",
  team_lead: "Team lead",
  shipper_agent: "Shipper desk",
  dispatch_agent: "Dispatch",
  trip_agent: "Trip tracking",
  verification_agent: "Verification",
  finance: "Finance",
  qa_auditor: "QA / auditor",
};

export const LEAD_STATUSES = ["new", "contacted", "converted", "lost", "spam"] as const;
export const LeadStatusSchema = z.enum(LEAD_STATUSES);
export type LeadStatus = z.infer<typeof LeadStatusSchema>;

export const LEAD_TYPES = [
  "quote",
  "callback",
  "business",
  "business_enquiry",
  "contact",
  "grievance",
  "transporter",
  "transporter_application",
  "driver_waitlist",
  "account_deletion",
] as const;
export const LeadTypeSchema = z.enum(LEAD_TYPES);
export type LeadType = z.infer<typeof LeadTypeSchema>;

export const LEAD_TYPE_LABELS: Record<LeadType, string> = {
  quote: "Quote",
  callback: "Callback",
  business: "Business",
  business_enquiry: "Business enquiry",
  contact: "Contact form",
  grievance: "Grievance",
  transporter: "Transporter",
  transporter_application: "Transporter application",
  driver_waitlist: "Driver waitlist",
  account_deletion: "Account deletion",
};

const TRANSPORTER_LEAD_TYPES: readonly string[] = [
  "transporter",
  "transporter_application",
  "driver_waitlist",
];

/** Mirrors app.lead_reader_roles(): who may read a lead of this type (DPDP purpose limitation). */
export function leadReaderRoles(type: string): readonly StaffRole[] {
  if (type === "account_deletion") return ["super_admin", "ops_manager", "qa_auditor"];
  if (TRANSPORTER_LEAD_TYPES.includes(type)) {
    return ["super_admin", "ops_manager", "team_lead", "verification_agent", "qa_auditor"];
  }
  return ["super_admin", "ops_manager", "team_lead", "shipper_agent", "qa_auditor"];
}

export function canReadLead(role: StaffRole, type: string): boolean {
  return leadReaderRoles(type).includes(role);
}

/** Mirrors app.can_work_lead(): change status/assignee and reveal contact details. QA is read-only. */
export function canWorkLead(role: StaffRole, type: string): boolean {
  return role !== "qa_auditor" && canReadLead(role, type);
}

/** Mirrors app.lead_status_needs_reason(): overrides (lost/spam, or leaving a closed state) need a reason. */
export function leadStatusNeedsReason(from: LeadStatus, to: LeadStatus): boolean {
  if (from === to) return false;
  return (
    to === "lost" || to === "spam" || from === "converted" || from === "lost" || from === "spam"
  );
}

/** Minimum length the database accepts for a reason (audit.require_reason, ops_* RPCs). */
export const REASON_MIN_LENGTH = 5;

export const ReasonSchema = z
  .string()
  .trim()
  .min(REASON_MIN_LENGTH, `Give a reason of at least ${REASON_MIN_LENGTH} characters`)
  .max(500, "Keep the reason under 500 characters");

/** Capabilities that gate screens and actions. Mirrors the RLS policies and RPC checks. */
export type Capability =
  "leads.view" | "staff.view" | "staff.manage" | "staff.manage_managers" | "audit.view_all";

const CAPABILITIES: Record<Capability, readonly StaffRole[]> = {
  // Anyone who can read at least one lead type.
  "leads.view": [
    "super_admin",
    "ops_manager",
    "team_lead",
    "shipper_agent",
    "verification_agent",
    "qa_auditor",
  ],
  "staff.view": STAFF_ROLES,
  "staff.manage": ["super_admin", "ops_manager"],
  "staff.manage_managers": ["super_admin"],
  "audit.view_all": ["super_admin", "ops_manager", "qa_auditor"],
};

export function can(role: StaffRole | null | undefined, capability: Capability): boolean {
  return role != null && CAPABILITIES[capability].includes(role);
}

/** Roles a manager may assign (ops_save_staff refuses the rest). */
export function assignableRoles(role: StaffRole): readonly StaffRole[] {
  if (can(role, "staff.manage_managers")) return STAFF_ROLES;
  if (can(role, "staff.manage")) {
    return STAFF_ROLES.filter((r) => r !== "super_admin" && r !== "ops_manager");
  }
  return [];
}

/** Human lead reference: `LD-1042`. */
export function formatLeadRef(ref: number): string {
  return `LD-${ref}`;
}
