import type { AuditParams, LeadListParams } from "./console-api";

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
};
