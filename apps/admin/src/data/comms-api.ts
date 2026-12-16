/** Communication hub (phase 7): messages to shippers, transporters and drivers. */

export type MessageChannel = "whatsapp" | "sms";
export type MessageStatus =
  "queued" | "sent" | "delivered" | "read" | "failed" | "held" | "cancelled";
export type PartyType = "shipper" | "transporter" | "driver";

export interface MessageRow {
  id: string;
  occurredAt: string;
  channel: MessageChannel;
  direction: "outbound" | "inbound";
  templateKey: string | null;
  language: "en" | "hi" | "ta" | null;
  summary: string | null;
  status: MessageStatus | null;
  lastError: string | null;
  attempts: number;
  sentAt: string | null;
  recipientMasked: string | null;
  bookingId: string | null;
  bookingRef: string | null;
  staffName: string | null;
  hasMedia: boolean;
}

/** Either a booking's messages or a party's. */
export type MessageScope = { bookingId: string } | { partyType: PartyType; partyId: string };

export type ConversationScope = "mine" | "unassigned" | "open" | "closed";
export type Language = "en" | "hi" | "ta";

/** One WhatsApp thread in the shared inbox. */
export interface Conversation {
  id: string;
  partyType: PartyType | "unknown";
  partyId: string | null;
  partyName: string | null;
  contactName: string | null;
  fromMasked: string;
  language: Language;
  /** open: waiting for us. pending: we replied. */
  status: "open" | "pending" | "closed";
  assignedTo: string | null;
  assigneeName: string | null;
  lastInboundAt: string | null;
  lastMessageAt: string | null;
  /** Free text is allowed only within 24 hours of their last message. */
  windowOpen: boolean;
  unreadCount: number;
  waitingSince: string | null;
  replyDueAt: string | null;
  bookingId: string | null;
  bookingRef: string | null;
  lastText: string | null;
  lastDirection: "inbound" | "outbound" | null;
  closedReason: string | null;
}

export interface ConversationMessage {
  id: string;
  occurredAt: string;
  channel: MessageChannel;
  direction: "inbound" | "outbound";
  templateKey: string | null;
  body: string | null;
  status: MessageStatus | null;
  lastError: string | null;
  staffName: string | null;
  bookingRef: string | null;
  hasMedia: boolean;
  canOpenMedia: boolean;
}

export interface ConversationContext {
  bookings: {
    id: string;
    ref: string;
    status: string;
    fromCity: string | null;
    toCity: string | null;
    pickup: string | null;
  }[];
  calls: {
    id: string;
    at: string;
    direction: string;
    disposition: string | null;
    summary: string | null;
    staff: string | null;
  }[];
}

export interface InboxTemplate {
  key: string;
  language: Language;
  body: string;
  variables: string[];
  status: "draft" | "submitted" | "approved" | "rejected" | "disabled";
}

export type TemplateStatus = InboxTemplate["status"];

/** One template in one language. `proposed` is a change waiting beside an approved text. */
export interface Template extends InboxTemplate {
  id: string;
  channel: MessageChannel;
  providerTemplate: string | null;
  editedBy: string | null;
  rejectReason: string | null;
  updatedAt: string;
  proposed: {
    body: string;
    variables: string[];
    providerTemplate: string | null;
    status: "draft" | "submitted" | "rejected";
    editedBy: string | null;
    rejectReason: string | null;
  } | null;
}

export interface TemplateInput {
  key: string;
  channel: MessageChannel;
  language: Language;
  body: string;
  providerTemplate: string | null;
}

export type TemplateStep =
  "submitted" | "approved" | "rejected" | "discard" | "disabled" | "enabled";

export type SendChannels = "whatsapp" | "whatsapp_then_sms" | "sms";

/** How one automatic message goes out. */
export interface NotificationRule {
  id: string;
  templateKey: string;
  partyType: PartyType;
  enabled: boolean;
  channels: SendChannels;
  /** Sent in quiet hours too. */
  urgent: boolean;
  /** State of the English texts; null when there is none. */
  whatsappStatus: TemplateStatus | null;
  smsStatus: TemplateStatus | null;
}

export type Reply =
  | { text: string | null; file: File | null }
  | { templateKey: string; language: Language; values: Record<string, string> };

export interface CommsApi {
  listConversations(
    accountId: string,
    filter: { scope: ConversationScope; partyType?: string | null; language?: string | null },
  ): Promise<Conversation[]>;
  getConversation(accountId: string, id: string): Promise<Conversation | null>;
  /** Newest first. Includes automatic messages to the same contact. */
  conversationMessages(id: string): Promise<ConversationMessage[]>;
  conversationContext(id: string): Promise<ConversationContext>;
  markConversationRead(id: string): Promise<void>;
  /** staffId null releases it to everyone. A reason is needed to give it to someone else. */
  assignConversation(id: string, staffId: string | null, reason?: string): Promise<void>;
  closeConversation(id: string, reason: string): Promise<void>;
  linkConversation(id: string, bookingId: string | null): Promise<void>;
  /** WhatsApp templates the account has, all languages. */
  listInboxTemplates(accountId: string): Promise<InboxTemplate[]>;
  /** Every WhatsApp and SMS template, all languages and states. */
  listTemplates(accountId: string): Promise<Template[]>;
  /** Saves a draft (or a proposal beside an approved text). Returns the template id. */
  saveTemplate(accountId: string, input: TemplateInput): Promise<string>;
  setTemplateStatus(
    id: string,
    to: TemplateStep,
    options?: { reason?: string; providerTemplate?: string },
  ): Promise<void>;
  listNotificationRules(accountId: string): Promise<NotificationRule[]>;
  saveNotificationRule(
    rule: Pick<NotificationRule, "id" | "enabled" | "channels" | "urgent">,
    reason: string,
  ): Promise<void>;
  /** Values for a template, filled from the linked booking where known. */
  templateValues(conversationId: string, key: string): Promise<Record<string, string>>;
  /** Queues the reply and returns its id, or why it is held. */
  sendReply(
    accountId: string,
    conversationId: string,
    reply: Reply,
  ): Promise<{ id: string; status: MessageStatus; error: string | null }>;
  /** Calls back when any conversation in the account changes. Returns an unsubscribe. */
  subscribeConversations(accountId: string, onChange: () => void): () => void;
  listMessages(accountId: string, scope: MessageScope): Promise<MessageRow[]>;
  /** Re-checks the contact, consent and values, then queues it again. Returns the new status. */
  retryMessage(id: string, reason: string): Promise<MessageStatus>;
  cancelMessage(id: string, reason: string): Promise<void>;
  /** Asks the sender to send one queued message now instead of at the next minute. */
  sendMessageNow(id: string): Promise<MessageStatus | null>;
  /** A 10-minute link to an attachment they or an agent sent (each open is audited). */
  messageMediaUrl(id: string): Promise<{ url: string; mimeType: string | null }>;
}
