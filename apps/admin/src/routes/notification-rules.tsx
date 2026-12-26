import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";

import { useToast } from "@truckbuck/ui/toaster";

import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import type { NotificationRule, SendChannels } from "@/data/comms-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";
import { usePermission } from "@/hooks/use-permission";
import { humanize } from "@/lib/format";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";

const CHANNELS: Record<SendChannels, string> = {
  whatsapp: "WhatsApp only",
  whatsapp_then_sms: "WhatsApp, else SMS",
  sms: "SMS only",
};

export function NotificationRulesRoute() {
  return (
    <RequirePermission anyOf={["settings.view"]}>
      <NotificationRules />
    </RequirePermission>
  );
}

/** One row per automatic message: on or off, how it goes, and whether quiet hours hold it back. */
function NotificationRules() {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canEdit = usePermission("settings.edit");
  const [change, setChange] = useState<NotificationRule | null>(null);
  const query = useQuery({
    queryKey: queryKeys.notificationRules(clientAccountId),
    queryFn: () => api.listNotificationRules(clientAccountId),
  });

  return (
    <>
      <PageHeader
        title="Automatic messages"
        description="SMS takes over when a contact gave no WhatsApp consent or WhatsApp fails, if the SMS text is approved. Messages that are not urgent wait for the end of quiet hours (Settings, Operations)."
        actions={
          <Link to="/settings/templates" className="text-sm text-link underline">
            Message templates
          </Link>
        }
      />
      {query.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(query.error)}
        </p>
      ) : query.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-surface">
          <table className="w-full text-sm" aria-label="Automatic messages">
            <thead className="bg-surface-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 font-medium">Message</th>
                <th className="px-2 py-1.5 font-medium">To</th>
                <th className="px-2 py-1.5 font-medium">Send</th>
                <th className="px-2 py-1.5 font-medium">How</th>
                <th className="px-2 py-1.5 font-medium">At night</th>
                <th className="px-2 py-1.5 font-medium">WhatsApp text</th>
                <th className="px-2 py-1.5 font-medium">SMS text</th>
              </tr>
            </thead>
            <tbody>
              {query.data.map((rule) => {
                const name = humanize(rule.templateKey);
                return (
                  <tr key={rule.id} className="border-t">
                    <th scope="row" className="px-2 py-1.5 text-left font-medium">
                      {name}
                    </th>
                    <td className="px-2 py-1.5">{humanize(rule.partyType)}</td>
                    <td className="px-2 py-1.5">
                      <input
                        type="checkbox"
                        aria-label={`Send ${name}`}
                        className="size-4 accent-primary focus-ring"
                        checked={rule.enabled}
                        disabled={!canEdit}
                        onChange={() => setChange({ ...rule, enabled: !rule.enabled })}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <SelectField
                        aria-label={`How ${name} is sent`}
                        value={rule.channels}
                        disabled={!canEdit || !rule.enabled}
                        onChange={(event) =>
                          setChange({ ...rule, channels: event.target.value as SendChannels })
                        }
                      >
                        {Object.entries(CHANNELS).map(([value, label]) => (
                          <option
                            key={value}
                            value={value}
                            disabled={value !== "whatsapp" && rule.smsStatus === null}
                          >
                            {label}
                          </option>
                        ))}
                      </SelectField>
                    </td>
                    <td className="px-2 py-1.5">
                      <SelectField
                        aria-label={`${name} at night`}
                        value={rule.urgent ? "send" : "wait"}
                        disabled={!canEdit || !rule.enabled}
                        onChange={(event) =>
                          setChange({ ...rule, urgent: event.target.value === "send" })
                        }
                      >
                        <option value="send">Send at once</option>
                        <option value="wait">Wait for the morning</option>
                      </SelectField>
                    </td>
                    <td className="px-2 py-1.5">
                      {rule.whatsappStatus ? <StatusBadge status={rule.whatsappStatus} /> : "None"}
                    </td>
                    <td className="px-2 py-1.5">
                      {rule.smsStatus ? <StatusBadge status={rule.smsStatus} /> : "None"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ReasonDialog
        open={change !== null}
        onOpenChange={(open) => (open ? undefined : setChange(null))}
        title={change ? `Change ${humanize(change.templateKey).toLowerCase()}` : "Change"}
        description={
          change
            ? change.enabled
              ? `${CHANNELS[change.channels]}. At night: ${change.urgent ? "sent at once" : "waits for the morning"}. This counts from the next message.`
              : "It will no longer be sent. Agents still see it in the history as cancelled."
            : ""
        }
        confirmLabel="Save rule"
        onConfirm={async (reason) => {
          if (!change) return;
          await api.saveNotificationRule(change, reason);
          await queryClient.invalidateQueries({
            queryKey: queryKeys.notificationRules(clientAccountId),
          });
          toast({ title: "Rule saved", variant: "success" });
        }}
      />
    </>
  );
}
