import type {
  CommsApi,
  Conversation,
  ConversationMessage,
  InboxTemplate,
  MessageRow,
  MessageStatus,
  NotificationRule,
  Reply,
  Template,
} from "@/data/comms-api";
import { OpsError } from "@/lib/errors";

const MIN = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MIN).toISOString();

function message(id: string, overrides: Partial<MessageRow>): MessageRow {
  return {
    id,
    occurredAt: ago(30),
    channel: "whatsapp",
    direction: "outbound",
    templateKey: "truck_assigned",
    language: "en",
    summary: "Truck TN09AB1234, driver Murugan for TB-BK-000101",
    status: "sent",
    lastError: null,
    attempts: 1,
    sentAt: ago(29),
    recipientMasked: "+91 •••••• 3210",
    bookingId: "booking-1",
    bookingRef: "TB-BK-000101",
    staffName: "Asha Rao",
    hasMedia: false,
    ...overrides,
  };
}

function conversation(id: string, overrides: Partial<Conversation>): Conversation {
  return {
    id,
    partyType: "shipper",
    partyId: "shipper-1",
    partyName: "Cauvery Mills",
    contactName: "Priya",
    fromMasked: "+91 •••••• 3210",
    language: "en",
    status: "open",
    assignedTo: null,
    assigneeName: null,
    lastInboundAt: ago(20),
    lastMessageAt: ago(20),
    windowOpen: true,
    unreadCount: 1,
    waitingSince: ago(20),
    replyDueAt: ago(5),
    bookingId: null,
    bookingRef: null,
    lastText: "Where is my truck?",
    lastDirection: "inbound",
    closedReason: null,
    ...overrides,
  };
}

function threadMessage(id: string, overrides: Partial<ConversationMessage>): ConversationMessage {
  return {
    id,
    occurredAt: ago(20),
    channel: "whatsapp",
    direction: "inbound",
    templateKey: null,
    body: "Where is my truck?",
    status: null,
    lastError: null,
    staffName: null,
    bookingRef: null,
    hasMedia: false,
    canOpenMedia: false,
    ...overrides,
  };
}

function template(id: string, overrides: Partial<Template>): Template {
  return {
    id,
    key: "trip_loaded",
    channel: "whatsapp",
    language: "en",
    body: "Truck Buck {{ref}}: loaded on {{vehicle}}.",
    variables: ["ref", "vehicle"],
    status: "draft",
    providerTemplate: null,
    editedBy: null,
    rejectReason: null,
    updatedAt: ago(600),
    proposed: null,
    ...overrides,
  };
}

/** In-memory messages for a booking (booking-1) and its shipper (shipper-1). */
export function createFakeCommsApi() {
  const state = {
    rules: [
      {
        id: "rule-1",
        templateKey: "truck_assigned",
        partyType: "shipper",
        enabled: true,
        channels: "whatsapp_then_sms",
        urgent: false,
        whatsappStatus: "approved",
        smsStatus: "draft",
      },
      {
        id: "rule-2",
        templateKey: "trip_loaded",
        partyType: "shipper",
        enabled: true,
        channels: "whatsapp",
        urgent: false,
        whatsappStatus: "draft",
        smsStatus: null,
      },
    ] as NotificationRule[],
    ruleReasons: [] as string[],
    messages: [
      message("msg-held", {
        occurredAt: ago(5),
        templateKey: "trip_loaded",
        summary: "TB-BK-000101: loaded",
        status: "held",
        lastError: "No WhatsApp consent from this contact",
        attempts: 0,
        sentAt: null,
      }),
      message("msg-sent", { status: "delivered" }),
      message("msg-reply", {
        occurredAt: ago(2),
        direction: "inbound",
        templateKey: null,
        summary: "Photo of the loaded truck",
        status: null,
        sentAt: null,
        attempts: 0,
        hasMedia: true,
        staffName: null,
      }),
      message("msg-quote", {
        occurredAt: ago(120),
        templateKey: "quote_sent",
        summary: "Quote TB-QT-000001: Rs 20,000 + GST",
        status: "read",
        hasMedia: true,
        bookingId: null,
        bookingRef: null,
      }),
    ] as MessageRow[],
    conversations: [
      conversation("conv-1", {}),
      conversation("conv-2", {
        partyType: "unknown",
        partyId: null,
        partyName: null,
        contactName: null,
        fromMasked: "+91 •••••• 5566",
        lastInboundAt: ago(26 * 60),
        lastMessageAt: ago(26 * 60),
        windowOpen: false,
        unreadCount: 0,
        waitingSince: ago(26 * 60),
        replyDueAt: ago(26 * 60 - 15),
        lastText: "Need a truck",
      }),
      conversation("conv-3", {
        partyType: "transporter",
        partyName: "Salem Roadlines",
        assignedTo: "staff-other",
        assigneeName: "Ravi Kumar",
        status: "pending",
        unreadCount: 0,
        waitingSince: null,
        replyDueAt: null,
        lastText: "Reaching by 6 pm",
        lastDirection: "outbound",
      }),
    ] as Conversation[],
    thread: {
      "conv-1": [threadMessage("t-1", {})],
      "conv-2": [threadMessage("t-2", { body: "Need a truck", occurredAt: ago(26 * 60) })],
      "conv-3": [
        threadMessage("t-3", { direction: "outbound", body: "Reaching by 6 pm", status: "read" }),
      ],
    } as Record<string, ConversationMessage[]>,
    templates: [
      {
        key: "trip_loaded",
        language: "en",
        body: "{{ref}}: loaded on {{vehicle}}.",
        variables: ["ref", "vehicle"],
        status: "approved",
      },
      {
        key: "load_offer",
        language: "en",
        body: "Load {{ref}}",
        variables: ["ref"],
        status: "rejected",
      },
    ] as InboxTemplate[],
    allTemplates: [
      template("tpl-draft", {}),
      template("tpl-live", {
        key: "load_taken",
        body: "Load {{ref}} is taken. Thank you.",
        variables: ["ref"],
        status: "approved",
        providerTemplate: "load_taken_v1",
      }),
      template("tpl-sent", {
        key: "load_taken",
        language: "hi",
        body: "लोड {{ref}} दे दिया गया है।",
        variables: ["ref"],
        status: "submitted",
        editedBy: "staff-ops_manager",
      }),
    ] as Template[],
    templateSaves: [] as object[],
    templateSteps: [] as { id: string; to: string; options: object | undefined }[],
    replies: [] as { id: string; reply: Reply }[],
    assigned: [] as { id: string; staffId: string | null; reason: string | undefined }[],
    closed: [] as { id: string; reason: string }[],
    retries: [] as { id: string; reason: string }[],
    cancels: [] as { id: string; reason: string }[],
    sentNow: [] as string[],
    mediaOpened: [] as string[],
  };

  const find = (id: string) => {
    const m = state.messages.find((x) => x.id === id);
    if (!m) throw new OpsError("forbidden", "Message not found");
    return m;
  };

  const conv = (id: string) => {
    const c = state.conversations.find((x) => x.id === id);
    if (!c) throw new OpsError("forbidden", "Conversation not found");
    return c;
  };

  const api: CommsApi = {
    listNotificationRules: () => Promise.resolve(state.rules),
    saveNotificationRule: ({ id, enabled, channels, urgent }, reason) => {
      state.ruleReasons.push(reason);
      state.rules = state.rules.map((r) => (r.id === id ? { ...r, enabled, channels, urgent } : r));
      return Promise.resolve();
    },
    listConversations: (_account, { scope, partyType, language }) =>
      Promise.resolve(
        state.conversations.filter(
          (c) =>
            (scope === "closed" ? c.status === "closed" : c.status !== "closed") &&
            (scope !== "unassigned" || c.assignedTo === null) &&
            (scope !== "mine" || (c.assignedTo !== null && c.assignedTo !== "staff-other")) &&
            (!partyType || c.partyType === partyType) &&
            (!language || c.language === language),
        ),
      ),
    getConversation: (_account, id) =>
      Promise.resolve(state.conversations.find((c) => c.id === id) ?? null),
    conversationMessages: (id) => Promise.resolve([...(state.thread[id] ?? [])]),
    conversationContext: () =>
      Promise.resolve({
        bookings: [
          {
            id: "booking-1",
            ref: "TB-BK-000101",
            status: "in_transit",
            fromCity: "Erode",
            toCity: "Chennai",
            pickup: ago(300),
          },
        ],
        calls: [],
      }),
    markConversationRead: (id) => {
      conv(id).unreadCount = 0;
      return Promise.resolve();
    },
    assignConversation: (id, staffId, reason) => {
      state.assigned.push({ id, staffId, reason });
      Object.assign(conv(id), { assignedTo: staffId, assigneeName: staffId ? "Asha Rao" : null });
      return Promise.resolve();
    },
    closeConversation: (id, reason) => {
      state.closed.push({ id, reason });
      conv(id).status = "closed";
      return Promise.resolve();
    },
    linkConversation: (id, bookingId) => {
      Object.assign(conv(id), { bookingId, bookingRef: bookingId ? "TB-BK-000101" : null });
      return Promise.resolve();
    },
    listInboxTemplates: () => Promise.resolve(state.templates),
    listTemplates: () => Promise.resolve(state.allTemplates.map((t) => ({ ...t }))),
    saveTemplate: (_account, input) => {
      state.templateSaves.push(input);
      const found = state.allTemplates.find(
        (t) => t.key === input.key && t.channel === input.channel && t.language === input.language,
      );
      const id = found?.id ?? `tpl-new-${state.templateSaves.length}`;
      if (found?.status === "approved")
        found.proposed = {
          body: input.body,
          variables: [],
          providerTemplate: input.providerTemplate,
          status: "draft",
          editedBy: "me",
          rejectReason: null,
        };
      else if (found) Object.assign(found, { body: input.body, status: "draft" });
      else state.allTemplates.push(template(id, { ...input, variables: [] }));
      return Promise.resolve(id);
    },
    setTemplateStatus: (id, to, options) => {
      state.templateSteps.push({ id, to, options });
      return Promise.resolve();
    },
    templateValues: (id) =>
      Promise.resolve<Record<string, string>>(conv(id).bookingId ? { ref: "TB-BK-000101" } : {}),
    sendReply: (_account, id, reply) => {
      state.replies.push({ id, reply });
      const messageId = `reply-${state.replies.length}`;
      const body = "text" in reply ? (reply.text ?? "(attachment)") : reply.templateKey;
      const base = message(messageId, { status: "queued", summary: body, bookingId: null });
      state.messages.push(base);
      state.thread[id] = [
        threadMessage(messageId, { direction: "outbound", body, status: "queued" }),
        ...(state.thread[id] ?? []),
      ];
      Object.assign(conv(id), { status: "pending", waitingSince: null, replyDueAt: null });
      return Promise.resolve({ id: messageId, status: "queued" as const, error: null });
    },
    subscribeConversations: () => () => undefined,
    listMessages: (_account, scope) =>
      Promise.resolve(
        state.messages.filter((m) =>
          "bookingId" in scope ? m.bookingId === scope.bookingId : true,
        ),
      ),
    retryMessage: (id, reason) => {
      const m = find(id);
      state.retries.push({ id, reason });
      m.status = "queued";
      m.lastError = null;
      m.attempts = 0;
      return Promise.resolve<MessageStatus>("queued");
    },
    cancelMessage: (id, reason) => {
      const m = find(id);
      state.cancels.push({ id, reason });
      m.status = "cancelled";
      m.lastError = `Cancelled: ${reason}`;
      return Promise.resolve();
    },
    messageMediaUrl: (id) => {
      find(id);
      state.mediaOpened.push(id);
      return Promise.resolve({ url: "blob:attachment", mimeType: "image/jpeg" });
    },
    sendMessageNow: (id) => {
      const m = find(id);
      state.sentNow.push(id);
      m.status = "sent";
      m.sentAt = new Date().toISOString();
      return Promise.resolve<MessageStatus>("sent");
    },
  };
  return { api, state };
}
