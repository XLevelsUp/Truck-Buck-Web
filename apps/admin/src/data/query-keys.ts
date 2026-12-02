import type { AuditParams, LeadListParams } from "./console-api";
import type { RecordListParams } from "./foundation-api";

/** Every key starts with the account id, so an account switch can never reuse another's cache. */
export const queryKeys = {
  leads: (params: LeadListParams) => [params.accountId, "leads", params] as const,
  leadsAll: (accountId: string) => [accountId, "leads"] as const,
  lead: (accountId: string, id: string) => [accountId, "lead", id] as const,
  leadCounts: (accountId: string) => [accountId, "lead-counts"] as const,
  search: (accountId: string, query: string) => [accountId, "search", query] as const,
  audit: (params: AuditParams) => [params.accountId, "audit", params] as const,
  auditAll: (accountId: string) => [accountId, "audit"] as const,
  staff: (accountId: string) => [accountId, "staff"] as const,
  teams: (accountId: string) => [accountId, "teams"] as const,
  roles: (accountId: string) => [accountId, "roles"] as const,
  notifications: (accountId: string) => [accountId, "notifications"] as const,
  myStatus: (staffId: string) => ["status", staffId] as const,
  records: (params: RecordListParams) =>
    [params.accountId, "records", params.screen, params] as const,
  recordsAll: (accountId: string, screen: string) => [accountId, "records", screen] as const,
  record: (accountId: string, screen: string, id: string) =>
    [accountId, "record", screen, id] as const,
  savedViews: (accountId: string, screen: string) => [accountId, "saved-views", screen] as const,
  sessions: (accountId: string, staffId: string) => [accountId, "sessions", staffId] as const,
  settings: (accountId: string) => [accountId, "settings"] as const,
  holidays: (accountId: string) => [accountId, "holidays"] as const,
};
