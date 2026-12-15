import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";
import { useToast } from "@truckbuck/ui/toaster";

import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import type { Conversation } from "@/data/comms-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { useRoles, useStaffDirectory } from "@/data/use-staff";
import { errorMessage } from "@/directory/directory-utils";
import { TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { formatAgo, formatDue, formatShortIST, humanize } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

import { conversationTitle, LANGUAGE, messageStatusLabel } from "./comms-utils";
import { useOpenMedia } from "./use-open-media";

/** One row of the conversation list. */
export function ConversationItem({
  row,
  now,
  isOpen,
  isCursor,
  isMine,
  onOpen,
}: {
  row: Conversation;
  now: Date;
  isOpen: boolean;
  isCursor: boolean;
  isMine: boolean;
  onOpen: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const due = row.replyDueAt ? formatDue(row.replyDueAt, now) : null;
  useEffect(() => {
    if (isCursor) ref.current?.scrollIntoView({ block: "nearest" });
  }, [isCursor]);
  return (
    <li ref={ref} className="border-b last:border-b-0">
      <button
        type="button"
        aria-current={isOpen ? "true" : undefined}
        onClick={onOpen}
        className={cn(
          "grid w-full gap-0.5 border-l-2 border-transparent px-2 py-1.5 text-left text-sm focus-ring",
          isCursor && "border-primary",
          isOpen ? "bg-primary-soft text-primary-soft-foreground" : "hover:bg-surface-muted",
        )}
      >
        <span className="flex items-center gap-2">
          <span className={cn("min-w-0 flex-1 truncate", row.unreadCount > 0 && "font-semibold")}>
            {conversationTitle(row)}
          </span>
          {row.unreadCount > 0 ? (
            <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
              {row.unreadCount}
              <span className="sr-only"> unread</span>
            </span>
          ) : null}
          <span className="text-xs whitespace-nowrap text-muted-foreground">
            {row.lastMessageAt ? formatAgo(row.lastMessageAt, now) : ""}
          </span>
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {row.lastDirection === "outbound" ? "You: " : ""}
          {row.lastText ?? ""}
        </span>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">
            {humanize(row.partyType)} ·{" "}
            {row.assignedTo === null ? "Unassigned" : isMine ? "You" : row.assigneeName}
          </span>
          {due ? (
            <span className={cn("whitespace-nowrap", due.overdue && "font-medium text-danger")}>
              {due.text}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

/** Every message to and from the contact, oldest at the top, scrolled to the newest. */
export function Thread({ conversation }: { conversation: Conversation }) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const openMedia = useOpenMedia();
  const boxRef = useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: queryKeys.conversationMessages(clientAccountId, conversation.id),
    queryFn: () => api.conversationMessages(conversation.id),
    refetchInterval: (q) =>
      q.state.data?.some((m) => m.status === "queued" || m.status === "sent") ? 15_000 : false,
  });
  const messages = [...(query.data ?? [])].reverse();
  const lastId = messages.at(-1)?.id;
  useEffect(() => {
    const box = boxRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [lastId]);

  return (
    <div ref={boxRef} className="min-h-0 flex-1 overflow-y-auto p-2">
      {query.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(query.error)}
        </p>
      ) : query.isPending ? (
        <p className="text-sm text-muted-foreground">Loading messages…</p>
      ) : (
        <ul aria-label="Messages" className="grid gap-2">
          {messages.map((m) => {
            const out = m.direction === "outbound";
            return (
              <li
                key={m.id}
                className={cn(
                  "max-w-[85%] rounded-md border p-2 text-sm",
                  out
                    ? "justify-self-end bg-primary-soft text-primary-soft-foreground"
                    : "justify-self-start",
                )}
              >
                <p className="break-words whitespace-pre-wrap">{m.body ?? "(no text)"}</p>
                {m.canOpenMedia ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="mt-1 min-h-7"
                    loading={openMedia.isPending && openMedia.variables === m.id}
                    onClick={() => openMedia.mutate(m.id)}
                  >
                    Open attachment
                  </Button>
                ) : null}
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatShortIST(m.occurredAt)}
                  {m.channel === "sms" ? " · SMS" : ""}
                  {out ? ` · ${m.staffName ?? "Automatic"} · ${messageStatusLabel(m)}` : ""}
                  {m.bookingRef ? ` · ${m.bookingRef}` : ""}
                </p>
                {m.lastError && (m.status === "held" || m.status === "failed") ? (
                  <p className="text-xs text-danger">{m.lastError}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const PARTY_PATH: Record<string, string> = { shipper: "shippers", transporter: "transporters" };

/** Who they are, their live bookings and the last calls. */
export function PartyCard({
  conversation,
  canLink,
  onLinked,
}: {
  conversation: Conversation;
  canLink: boolean;
  onLinked: () => Promise<void>;
}) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const { toast } = useToast();
  const context = useQuery({
    queryKey: queryKeys.conversationContext(clientAccountId, conversation.id),
    queryFn: () => api.conversationContext(conversation.id),
  });
  const link = useMutation({
    mutationFn: (bookingId: string | null) => api.linkConversation(conversation.id, bookingId),
    onSuccess: onLinked,
    onError: (e) => toast({ title: errorMessage(e), variant: "danger" }),
  });
  const path = PARTY_PATH[conversation.partyType];
  const none = (
    <p className="text-muted-foreground">
      {context.isError ? errorMessage(context.error) : context.isPending ? "Loading…" : "None."}
    </p>
  );

  return (
    <aside
      aria-label="About them"
      className="grid min-h-0 content-start gap-3 overflow-y-auto rounded-lg border bg-surface p-3 text-sm"
    >
      <div>
        <h2 className="font-semibold">{conversationTitle(conversation)}</h2>
        <p className="text-xs text-muted-foreground">
          {conversation.partyType === "unknown"
            ? "Not in the directory"
            : humanize(conversation.partyType)}{" "}
          · {LANGUAGE[conversation.language]}
        </p>
        {path && conversation.partyId ? (
          <Link to={`/${path}/${conversation.partyId}`} className="text-link underline">
            Open profile
          </Link>
        ) : null}
      </div>
      <div>
        <h3 className="mb-1 text-xs font-semibold text-muted-foreground">Live bookings</h3>
        {context.data?.bookings.length ? (
          <ul className="grid gap-2" aria-label="Live bookings">
            {context.data.bookings.map((b) => {
              const linked = b.id === conversation.bookingId;
              return (
                <li key={b.id} className="grid gap-0.5">
                  <span className="flex flex-wrap items-center gap-1">
                    <Link to={`/bookings/${b.id}`} className="font-mono text-xs underline">
                      {b.ref}
                    </Link>
                    <StatusBadge status={b.status} />
                  </span>
                  <span>
                    {b.fromCity ?? "?"} → {b.toCity ?? "?"}
                  </span>
                  {canLink ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-7 justify-self-start px-2"
                      loading={link.isPending}
                      onClick={() => link.mutate(linked ? null : b.id)}
                    >
                      {linked ? "Unlink from chat" : "Link to chat"}
                    </Button>
                  ) : linked ? (
                    <span className="text-xs text-muted-foreground">Linked to this chat</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          none
        )}
      </div>
      <div>
        <h3 className="mb-1 text-xs font-semibold text-muted-foreground">Last calls</h3>
        {context.data?.calls.length ? (
          <ul className="grid gap-1" aria-label="Last calls">
            {context.data.calls.map((c) => (
              <li key={c.id}>
                {formatShortIST(c.at)}
                <span className="block text-xs text-muted-foreground">
                  {c.summary ?? humanize(c.disposition ?? c.direction)}
                  {c.staff ? ` · ${c.staff}` : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          none
        )}
      </div>
    </aside>
  );
}

/** Gives a conversation to a colleague, takes it over, or releases it. */
export function HandOverDialog({
  open,
  onOpenChange,
  conversation,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversation: Conversation;
  onDone: () => Promise<void>;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const { toast } = useToast();
  const staff = useStaffDirectory();
  const roles = useRoles();
  // "" releases it to everyone.
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setTo("");
      setReason("");
      setError(null);
    }
  }
  const isMine = conversation.assignedTo === membership.staffId;
  const others = (staff.data ?? []).filter(
    (s) => s.active && s.id !== membership.staffId && s.id !== conversation.assignedTo,
  );
  const save = useMutation({
    mutationFn: () => api.assignConversation(conversation.id, to || null, reason.trim()),
    onSuccess: async () => {
      await onDone();
      toast({ title: to ? "Handed over" : "Released to everyone", variant: "success" });
      onOpenChange(false);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Hand over the conversation"
      description={`Now with ${isMine ? "you" : (conversation.assigneeName ?? "nobody")}. The reason is kept in the history.`}
      submitLabel="Hand over"
      pending={save.isPending}
      error={error}
      onSubmit={() => {
        if (reason.trim().length < 3) return setError("Give a reason");
        setError(null);
        save.mutate();
      }}
    >
      <label className="grid gap-1 text-sm font-medium" htmlFor="hand-over-to">
        To
        <SelectField id="hand-over-to" value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Everyone (release it)</option>
          {isMine ? null : <option value={membership.staffId}>Me</option>}
          {others.map((s) => {
            const role = roles.byId.get(s.roleId);
            return (
              <option key={s.id} value={s.id}>
                {s.fullName}
                {role ? ` (${role.name})` : ""}
              </option>
            );
          })}
        </SelectField>
      </label>
      <TextField
        id="hand-over-reason"
        label="Reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormDialog>
  );
}
