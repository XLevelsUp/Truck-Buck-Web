import { LEAD_STATUSES, type LeadStatus, LeadStatusSchema } from "@truckbuck/types/ops";

import { unwrap, unwrapRequired, unwrapRows } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";

import type {
  AuditEntry,
  ConsoleApi,
  LeadDetail,
  LeadRow,
  SearchResult,
  StaffMember,
} from "./console-api";
import { createSupabaseCallsApi } from "./supabase-calls-api";
import { createSupabaseCommsApi } from "./supabase-comms-api";
import { createSupabaseDeskApi } from "./supabase-desk-api";
import { createSupabaseDirectoryApi } from "./supabase-directory-api";
import { createSupabaseDispatchApi } from "./supabase-dispatch-api";
import { createSupabaseFinanceApi } from "./supabase-finance-api";
import { createSupabaseFoundationApi } from "./supabase-foundation-api";
import { createSupabasePilotApi } from "./supabase-pilot-api";
import { createSupabaseTicketsApi } from "./supabase-tickets-api";
import { createSupabaseTripsApi } from "./supabase-trips-api";

// Staff may not select phone_e164/email (column grants): always list columns.
const LEAD_ROW_COLUMNS =
  "id, ref, created_at, updated_at, type, name, phone_masked, email_masked, company, city, status, assigned_to, is_test";
const LEAD_DETAIL_COLUMNS = `${LEAD_ROW_COLUMNS}, client_account_id, truck_type_slug, pickup_date, weight_tonnes, material, distance_km, fare_min_paise, fare_max_paise, pickup, drop, details, source_path, locale, consent_contact, utm`;

const OPEN_STATUSES: LeadStatus[] = ["new", "contacted"];

interface LeadRowRecord {
  id: string;
  ref: number;
  created_at: string;
  updated_at: string;
  type: string;
  name: string;
  phone_masked: string | null;
  email_masked: string | null;
  company: string | null;
  city: string | null;
  status: string;
  assigned_to: string | null;
  is_test: boolean;
}

function toLeadRow(record: LeadRowRecord): LeadRow {
  return {
    id: record.id,
    ref: record.ref,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    type: record.type,
    name: record.name,
    phoneMasked: record.phone_masked ?? "",
    emailMasked: record.email_masked,
    company: record.company,
    city: record.city,
    status: LeadStatusSchema.parse(record.status),
    assignedTo: record.assigned_to,
    isTest: record.is_test,
  };
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function createSupabaseConsoleApi(supabase: OpsSupabase): ConsoleApi {
  return {
    async listLeads({ accountId, page, pageSize, status, type, assignedTo }) {
      let query = supabase
        .from("leads")
        .select(LEAD_ROW_COLUMNS, { count: "exact" })
        .eq("client_account_id", accountId)
        .order("created_at", { ascending: false })
        .range(page * pageSize, page * pageSize + pageSize - 1);
      if (status === "open") query = query.in("status", OPEN_STATUSES);
      else if (status) query = query.eq("status", status);
      if (type) query = query.eq("type", type);
      if (assignedTo) query = query.eq("assigned_to", assignedTo);
      const result = await query;
      const rows = unwrap(result) as LeadRowRecord[];
      return { rows: rows.map(toLeadRow), total: result.count ?? rows.length };
    },

    async getLead(accountId, id) {
      const result = await supabase
        .from("leads")
        .select(LEAD_DETAIL_COLUMNS)
        .eq("client_account_id", accountId)
        .eq("id", id)
        .maybeSingle();
      const record = unwrap(result) as
        | (LeadRowRecord & {
            client_account_id: string;
            truck_type_slug: string | null;
            pickup_date: string | null;
            weight_tonnes: number | null;
            material: string | null;
            distance_km: number | null;
            fare_min_paise: number | null;
            fare_max_paise: number | null;
            pickup: unknown;
            drop: unknown;
            details: unknown;
            source_path: string | null;
            locale: string;
            consent_contact: boolean;
            utm: unknown;
          })
        | null;
      if (!record) return null;
      const detail: LeadDetail = {
        ...toLeadRow(record),
        clientAccountId: record.client_account_id,
        truckTypeSlug: record.truck_type_slug,
        pickupDate: record.pickup_date,
        weightTonnes: record.weight_tonnes,
        material: record.material,
        distanceKm: record.distance_km,
        fareMinPaise: record.fare_min_paise,
        fareMaxPaise: record.fare_max_paise,
        pickup: record.pickup,
        drop: record.drop,
        details: asObject(record.details),
        sourcePath: record.source_path,
        locale: record.locale,
        consentContact: record.consent_contact,
        utm: asObject(record.utm),
      };
      return detail;
    },

    async leadStatusCounts(accountId) {
      const counts = await Promise.all(
        LEAD_STATUSES.map(async (status) => {
          const result = await supabase
            .from("leads")
            .select("id", { count: "exact", head: true })
            .eq("client_account_id", accountId)
            .eq("status", status);
          unwrap(result);
          return [status, result.count ?? 0] as const;
        }),
      );
      return Object.fromEntries(counts) as Record<LeadStatus, number>;
    },

    async updateLead({ id, status, assignedTo, reason }) {
      unwrap(
        await supabase.rpc("ops_update_lead", {
          p_id: id,
          ...(status ? { p_status: status } : {}),
          ...(assignedTo ? { p_assigned_to: assignedTo } : {}),
          ...(assignedTo === null ? { p_unassign: true } : {}),
          ...(reason ? { p_reason: reason } : {}),
        }),
      );
    },

    async revealLeadContact(id, reason) {
      const rows = unwrapRows(
        await supabase.rpc("ops_reveal_lead_contact", { p_id: id, p_reason: reason }),
      );
      const row = rows[0];
      if (!row) throw new Error("No contact details returned.");
      return { phone: row.phone_e164, email: row.email };
    },

    async search(accountId, query, signal) {
      let request = supabase.rpc("ops_global_search", {
        p_account: accountId,
        p_q: query,
        p_limit: 20,
      });
      if (signal) request = request.abortSignal(signal);
      const rows = unwrapRows(await request);
      return rows.map((row): SearchResult => ({
        kind: row.kind as SearchResult["kind"],
        targetPath: row.target_path,
        ref: row.ref,
        title: row.title,
        subtitle: row.subtitle,
        status: row.status,
        updatedAt: row.updated_at,
      }));
    },

    async auditFeed({ accountId, table, rowId, beforeId, limit = 50 }) {
      const rows = unwrapRows(
        await supabase.rpc("ops_audit_feed", {
          p_account: accountId,
          p_limit: limit,
          ...(table ? { p_table: table } : {}),
          ...(rowId ? { p_row_id: rowId } : {}),
          ...(beforeId ? { p_before_id: beforeId } : {}),
        }),
      );
      return rows.map((row): AuditEntry => ({
        id: row.id,
        at: row.at,
        actorName: row.actor_name,
        actorStaffRole: row.actor_staff_role,
        actorDbRole: row.actor_db_role,
        tableName: row.table_name,
        rowId: row.row_id,
        action: row.action as AuditEntry["action"],
        changed: row.changed,
        before: row.before ? asObject(row.before) : null,
        after: row.after ? asObject(row.after) : null,
        reason: row.reason,
      }));
    },

    async listStaff(accountId) {
      const rows = unwrapRows(
        await supabase
          .from("staff")
          .select(
            "id, user_id, email, full_name, role_id, team_id, active, updated_at, languages, skills, shift",
          )
          .eq("client_account_id", accountId)
          .order("active", { ascending: false })
          .order("full_name"),
      );
      return rows.map((row): StaffMember => ({
        id: row.id,
        userId: row.user_id,
        email: row.email,
        fullName: row.full_name,
        roleId: row.role_id,
        languages: row.languages,
        skills: row.skills,
        shift: (row.shift ?? {}) as StaffMember["shift"],
        teamId: row.team_id,
        active: row.active,
        updatedAt: row.updated_at,
      }));
    },

    async listTeams(accountId) {
      return unwrapRows(
        await supabase
          .from("teams")
          .select("id, name")
          .eq("client_account_id", accountId)
          .order("name"),
      );
    },

    async listRoles(accountId) {
      const rows = unwrapRows(
        await supabase
          .from("roles")
          .select("id, key, name, is_system, role_permissions(permission_key)")
          .eq("client_account_id", accountId)
          .order("is_system", { ascending: false })
          .order("name"),
      );
      return rows.map((row) => ({
        id: row.id,
        key: row.key,
        name: row.name,
        isSystem: row.is_system,
        permissions: row.role_permissions.map((p) => p.permission_key),
      }));
    },

    async saveStaff({
      accountId,
      id,
      email,
      fullName,
      roleId,
      teamId,
      active,
      reason,
      languages,
      skills,
      shift,
    }) {
      return unwrapRequired(
        await supabase.rpc("ops_save_staff", {
          p_account: accountId,
          // The generated types mark these non-null; the function accepts null (create / no team).
          p_id: id as string,
          p_email: email,
          p_full_name: fullName,
          p_role_id: roleId,
          p_team_id: teamId as string,
          p_active: active,
          ...(reason ? { p_reason: reason } : {}),
          ...(languages ? { p_languages: languages } : {}),
          ...(skills ? { p_skills: skills } : {}),
          ...(shift ? { p_shift: shift } : {}),
        }),
      );
    },

    ...createSupabaseFoundationApi(supabase),
    ...createSupabaseDirectoryApi(supabase),
    ...createSupabaseDeskApi(supabase),
    ...createSupabaseDispatchApi(supabase),
    ...createSupabaseTripsApi(supabase),
    ...createSupabaseCommsApi(supabase),
    ...createSupabaseFinanceApi(supabase),
    ...createSupabaseTicketsApi(supabase),
    ...createSupabasePilotApi(supabase),
    ...createSupabaseCallsApi(supabase),
  };
}
