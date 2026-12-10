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

export interface CommsApi {
  listMessages(accountId: string, scope: MessageScope): Promise<MessageRow[]>;
  /** Re-checks the contact, consent and values, then queues it again. Returns the new status. */
  retryMessage(id: string, reason: string): Promise<MessageStatus>;
  cancelMessage(id: string, reason: string): Promise<void>;
  /** Asks the sender to send one queued message now instead of at the next minute. */
  sendMessageNow(id: string): Promise<MessageStatus | null>;
  /** A 10-minute link to an attachment a customer sent (each open is audited). */
  messageMediaUrl(id: string): Promise<{ url: string; mimeType: string | null }>;
}
