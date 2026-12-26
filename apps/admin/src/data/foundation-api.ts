/**
 * Phase 2 (foundation) data access: generic record lists and pages, agent
 * status, notifications, saved views, exports, sessions, roles and settings.
 * Part of ConsoleApi; the Supabase implementation is in supabase-console-api.ts.
 */

export type RecordScreen = "enquiries" | "bookings" | "shippers" | "transporters" | "tickets";

export type RecordRow = Record<string, unknown> & { id: string };

export interface RecordListParams {
  accountId: string;
  screen: RecordScreen;
  page: number;
  pageSize: number;
  /** Equality filters by column, from the URL. */
  filters: Record<string, string>;
  /** Free text (matched against the screen's text columns). */
  text?: string;
}

export type AgentStatus = "available" | "on_call" | "break" | "offline";

export interface Notification {
  id: string;
  kind: "assignment" | "sla_breach" | "mention" | "approval" | "system";
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface SavedView {
  id: string;
  screen: string;
  name: string;
  params: Record<string, string>;
  density: "compact" | "comfortable";
  isDefault: boolean;
}

export interface StaffSession {
  id: string;
  event: "sign_in" | "sign_out" | "idle_timeout" | "forced_logout";
  ip: string | null;
  userAgent: string | null;
  reason: string | null;
  at: string;
}

export interface RoleInput {
  accountId: string;
  id: string | null;
  key: string;
  name: string;
  description: string | null;
  permissions: string[];
  reason?: string;
}

export interface SettingRow {
  key: string;
  value: unknown;
  description: string | null;
  updatedAt: string;
}

export interface Holiday {
  id: string;
  on: string;
  name: string;
  region: string | null;
}

export interface FoundationApi {
  listRecords: (params: RecordListParams) => Promise<{ rows: RecordRow[]; total: number }>;
  getRecord: (accountId: string, screen: RecordScreen, id: string) => Promise<RecordRow | null>;
  /** Logs the export (needs <module>.export), then returns up to 5,000 rows. */
  exportRecords: (params: Omit<RecordListParams, "page" | "pageSize">) => Promise<RecordRow[]>;
  transitionBooking: (id: string, to: string, reason?: string) => Promise<void>;

  myStatus: (staffId: string) => Promise<AgentStatus>;
  setStatus: (status: AgentStatus) => Promise<void>;
  listNotifications: (accountId: string) => Promise<Notification[]>;
  markNotificationsRead: (ids: string[]) => Promise<void>;
  /** Calls onChange when this staff member's notifications change. Returns an unsubscribe. */
  subscribeNotifications: (staffId: string, onChange: () => void) => () => void;

  listSavedViews: (accountId: string, screen: string) => Promise<SavedView[]>;
  saveView: (
    accountId: string,
    staffId: string,
    view: Omit<SavedView, "id"> & { id?: string },
  ) => Promise<void>;
  deleteView: (id: string) => Promise<void>;

  recordSession: (event: "sign_in" | "sign_out" | "idle_timeout") => Promise<void>;
  listSessions: (accountId: string, staffId: string) => Promise<StaffSession[]>;
  forceLogout: (accountId: string, staffId: string, reason: string) => Promise<void>;
  inviteStaff: (accountId: string, staffId: string) => Promise<string>;

  saveRole: (input: RoleInput) => Promise<string>;

  listSettings: (accountId: string) => Promise<SettingRow[]>;
  saveSetting: (accountId: string, key: string, value: unknown, reason: string) => Promise<void>;
  listHolidays: (accountId: string) => Promise<Holiday[]>;
  addHoliday: (accountId: string, on: string, name: string) => Promise<void>;
}
