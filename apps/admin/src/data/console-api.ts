import type { LeadStatus } from "@truckbuck/types/ops";

import type { CallsApi } from "./calls-api";
import type { CommsApi } from "./comms-api";
import type { DeskApi } from "./desk-api";
import type { DirectoryApi } from "./directory-api";
import type { DispatchApi } from "./dispatch-api";
import type { FinanceApi } from "./finance-api";
import type { FoundationApi } from "./foundation-api";
import type { PilotApi } from "./pilot-api";
import type { TicketsApi } from "./tickets-api";
import type { TripsApi } from "./trips-api";

export type * from "./calls-api";
export type * from "./comms-api";
export type * from "./desk-api";
export type * from "./directory-api";
export type * from "./finance-api";
export type * from "./foundation-api";
export type * from "./pilot-api";
export type * from "./tickets-api";
export type * from "./trips-api";

/**
 * Everything the console reads and writes, behind one interface. The Supabase
 * implementation is the real one; unit tests pass a fake. Screens never touch
 * supabase-js directly, so swapping the backend (e.g. to apps/api) is one file.
 */

export interface LeadRow {
  id: string;
  ref: number;
  createdAt: string;
  updatedAt: string;
  type: string;
  name: string;
  phoneMasked: string;
  emailMasked: string | null;
  company: string | null;
  city: string | null;
  status: LeadStatus;
  assignedTo: string | null;
  isTest: boolean;
}

export interface LeadDetail extends LeadRow {
  clientAccountId: string;
  truckTypeSlug: string | null;
  pickupDate: string | null;
  weightTonnes: number | null;
  material: string | null;
  distanceKm: number | null;
  fareMinPaise: number | null;
  fareMaxPaise: number | null;
  pickup: unknown;
  drop: unknown;
  details: Record<string, unknown>;
  sourcePath: string | null;
  locale: string;
  consentContact: boolean;
  utm: Record<string, unknown>;
}

export interface LeadListParams {
  accountId: string;
  page: number;
  pageSize: number;
  status?: LeadStatus | "open";
  type?: string;
  assignedTo?: string;
}

export interface LeadUpdate {
  id: string;
  status?: LeadStatus;
  assignedTo?: string | null;
  reason?: string;
}

export type SearchKind =
  "lead" | "enquiry" | "shipper" | "transporter" | "vehicle" | "driver" | "booking" | "ticket";

export interface SearchResult {
  kind: SearchKind;
  /** Console path of the record to open, e.g. /bookings/<id>. */
  targetPath: string;
  ref: string | null;
  title: string;
  subtitle: string | null;
  status: string | null;
  updatedAt: string;
}

export interface AuditEntry {
  id: number;
  at: string;
  actorName: string;
  actorStaffRole: string | null;
  actorDbRole: string;
  tableName: string;
  rowId: string | null;
  action: "INSERT" | "UPDATE" | "DELETE" | "REVEAL" | "EXPORT";
  changed: string[] | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
}

export interface AuditParams {
  accountId: string;
  table?: string;
  rowId?: string;
  beforeId?: number;
  limit?: number;
}

export interface StaffMember {
  id: string;
  userId: string | null;
  email: string;
  fullName: string;
  roleId: string;
  teamId: string | null;
  active: boolean;
  updatedAt: string;
  languages: string[];
  skills: string[];
  shift: { start?: string; end?: string };
}

export interface Team {
  id: string;
  name: string;
}

export interface StaffInput {
  accountId: string;
  id: string | null;
  email: string;
  fullName: string;
  roleId: string;
  teamId: string | null;
  active: boolean;
  reason?: string;
  languages?: string[];
  skills?: string[];
  shift?: { start?: string; end?: string };
}

export interface Role {
  id: string;
  key: string;
  name: string;
  isSystem: boolean;
  permissions: readonly string[];
}

export interface ConsoleApi
  extends
    FoundationApi,
    DirectoryApi,
    DeskApi,
    DispatchApi,
    TripsApi,
    CommsApi,
    CallsApi,
    FinanceApi,
    TicketsApi,
    PilotApi {
  listLeads: (params: LeadListParams) => Promise<{ rows: LeadRow[]; total: number }>;
  getLead: (accountId: string, id: string) => Promise<LeadDetail | null>;
  leadStatusCounts: (accountId: string) => Promise<Record<LeadStatus, number>>;
  updateLead: (update: LeadUpdate) => Promise<void>;
  revealLeadContact: (
    id: string,
    reason: string,
  ) => Promise<{ phone: string; email: string | null }>;
  search: (accountId: string, query: string, signal?: AbortSignal) => Promise<SearchResult[]>;
  auditFeed: (params: AuditParams) => Promise<AuditEntry[]>;
  listStaff: (accountId: string) => Promise<StaffMember[]>;
  listTeams: (accountId: string) => Promise<Team[]>;
  listRoles: (accountId: string) => Promise<Role[]>;
  saveStaff: (input: StaffInput) => Promise<string>;
}
