import { unwrapRequired } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";

import type { Pilot, PilotApi, ProblemReport } from "./pilot-api";

interface ReportRow {
  id: string;
  reporter_name: string | null;
  side: ProblemReport["side"];
  page: string | null;
  device: string | null;
  message: string;
  severity: ProblemReport["severity"];
  status: ProblemReport["status"];
  staff_note: string | null;
  created_at: string;
}

interface PilotRow extends Omit<Pilot, "numbers" | "reports"> {
  numbers: {
    id: string;
    side: ProblemReport["side"];
    name: string;
    phone_masked: string;
    joined: boolean;
  }[];
  reports: ReportRow[];
}

function toPilot(data: unknown): Pilot {
  const row = data as PilotRow;
  return {
    ...row,
    numbers: row.numbers.map(({ phone_masked, ...n }) => ({ ...n, phoneMasked: phone_masked })),
    reports: row.reports.map((r) => ({
      id: r.id,
      reporterName: r.reporter_name,
      side: r.side,
      page: r.page,
      device: r.device,
      message: r.message,
      severity: r.severity,
      status: r.status,
      staffNote: r.staff_note,
      createdAt: r.created_at,
    })),
  };
}

export function createSupabasePilotApi(supabase: OpsSupabase): PilotApi {
  return {
    async pilot(accountId) {
      return toPilot(unwrapRequired(await supabase.rpc("ops_pilot", { p_account: accountId })));
    },
    async savePilot(accountId, { enabled, lanes }, reason) {
      return toPilot(
        unwrapRequired(
          await supabase.rpc("ops_save_pilot", {
            p_account: accountId,
            p_enabled: enabled,
            p_lanes: lanes.map(({ from, to }) => ({ from, to })),
            p_reason: reason,
          }),
        ),
      );
    },
    async addPilotNumber(accountId, { side, name, phone }) {
      return toPilot(
        unwrapRequired(
          await supabase.rpc("ops_add_pilot_number", {
            p_account: accountId,
            p_side: side,
            p_name: name,
            p_phone: phone,
          }),
        ),
      );
    },
    async removePilotNumber(id, reason) {
      return toPilot(
        unwrapRequired(
          await supabase.rpc("ops_remove_pilot_number", { p_id: id, p_reason: reason }),
        ),
      );
    },
    async updateProblemReport(id, { severity, status, note }) {
      return toPilot(
        unwrapRequired(
          await supabase.rpc("ops_update_problem_report", {
            p_id: id,
            p_severity: severity,
            p_status: status,
            ...(note.trim() ? { p_note: note.trim() } : {}),
          }),
        ),
      );
    },
  };
}
