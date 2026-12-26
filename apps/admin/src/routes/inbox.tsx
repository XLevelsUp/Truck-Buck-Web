import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { CallButton } from "@/calls/call-button";
import { conversationTitle, LANGUAGE, replyWindow } from "@/comms/comms-utils";
import { ConversationItem, HandOverDialog, PartyCard, Thread } from "@/comms/conversation-parts";
import { ReplyBox } from "@/comms/reply-box";
import { Kbd } from "@/components/kbd";
import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import type { Conversation, ConversationScope } from "@/data/comms-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";
import { useNow } from "@/hooks/use-now";
import { usePermission } from "@/hooks/use-permission";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { formatDue } from "@/lib/format";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";
import { TicketButton } from "@/tickets/ticket-button";

const SCOPES: { key: ConversationScope; label: string }[] = [
  { key: "mine", label: "Mine" },
  { key: "unassigned", label: "Unassigned" },
  { key: "open", label: "All open" },
  { key: "closed", label: "Closed" },
];

const STATUS_LABEL: Record<Conversation["status"], string> = {
  open: "Needs a reply",
  pending: "Waiting for them",
  closed: "Closed",
};

export function InboxRoute() {
  return (
    <RequirePermission anyOf={["interactions.view"]}>
      <InboxPage />
    </RequirePermission>
  );
}

/**
 * The shared WhatsApp inbox: the longest wait at the top, the thread in the
 * middle, the party's bookings and calls beside it. Replying to an unassigned
 * conversation takes it. The open conversation is in the address (?c=), so a
 * link to it can be shared.
 */
function InboxPage() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const accountId = membership.clientAccountId;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const now = useNow();
  const canSend = usePermission("interactions.create");
  const isLead = usePermission("bookings.approve");
  const [scope, setScope] = useState<ConversationScope>("open");
  const [partyType, setPartyType] = useState("");
  const [language, setLanguage] = useState("");
  const [cursorId, setCursorId] = useState<string | null>(null);
  const [template, setTemplate] = useState(false);
  const [dialog, setDialog] = useState<"close" | "assign" | null>(null);
  const [params, setParams] = useSearchParams();
  const openId = params.get("c");
  const textRef = useRef<HTMLTextAreaElement>(null);

  const list = useQuery({
    queryKey: queryKeys.inbox(accountId, { scope, partyType, language }),
    queryFn: () => api.listConversations(accountId, { scope, partyType, language }),
    refetchInterval: 60_000,
  });
  const one = useQuery({
    queryKey: queryKeys.conversation(accountId, openId ?? ""),
    queryFn: () => api.getConversation(accountId, openId ?? ""),
    enabled: openId !== null,
    refetchInterval: 60_000,
  });

  useEffect(
    () =>
      api.subscribeConversations(accountId, () => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.inboxAll(accountId) });
      }),
    [api, accountId, queryClient],
  );

  const rows = list.data ?? [];
  const current = openId ? (one.data ?? null) : null;
  const cursor = Math.max(
    0,
    rows.findIndex((r) => r.id === (cursorId ?? openId)),
  );
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.inboxAll(accountId) });

  function open(id: string) {
    setCursorId(id);
    setTemplate(false);
    setParams({ c: id });
  }

  // Seeing a thread clears its unread count, for people who can answer it.
  const { mutate: markRead } = useMutation({
    mutationFn: (id: string) => api.markConversationRead(id),
    onSuccess: refresh,
  });
  const unread = canSend && current ? current.unreadCount : 0;
  const currentId = current?.id ?? null;
  useEffect(() => {
    if (currentId && unread > 0) markRead(currentId);
  }, [currentId, unread, markRead]);

  const takeIt = useMutation({
    mutationFn: (id: string) => api.assignConversation(id, membership.staffId),
    onSuccess: async () => {
      await refresh();
      toast({ title: "Assigned to you", variant: "success" });
    },
    onError: (e) =>
      toast({ title: "Not changed", description: errorMessage(e), variant: "danger" }),
  });

  const mayAct =
    canSend &&
    current !== null &&
    (current.assignedTo === null || current.assignedTo === membership.staffId || isLead);
  function takeOrHandOver() {
    if (!current || !mayAct) return;
    if (current.assignedTo === null) takeIt.mutate(current.id);
    else setDialog("assign");
  }

  useHotkeys(
    {
      j: () => setCursorId(rows[Math.min(rows.length - 1, cursor + 1)]?.id ?? null),
      k: () => setCursorId(rows[Math.max(0, cursor - 1)]?.id ?? null),
      Enter: () => {
        // Enter on a focused button or link still presses it.
        const focused = document.activeElement;
        if (focused instanceof HTMLButtonElement || focused instanceof HTMLAnchorElement) {
          focused.click();
          return;
        }
        const row = rows[cursor];
        if (row) open(row.id);
      },
      r: () => {
        if (!mayAct) return;
        setTemplate(false);
        // The text box may only appear after this render.
        setTimeout(() => textRef.current?.focus(), 0);
      },
      t: () => {
        if (mayAct) setTemplate(true);
      },
      a: takeOrHandOver,
      e: () => {
        if (mayAct && current.status !== "closed") setDialog("close");
      },
    },
    dialog === null,
  );

  const overdue = rows.filter((r) => r.replyDueAt && formatDue(r.replyDueAt, now).overdue).length;
  const window24 = current ? replyWindow(current.lastInboundAt, now) : null;

  return (
    <div className="flex h-full min-h-[32rem] flex-col">
      <PageHeader
        title="Inbox"
        description="WhatsApp messages that need a person. The longest wait is at the top."
        actions={
          <>
            <SelectField
              aria-label="Filter by party"
              value={partyType}
              onChange={(e) => setPartyType(e.target.value)}
            >
              <option value="">Everyone</option>
              <option value="shipper">Shippers</option>
              <option value="transporter">Transporters</option>
              <option value="driver">Drivers</option>
              <option value="unknown">Unknown numbers</option>
            </SelectField>
            <SelectField
              aria-label="Filter by language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              <option value="">All languages</option>
              {Object.entries(LANGUAGE).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </SelectField>
          </>
        }
      />
      <div role="tablist" aria-label="Inbox" className="mb-2 flex flex-wrap items-center gap-1">
        {SCOPES.map((s) => (
          <button
            key={s.key}
            type="button"
            role="tab"
            aria-selected={scope === s.key}
            onClick={() => {
              setScope(s.key);
              setCursorId(null);
            }}
            className="rounded-md border px-3 py-1 text-sm focus-ring aria-selected:border-primary aria-selected:bg-primary-soft aria-selected:text-primary-soft-foreground"
          >
            {s.label}
          </button>
        ))}
        {overdue > 0 ? (
          <span className="ml-2 text-sm font-medium text-danger">
            {overdue} past the reply time
          </span>
        ) : null}
      </div>

      <div className="grid min-h-0 flex-1 gap-2 lg:grid-cols-[18rem_minmax(0,1fr)_15rem] lg:grid-rows-[minmax(0,1fr)]">
        <div className="min-h-0 overflow-y-auto rounded-lg border bg-surface">
          {list.isError ? (
            <p role="alert" className="p-3 text-sm text-danger">
              {errorMessage(list.error)}
            </p>
          ) : list.isPending ? (
            <p className="p-3 text-sm text-muted-foreground">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">
              {scope === "mine" ? "Nothing assigned to you." : "No conversations here."}
            </p>
          ) : (
            <ul aria-label="Conversations">
              {rows.map((row, i) => (
                <ConversationItem
                  key={row.id}
                  row={row}
                  now={now}
                  isOpen={row.id === openId}
                  isCursor={i === cursor}
                  isMine={row.assignedTo === membership.staffId}
                  onOpen={() => open(row.id)}
                />
              ))}
            </ul>
          )}
        </div>

        {openId === null ? (
          <div className="grid place-items-center rounded-lg border bg-surface p-6 text-sm text-muted-foreground lg:col-span-2">
            Open a conversation to read and reply.
          </div>
        ) : one.isPending ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : current === null ? (
          <p role="alert" className="text-sm text-danger">
            {one.isError ? errorMessage(one.error) : "Conversation not found."}
          </p>
        ) : (
          <>
            <section
              aria-label={`Conversation with ${conversationTitle(current)}`}
              className="flex min-h-0 flex-col rounded-lg border bg-surface"
            >
              <header className="flex flex-wrap items-center gap-2 border-b p-2">
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-sm font-semibold">{conversationTitle(current)}</h2>
                  <p className="truncate text-xs text-muted-foreground">
                    {current.partyName && current.contactName ? `${current.contactName} · ` : ""}
                    <span className="font-mono">{current.fromMasked}</span>
                    {current.status === "closed" && current.closedReason
                      ? ` · Closed: ${current.closedReason}`
                      : ` · ${window24?.text ?? ""}`}
                  </p>
                </div>
                <StatusBadge status={current.status} label={STATUS_LABEL[current.status]} />
                <CallButton
                  target="conversation"
                  id={current.id}
                  name={conversationTitle(current)}
                />
                {current.partyType !== "unknown" && current.partyId ? (
                  <TicketButton
                    key={current.id}
                    start={{
                      side: current.partyType,
                      partyId: current.partyId,
                      partyName: current.partyName,
                      bookingId: current.bookingId,
                      bookingRef: current.bookingRef,
                      conversationId: current.id,
                    }}
                  />
                ) : null}
                {mayAct ? (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="min-h-8"
                      loading={takeIt.isPending}
                      onClick={takeOrHandOver}
                    >
                      {current.assignedTo === null ? "Take" : "Hand over"}
                      <Kbd keys="a" className="ml-1" />
                    </Button>
                    {current.status !== "closed" ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="min-h-8"
                        onClick={() => setDialog("close")}
                      >
                        Close <Kbd keys="e" className="ml-1" />
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </header>
              <Thread conversation={current} />
              {mayAct ? (
                <ReplyBox
                  key={current.id}
                  conversation={current}
                  windowOpen={window24?.open ?? false}
                  template={template}
                  onTemplateChange={setTemplate}
                  textRef={textRef}
                />
              ) : (
                <p className="border-t p-2 text-sm text-muted-foreground">
                  {canSend
                    ? `${current.assigneeName ?? "Someone else"} is handling this conversation. A team lead can move it.`
                    : "Your role can read messages but not reply."}
                </p>
              )}
            </section>
            <PartyCard conversation={current} canLink={mayAct} onLinked={refresh} />
            <ReasonDialog
              open={dialog === "close"}
              onOpenChange={(o) => setDialog(o ? "close" : null)}
              title={`Close the conversation with ${conversationTitle(current)}`}
              description="It opens again by itself when they write."
              confirmLabel="Close conversation"
              suggestions={["Answered", "Handled on a call", "No reply from them", "Wrong number"]}
              onConfirm={async (reason) => {
                await api.closeConversation(current.id, reason);
                await refresh();
                toast({ title: "Conversation closed", variant: "success" });
              }}
            />
            <HandOverDialog
              open={dialog === "assign"}
              onOpenChange={(o) => setDialog(o ? "assign" : null)}
              conversation={current}
              onDone={refresh}
            />
          </>
        )}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        <Kbd keys="j" /> <Kbd keys="k" /> move · <Kbd keys="Enter" /> open · <Kbd keys="r" /> reply
        · <Kbd keys="t" /> template · <Kbd keys="a" /> take or hand over · <Kbd keys="e" /> close
      </p>
    </div>
  );
}
