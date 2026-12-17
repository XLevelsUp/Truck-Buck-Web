/**
 * Ops Console domain rules shared by the admin app (and later apps/api).
 *
 * The database is the enforcer: RLS policies, triggers and the ops_* functions
 * in supabase/migrations apply these rules. This module mirrors them so the UI
 * can hide what a role cannot do and ask for a reason before the database
 * refuses. Keep the two in sync; the SQL tests in supabase/tests and the unit
 * tests next to this file pin both sides.
 *
 * Access is permission-based: a role grants a set of `module.action` keys
 * (supabase/migrations/20261203090000_ops_permissions.sql). The nine desks
 * below are installed as fixed system roles; super admins can add custom ones.
 */
import { z } from "zod";

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

export const PERMISSION_ACTIONS = [
  "view",
  "create",
  "edit",
  "approve",
  "export",
  "see_phone",
  "manage",
  "listen",
] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

/** Module -> actions it supports. Mirrors the `permissions` catalogue. */
export const PERMISSION_MODULES = {
  leads: ["view", "edit", "see_phone"],
  transporter_leads: ["view", "edit", "see_phone"],
  privacy_requests: ["view", "edit", "see_phone"],
  enquiries: ["view", "create", "edit", "export"],
  quotes: ["view", "create", "edit", "approve"],
  bookings: ["view", "create", "edit", "approve", "export"],
  dispatch: ["view", "create", "edit", "approve"],
  trips: ["view", "create", "edit", "approve"],
  shippers: ["view", "create", "edit", "export", "see_phone"],
  transporters: ["view", "create", "edit", "approve", "export", "see_phone"],
  verification: ["view", "create", "edit", "approve"],
  pricing: ["view", "create", "edit", "approve"],
  tickets: ["view", "create", "edit", "approve", "export"],
  interactions: ["view", "create", "export", "listen"],
  tasks: ["view", "create", "edit"],
  finance: ["view", "create", "edit", "approve", "export"],
  templates: ["view", "create", "edit"],
  reports: ["view", "export"],
  staff: ["view", "create", "edit", "export"],
  roles: ["view", "manage"],
  audit: ["view", "export"],
  settings: ["view", "edit"],
} as const satisfies Record<string, readonly PermissionAction[]>;
export type PermissionModule = keyof typeof PERMISSION_MODULES;

/** Every permission key, e.g. `bookings.approve`. */
export const PERMISSION_KEYS: readonly string[] = Object.entries(PERMISSION_MODULES).flatMap(
  ([module, actions]) => actions.map((action) => `${module}.${action}`),
);

export function hasPermission(permissions: readonly string[], key: string): boolean {
  return permissions.includes(key);
}

// ---------------------------------------------------------------------------
// System roles (the nine desks)
// ---------------------------------------------------------------------------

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

/** Label for any role key, system or custom. */
export function roleLabel(key: string, name?: string | null): string {
  if (name) return name;
  return (STAFF_ROLE_LABELS as Record<string, string>)[key] ?? key.replaceAll("_", " ");
}

/**
 * Mirrors app.system_role_matrix(): SQL LIKE patterns over permission keys
 * (`%` = any text). Change both together.
 */
export const SYSTEM_ROLE_MATRIX: Record<StaffRole, { include: string[]; exclude: string[] }> = {
  super_admin: { include: ["%"], exclude: [] },
  ops_manager: { include: ["%"], exclude: ["roles.manage", "settings.edit", "finance.approve"] },
  team_lead: {
    include: [
      "leads.%",
      "transporter_leads.%",
      "enquiries.%",
      "quotes.%",
      "bookings.%",
      "dispatch.%",
      "trips.%",
      "shippers.view",
      "shippers.create",
      "shippers.edit",
      "shippers.see_phone",
      "transporters.view",
      "transporters.see_phone",
      "verification.view",
      "pricing.view",
      "tickets.%",
      "interactions.view",
      "interactions.create",
      "interactions.listen",
      "tasks.%",
      "templates.view",
      "reports.view",
      "staff.view",
      "roles.view",
    ],
    exclude: ["%.export"],
  },
  shipper_agent: {
    include: [
      "leads.view",
      "leads.edit",
      "leads.see_phone",
      "enquiries.view",
      "enquiries.create",
      "enquiries.edit",
      "quotes.view",
      "quotes.create",
      "quotes.edit",
      "bookings.view",
      "bookings.create",
      "bookings.edit",
      "shippers.view",
      "shippers.create",
      "shippers.edit",
      "shippers.see_phone",
      "pricing.view",
      "dispatch.view",
      "trips.view",
      "tickets.view",
      "tickets.create",
      "tickets.edit",
      "interactions.view",
      "interactions.create",
      "tasks.view",
      "tasks.edit",
      "templates.view",
      "staff.view",
      "roles.view",
    ],
    exclude: [],
  },
  dispatch_agent: {
    include: [
      "bookings.view",
      "dispatch.view",
      "dispatch.create",
      "dispatch.edit",
      "transporters.view",
      "transporters.see_phone",
      "shippers.view",
      "pricing.view",
      "trips.view",
      "tickets.view",
      "tickets.create",
      "interactions.view",
      "interactions.create",
      "tasks.view",
      "tasks.edit",
      "templates.view",
      "staff.view",
      "roles.view",
    ],
    exclude: [],
  },
  trip_agent: {
    include: [
      "bookings.view",
      "trips.view",
      "trips.create",
      "trips.edit",
      "dispatch.view",
      "transporters.view",
      "transporters.see_phone",
      "shippers.view",
      "tickets.view",
      "tickets.create",
      "tickets.edit",
      "interactions.view",
      "interactions.create",
      "tasks.view",
      "tasks.edit",
      "templates.view",
      "staff.view",
      "roles.view",
    ],
    exclude: [],
  },
  verification_agent: {
    include: [
      "transporter_leads.view",
      "transporter_leads.edit",
      "transporter_leads.see_phone",
      "transporters.view",
      "transporters.create",
      "transporters.edit",
      "transporters.see_phone",
      "verification.view",
      "verification.create",
      "verification.edit",
      "verification.approve",
      "tickets.view",
      "tickets.create",
      "interactions.view",
      "interactions.create",
      "tasks.view",
      "tasks.edit",
      "templates.view",
      "staff.view",
      "roles.view",
    ],
    exclude: [],
  },
  finance: {
    include: [
      "bookings.view",
      "trips.view",
      "shippers.view",
      "transporters.view",
      "pricing.view",
      "finance.%",
      "tickets.view",
      "tickets.create",
      "tickets.edit",
      "interactions.view",
      "interactions.create",
      "tasks.view",
      "tasks.edit",
      "reports.%",
      "templates.view",
      "staff.view",
      "roles.view",
    ],
    exclude: [],
  },
  qa_auditor: { include: ["%.view", "interactions.listen"], exclude: [] },
};

/** SQL LIKE semantics: `%` is any run of characters, `_` is any one character. */
function like(value: string, pattern: string): boolean {
  const regex = new RegExp(
    `^${pattern
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replaceAll("%", ".*")
      .replaceAll("_", ".")}$`,
  );
  return regex.test(value);
}

/** The permissions a system role grants (same expansion as app.install_system_roles). */
export function systemRolePermissions(role: StaffRole): string[] {
  const { include, exclude } = SYSTEM_ROLE_MATRIX[role];
  return PERMISSION_KEYS.filter(
    (key) => include.some((p) => like(key, p)) && !exclude.some((p) => like(key, p)),
  );
}

/**
 * Mirrors app.can_assign_role(): super admins (roles.manage) assign anything;
 * anyone else only roles strictly weaker than their own.
 */
export function canAssignRole(
  myPermissions: readonly string[],
  rolePermissions: readonly string[],
): boolean {
  if (myPermissions.includes("roles.manage")) return true;
  const subset = rolePermissions.every((key) => myPermissions.includes(key));
  const strict = myPermissions.some((key) => !rolePermissions.includes(key));
  return subset && strict;
}

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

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

/** Mirrors app.lead_module(): the permission module a lead type belongs to (DPDP purpose limitation). */
export function leadModule(type: string): "leads" | "transporter_leads" | "privacy_requests" {
  if (type === "account_deletion") return "privacy_requests";
  if (TRANSPORTER_LEAD_TYPES.includes(type)) return "transporter_leads";
  return "leads";
}

export function canReadLead(permissions: readonly string[], type: string): boolean {
  return hasPermission(permissions, `${leadModule(type)}.view`);
}

/** Change status or owner. */
export function canWorkLead(permissions: readonly string[], type: string): boolean {
  return hasPermission(permissions, `${leadModule(type)}.edit`);
}

/** Reveal the raw phone number (audited). */
export function canRevealLead(permissions: readonly string[], type: string): boolean {
  return hasPermission(permissions, `${leadModule(type)}.see_phone`);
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

// ---------------------------------------------------------------------------
// Screen-level capabilities (any of the listed permissions)
// ---------------------------------------------------------------------------

const CAPABILITIES = {
  "leads.view": ["leads.view", "transporter_leads.view", "privacy_requests.view"],
  "staff.view": ["staff.view"],
  "staff.manage": ["staff.create", "staff.edit"],
  "roles.manage": ["roles.manage"],
  "audit.view_all": ["audit.view"],
} as const satisfies Record<string, readonly string[]>;
export type Capability = keyof typeof CAPABILITIES;

export function can(
  permissions: readonly string[] | null | undefined,
  capability: Capability,
): boolean {
  if (!permissions) return false;
  return CAPABILITIES[capability].some((key) => permissions.includes(key));
}

/** Human lead reference: `LD-1042`. */
export function formatLeadRef(ref: number): string {
  return `LD-${ref}`;
}
