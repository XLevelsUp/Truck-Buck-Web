import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import type { SettingRow } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { usePermission } from "@/hooks/use-permission";
import { formatAgo, humanize } from "@/lib/format";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";

/** Settings grouped as the client thinks of them. Values are JSON; edited as text per key. */
const GROUPS: { title: string; description: string; keys: string[] }[] = [
  {
    title: "Company",
    description: "Used on invoices, quotes and messages.",
    keys: ["company_profile", "gst_details"],
  },
  {
    title: "Sign-in and security",
    description: "Who may sign in, from where, and when idle desks sign out.",
    keys: ["allowed_email_domains", "allowed_emails", "ip_allowlist", "idle_timeout_minutes"],
  },
  {
    title: "Operations",
    description:
      "Provisional values until the client decides (see the blueprint's open decisions).",
    keys: [
      "business_hours",
      "enquiry_first_contact_minutes",
      "offer_timeout_minutes",
      "escalate_unassigned_hours",
      "check_call_interval_hours",
      "inbox_reply_minutes",
      "quiet_hours",
      "call_dispositions",
      "advance_pct",
    ],
  },
  {
    title: "Tickets",
    description: "Deadlines count business hours only (Operations) and skip holidays.",
    keys: [
      "ticket_sla",
      "ticket_escalation",
      "ticket_autoclose_days",
      "ticket_reopen_days",
      "ticket_resolution_codes",
      "dispute_approval_limits",
    ],
  },
  {
    title: "Finance rules",
    description:
      "Changing GST or TDS rules on a real account locks invoices and payouts until the CA confirms again (Finance > Tax rules).",
    keys: [
      "gst_rules",
      "tds_rules",
      "invoice_series",
      "balance_due_days",
      "detention_rate_paise_per_hour",
    ],
  },
];

export function SettingsPage() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const canEdit = usePermission("settings.edit");
  const settings = useQuery({
    queryKey: queryKeys.settings(membership.clientAccountId),
    queryFn: () => api.listSettings(membership.clientAccountId),
  });
  const byKey = new Map((settings.data ?? []).map((row) => [row.key, row]));

  return (
    <>
      <PageHeader
        title="Settings"
        description={
          canEdit ? "Every change asks for a reason and is audited." : "Read-only for your role."
        }
      />
      {settings.isError ? <p className="text-sm text-danger">{settings.error.message}</p> : null}
      <div className="grid gap-3 xl:grid-cols-2">
        {GROUPS.map((group) => (
          <section
            key={group.title}
            aria-labelledby={`settings-${group.title}`}
            className="rounded-lg border bg-surface p-3"
          >
            <h2 id={`settings-${group.title}`} className="text-sm font-semibold">
              {group.title}
            </h2>
            <p className="mb-2 text-xs text-muted-foreground">{group.description}</p>
            <div className="grid gap-2">
              {group.keys.map((key) => {
                const row = byKey.get(key);
                return row ? <SettingEditor key={key} row={row} canEdit={canEdit} /> : null;
              })}
            </div>
          </section>
        ))}
        <Holidays canEdit={canEdit} />
        <section className="rounded-lg border bg-surface p-3">
          <h2 className="text-sm font-semibold">Message templates</h2>
          <p className="text-xs text-muted-foreground">
            WhatsApp and SMS texts per event, in English, Hindi and Tamil.
          </p>
          <Link to="/settings/templates" className="text-sm text-link underline">
            Open templates
          </Link>
        </section>
        <section className="rounded-lg border bg-surface p-3">
          <h2 className="text-sm font-semibold">Automatic messages</h2>
          <p className="text-xs text-muted-foreground">
            Which messages go out, by WhatsApp or SMS, and whether they wait for the morning.
          </p>
          <Link to="/settings/notifications" className="text-sm text-link underline">
            Open notification rules
          </Link>
        </section>
      </div>
    </>
  );
}

function SettingEditor({ row, canEdit }: { row: SettingRow; canEdit: boolean }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const original = JSON.stringify(row.value);
  const [draft, setDraft] = useState(original);
  const [confirming, setConfirming] = useState(false);
  let parsed: unknown;
  let valid = true;
  try {
    parsed = JSON.parse(draft);
  } catch {
    valid = false;
  }
  const changed = draft !== original;

  return (
    <div className="grid gap-1">
      <label
        htmlFor={`setting-${row.key}`}
        className="flex items-baseline justify-between gap-2 text-sm font-medium"
      >
        {humanize(row.key)}
        <span className="text-xs font-normal text-muted-foreground">
          updated {formatAgo(row.updatedAt)}
        </span>
      </label>
      {row.description ? <p className="text-xs text-muted-foreground">{row.description}</p> : null}
      <div className="flex gap-2">
        <input
          id={`setting-${row.key}`}
          className="h-8 w-full rounded-md border border-border-strong bg-surface px-2 font-mono text-xs focus-ring aria-invalid:border-danger"
          value={draft}
          readOnly={!canEdit}
          aria-invalid={!valid || undefined}
          onChange={(event) => setDraft(event.target.value)}
        />
        {canEdit ? (
          <Button
            size="sm"
            className="min-h-8"
            disabled={!changed || !valid}
            onClick={() => setConfirming(true)}
          >
            Save
          </Button>
        ) : null}
      </div>
      {!valid ? <p className="text-xs text-danger">Not valid JSON.</p> : null}
      <ReasonDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Change ${humanize(row.key).toLowerCase()}`}
        description="Settings change how the whole account works. The reason is stored in the audit log."
        confirmLabel="Save setting"
        onConfirm={async (reason) => {
          await api.saveSetting(membership.clientAccountId, row.key, parsed, reason);
          await queryClient.invalidateQueries({
            queryKey: queryKeys.settings(membership.clientAccountId),
          });
          toast({ title: "Setting saved", variant: "success" });
        }}
      />
    </div>
  );
}

function Holidays({ canEdit }: { canEdit: boolean }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const [on, setOn] = useState("");
  const [name, setName] = useState("");
  const holidays = useQuery({
    queryKey: queryKeys.holidays(membership.clientAccountId),
    queryFn: () => api.listHolidays(membership.clientAccountId),
  });
  const add = useMutation({
    mutationFn: () => api.addHoliday(membership.clientAccountId, on, name.trim()),
    onSuccess: async () => {
      setOn("");
      setName("");
      await queryClient.invalidateQueries({
        queryKey: queryKeys.holidays(membership.clientAccountId),
      });
    },
  });

  return (
    <section aria-labelledby="settings-holidays" className="rounded-lg border bg-surface p-3">
      <h2 id="settings-holidays" className="text-sm font-semibold">
        Holidays
      </h2>
      <p className="mb-2 text-xs text-muted-foreground">
        SLA timers pause on these days (phase 8).
      </p>
      <ul className="mb-2 grid gap-0.5 text-sm">
        {(holidays.data ?? []).map((h) => (
          <li key={h.id}>
            <span className="font-mono text-xs">{h.on}</span> {h.name}
          </li>
        ))}
        {holidays.data?.length === 0 ? <li className="text-muted-foreground">None yet.</li> : null}
      </ul>
      {canEdit ? (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (on && name.trim()) add.mutate();
          }}
        >
          <input
            type="date"
            aria-label="Holiday date"
            className="h-8 rounded-md border border-border-strong bg-surface px-2 text-sm focus-ring"
            value={on}
            onChange={(e) => setOn(e.target.value)}
          />
          <input
            aria-label="Holiday name"
            placeholder="e.g. Pongal"
            className="h-8 rounded-md border border-border-strong bg-surface px-2 text-sm focus-ring"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button size="sm" className="min-h-8" type="submit" loading={add.isPending}>
            Add
          </Button>
          {add.isError ? <span className="text-sm text-danger">{add.error.message}</span> : null}
        </form>
      ) : null}
    </section>
  );
}

export function SettingsRoute() {
  return (
    <RequirePermission anyOf={["settings.view"]}>
      <SettingsPage />
    </RequirePermission>
  );
}
