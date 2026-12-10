import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { ReasonDialog } from "@/components/reason-dialog";
import { StatusBadge } from "@/components/status-badge";
import type { MessageRow, MessageScope } from "@/data/comms-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";
import { Panel } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { formatShortIST, humanize } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

import { messageStatusLabel } from "./comms-utils";

const LANGUAGE: Record<string, string> = { en: "English", hi: "Hindi", ta: "Tamil" };

const scopeKey = (scope: MessageScope) =>
  "bookingId" in scope ? `booking:${scope.bookingId}` : `${scope.partyType}:${scope.partyId}`;

/**
 * WhatsApp and SMS sent to (and received from) a booking's people or one
 * party: what went out, in which language, to which masked number, and
 * whether it arrived. Held and failed messages can be fixed and sent again.
 */
export function MessagesPanel({
  scope,
  title = "Messages",
}: {
  scope: MessageScope;
  title?: string;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canView = usePermission("interactions.view");
  const canSend = usePermission("interactions.create");
  const [action, setAction] = useState<{ kind: "retry" | "cancel"; message: MessageRow } | null>(
    null,
  );

  const key = queryKeys.messages(membership.clientAccountId, scopeKey(scope));
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.listMessages(membership.clientAccountId, scope),
    enabled: canView,
    // Statuses change as the sender and provider report back.
    refetchInterval: (q) =>
      q.state.data?.some((m) => m.status === "queued" || m.status === "sent") ? 15_000 : false,
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.messagesAll(membership.clientAccountId) });

  const sendNow = useMutation({
    mutationFn: (id: string) => api.sendMessageNow(id),
    onSuccess: async (status) => {
      await refresh();
      toast({
        title: status === "sent" ? "Sent" : "Not sent yet",
        ...(status === "sent" ? {} : { description: "See the reason on the message." }),
        variant: status === "sent" ? "success" : "default",
      });
    },
    onError: (e) => toast({ title: errorMessage(e), variant: "danger" }),
  });

  // Opened as a blob in a new tab, so the page never frames storage; each open is audited.
  const openMedia = useMutation({
    mutationFn: async (id: string) => {
      const { url } = await api.messageMediaUrl(id);
      const response = await fetch(url);
      if (!response.ok) throw new Error("The attachment could not be downloaded");
      const href = URL.createObjectURL(await response.blob());
      window.open(href, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    },
    onError: (e) => toast({ title: errorMessage(e), variant: "danger" }),
  });

  if (!canView) return null;
  const rows = query.data ?? [];

  return (
    <Panel title={title} id={`messages-${scopeKey(scope)}`}>
      {query.isError ? (
        <p className="text-sm text-danger">{errorMessage(query.error)}</p>
      ) : query.isPending ? (
        <p className="text-sm text-muted-foreground">Loading messages…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No messages yet.</p>
      ) : (
        <ul className="grid gap-2" aria-label={title}>
          {rows.map((m) => (
            <li key={m.id} className="grid gap-1 rounded-md border p-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={m.status ?? "sent"} label={messageStatusLabel(m)} />
                <span className="font-medium">
                  {m.templateKey
                    ? humanize(m.templateKey)
                    : m.channel === "sms"
                      ? "SMS"
                      : "WhatsApp"}
                </span>
                <span className="text-muted-foreground">
                  {m.channel === "sms" ? "SMS" : "WhatsApp"}
                  {m.language ? ` · ${LANGUAGE[m.language] ?? m.language}` : ""}
                  {m.hasMedia && m.direction === "outbound" ? " · with PDF" : ""}
                </span>
              </div>
              <p className="text-muted-foreground">
                {m.direction === "inbound" ? "From" : "To"} {m.recipientMasked ?? "—"} ·{" "}
                {formatShortIST(m.sentAt ?? m.occurredAt)}
                {m.bookingRef && !("bookingId" in scope) ? ` · ${m.bookingRef}` : ""}
                {m.staffName ? ` · by ${m.staffName}` : ""}
              </p>
              {m.summary ? <p className="break-words">{m.summary}</p> : null}
              {m.lastError &&
              (m.status === "held" || m.status === "failed" || m.status === "queued") ? (
                <p className={m.status === "queued" ? "text-muted-foreground" : "text-danger"}>
                  {m.status === "queued" ? `Will try again: ${m.lastError}` : m.lastError}
                </p>
              ) : null}
              {m.direction === "inbound" && m.hasMedia ? (
                <div>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={openMedia.isPending && openMedia.variables === m.id}
                    onClick={() => openMedia.mutate(m.id)}
                  >
                    Open attachment
                  </Button>
                </div>
              ) : null}
              {canSend && m.direction === "outbound" ? (
                <div className="flex flex-wrap gap-2">
                  {m.status === "queued" ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={sendNow.isPending && sendNow.variables === m.id}
                      onClick={() => sendNow.mutate(m.id)}
                    >
                      Send now
                    </Button>
                  ) : null}
                  {m.status === "held" || m.status === "failed" || m.status === "cancelled" ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setAction({ kind: "retry", message: m })}
                    >
                      Send again
                    </Button>
                  ) : null}
                  {m.status === "queued" || m.status === "held" ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setAction({ kind: "cancel", message: m })}
                    >
                      Cancel
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <ReasonDialog
        open={action !== null}
        onOpenChange={(open) => (open ? undefined : setAction(null))}
        title={action?.kind === "cancel" ? "Cancel this message" : "Send this message again"}
        description={
          action?.kind === "cancel"
            ? "It will not be sent. The reason is kept in the history."
            : "The contact, consent and values are checked again before it goes."
        }
        confirmLabel={action?.kind === "cancel" ? "Cancel message" : "Send again"}
        suggestions={
          action?.kind === "cancel"
            ? ["Told them on the call", "Wrong booking", "Sent another way"]
            : ["Consent given on the call", "Number corrected", "Provider was down"]
        }
        onConfirm={async (reason) => {
          if (!action) return;
          if (action.kind === "cancel") {
            await api.cancelMessage(action.message.id, reason);
            toast({ title: "Message cancelled" });
          } else {
            const status = await api.retryMessage(action.message.id, reason);
            toast({
              title: status === "queued" ? "Queued again" : "Still held",
              ...(status === "queued" ? {} : { description: "See the reason on the message." }),
              variant: status === "queued" ? "success" : "default",
            });
          }
          await refresh();
        }}
      />
    </Panel>
  );
}
