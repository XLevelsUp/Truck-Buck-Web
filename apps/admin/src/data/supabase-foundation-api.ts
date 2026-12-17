import { toOpsError, unwrap, unwrapRequired, unwrapRows } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";
import { ilikePattern, SCREEN_QUERIES } from "@/records/screen-queries";

import type {
  AgentStatus,
  FoundationApi,
  Holiday,
  Notification,
  RecordListParams,
  RecordRow,
  SavedView,
  SettingRow,
  StaffSession,
} from "./foundation-api";

const EXPORT_LIMIT = 5000;

/**
 * The query builder for a table chosen at runtime (from the fixed
 * SCREEN_QUERIES allow-list). supabase-js cannot type a dynamic table name, so
 * this narrow interface describes the calls used; rows are RecordRow. RLS
 * decides what comes back.
 */
interface DynamicQuery extends PromiseLike<{
  data: unknown;
  error: unknown;
  count: number | null;
}> {
  select: (columns: string, options?: { count: "exact" }) => DynamicQuery;
  eq: (column: string, value: string) => DynamicQuery;
  is: (column: string, value: null) => DynamicQuery;
  or: (filters: string) => DynamicQuery;
  order: (column: string, options: { ascending: boolean }) => DynamicQuery;
  range: (from: number, to: number) => DynamicQuery;
  limit: (count: number) => DynamicQuery;
  maybeSingle: () => DynamicQuery;
}

function fromTable(supabase: OpsSupabase, table: string): DynamicQuery {
  return supabase.from(table as "bookings") as unknown as DynamicQuery;
}

function recordQuery(
  supabase: OpsSupabase,
  { accountId, screen, filters, text }: Omit<RecordListParams, "page" | "pageSize">,
  select: string,
  count: boolean,
): DynamicQuery {
  const config = SCREEN_QUERIES[screen];
  let query = fromTable(supabase, config.table)
    .select(select, count ? { count: "exact" } : undefined)
    .eq("client_account_id", accountId);
  if (config.hideMerged) query = query.is("merged_into", null);
  for (const [column, value] of Object.entries(filters)) {
    if (value && config.filterColumns.includes(column)) query = query.eq(column, value);
  }
  const trimmed = text?.trim();
  if (trimmed) {
    const pattern = ilikePattern(trimmed);
    query = query.or(config.textColumns.map((column) => `${column}.ilike.${pattern}`).join(","));
  }
  return query.order(config.orderBy.column, { ascending: config.orderBy.ascending });
}

export function createSupabaseFoundationApi(supabase: OpsSupabase): FoundationApi {
  return {
    async listRecords(params) {
      const { page, pageSize } = params;
      const result = await recordQuery(
        supabase,
        params,
        SCREEN_QUERIES[params.screen].listSelect,
        true,
      ).range(page * pageSize, page * pageSize + pageSize - 1);
      const rows = unwrapRows(result as { data: RecordRow[] | null; error: unknown });
      return { rows, total: result.count ?? rows.length };
    },

    async getRecord(accountId, screen, id) {
      const config = SCREEN_QUERIES[screen];
      const result = await fromTable(supabase, config.table)
        .select(config.detailSelect)
        .eq("client_account_id", accountId)
        .eq("id", id)
        .maybeSingle();
      return unwrap(result as { data: RecordRow | null; error: unknown });
    },

    async exportRecords(params) {
      const config = SCREEN_QUERIES[params.screen];
      const rows = unwrapRows(
        (await recordQuery(supabase, params, config.listSelect, false).limit(EXPORT_LIMIT)) as {
          data: RecordRow[] | null;
          error: unknown;
        },
      );
      unwrap(
        await supabase.rpc("ops_log_export", {
          p_account: params.accountId,
          p_module: config.module,
          p_screen: params.screen,
          p_params: { ...params.filters, ...(params.text ? { text: params.text } : {}) },
          p_row_count: rows.length,
        }),
      );
      return rows;
    },

    async transitionBooking(id, to, reason) {
      unwrap(
        await supabase.rpc("ops_transition_booking", {
          p_booking_id: id,
          p_to: to,
          ...(reason ? { p_reason: reason } : {}),
        }),
      );
    },

    async myStatus(staffId) {
      const row = unwrap(
        await supabase
          .from("agent_presence")
          .select("status")
          .eq("staff_id", staffId)
          .maybeSingle(),
      );
      return (row?.status as AgentStatus | undefined) ?? "offline";
    },

    async setStatus(status) {
      unwrap(await supabase.rpc("ops_set_status", { p_status: status }));
    },

    async listNotifications(accountId) {
      const rows = unwrapRows(
        await supabase
          .from("notifications")
          .select("id, kind, title, body, link, read_at, created_at")
          .eq("client_account_id", accountId)
          .order("created_at", { ascending: false })
          .limit(30),
      );
      return rows.map((row): Notification => ({
        id: row.id,
        kind: row.kind as Notification["kind"],
        title: row.title,
        body: row.body,
        link: row.link,
        readAt: row.read_at,
        createdAt: row.created_at,
      }));
    },

    async markNotificationsRead(ids) {
      if (ids.length === 0) return;
      unwrap(
        await supabase
          .from("notifications")
          .update({ read_at: new Date().toISOString() })
          .in("id", ids),
      );
    },

    subscribeNotifications(staffId, onChange) {
      const channel = supabase
        .channel(`notifications:${staffId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "notifications",
            filter: `recipient_id=eq.${staffId}`,
          },
          () => onChange(),
        )
        .subscribe();
      return () => {
        void supabase.removeChannel(channel);
      };
    },

    async listSavedViews(accountId, screen) {
      const rows = unwrapRows(
        await supabase
          .from("saved_views")
          .select("id, screen, name, params, density, is_default")
          .eq("client_account_id", accountId)
          .eq("screen", screen)
          .order("name"),
      );
      return rows.map((row): SavedView => ({
        id: row.id,
        screen: row.screen,
        name: row.name,
        params: (row.params ?? {}) as Record<string, string>,
        density: row.density as SavedView["density"],
        isDefault: row.is_default,
      }));
    },

    async saveView(accountId, staffId, view) {
      if (view.isDefault) {
        unwrap(
          await supabase
            .from("saved_views")
            .update({ is_default: false })
            .eq("client_account_id", accountId)
            .eq("screen", view.screen)
            .eq("is_default", true),
        );
      }
      unwrap(
        await supabase.from("saved_views").upsert(
          {
            ...(view.id ? { id: view.id } : {}),
            client_account_id: accountId,
            staff_id: staffId,
            screen: view.screen,
            name: view.name,
            params: view.params,
            density: view.density,
            is_default: view.isDefault,
          },
          { onConflict: "staff_id,screen,name" },
        ),
      );
    },

    async deleteView(id) {
      unwrap(await supabase.from("saved_views").delete().eq("id", id));
    },

    async recordSession(event) {
      const { error } = await supabase.rpc("ops_record_session", { p_event: event });
      if (error) console.warn("Could not record the session event", toOpsError(error).message);
    },

    async listSessions(accountId, staffId) {
      const rows = unwrapRows(
        await supabase
          .from("staff_sessions")
          .select("id, event, ip, user_agent, reason, at")
          .eq("client_account_id", accountId)
          .eq("staff_id", staffId)
          .order("at", { ascending: false })
          .limit(20),
      );
      return rows.map((row): StaffSession => ({
        id: row.id,
        event: row.event as StaffSession["event"],
        ip: row.ip as string | null,
        userAgent: row.user_agent,
        reason: row.reason,
        at: row.at,
      }));
    },

    async forceLogout(accountId, staffId, reason) {
      unwrap(
        await supabase.rpc("ops_force_logout", {
          p_account: accountId,
          p_staff_id: staffId,
          p_reason: reason,
        }),
      );
    },

    async inviteStaff(accountId, staffId) {
      const result = await supabase.functions.invoke<{ status?: string; error?: string }>(
        "staff-invite",
        {
          body: {
            account_id: accountId,
            staff_id: staffId,
            redirect_to: `${window.location.origin}/login`,
          },
        },
      );
      if (result.error)
        throw toOpsError({ message: "Could not send the invite. Try again later." });
      const data = result.data;
      if (data?.error) throw toOpsError({ message: data.error });
      return data?.status ?? "invited";
    },

    async saveRole({ accountId, id, key, name, description, permissions, reason }) {
      return unwrapRequired(
        await supabase.rpc("ops_save_role", {
          p_account: accountId,
          // Generated types mark these non-null; the function accepts null (new role / no description).
          p_id: id as string,
          p_key: key,
          p_name: name,
          p_description: description as string,
          p_permissions: permissions,
          ...(reason ? { p_reason: reason } : {}),
        }),
      );
    },

    async listSettings(accountId) {
      const rows = unwrapRows(
        await supabase
          .from("settings")
          .select("key, value, description, updated_at")
          .eq("client_account_id", accountId)
          .order("key"),
      );
      return rows.map((row): SettingRow => ({
        key: row.key,
        value: row.value,
        description: row.description,
        updatedAt: row.updated_at,
      }));
    },

    async saveSetting(accountId, key, value, reason) {
      unwrap(
        await supabase.rpc("ops_save_setting", {
          p_account: accountId,
          p_key: key,
          p_value: value as never,
          p_reason: reason,
        }),
      );
    },

    async listHolidays(accountId) {
      const rows = unwrapRows(
        await supabase
          .from("holidays")
          .select("id, holiday_on, name, region")
          .eq("client_account_id", accountId)
          .order("holiday_on"),
      );
      return rows.map((row): Holiday => ({
        id: row.id,
        on: row.holiday_on,
        name: row.name,
        region: row.region,
      }));
    },

    async addHoliday(accountId, on, name) {
      unwrap(
        await supabase.rpc("ops_save_holiday", { p_account: accountId, p_on: on, p_name: name }),
      );
    },
  };
}
