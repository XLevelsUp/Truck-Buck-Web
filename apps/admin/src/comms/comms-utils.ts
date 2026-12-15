import type { Conversation, InboxTemplate, MessageRow } from "@/data/comms-api";

export const LANGUAGE: Record<string, string> = { en: "English", hi: "Hindi", ta: "Tamil" };

/** Plain-language status, so colour is never the only signal. */
export function messageStatusLabel(m: Pick<MessageRow, "status" | "direction">): string {
  if (m.direction === "inbound") return "Received";
  switch (m.status) {
    case "queued":
      return "Sending";
    case "sent":
      return "Sent";
    case "delivered":
      return "Delivered";
    case "read":
      return "Read";
    case "failed":
      return "Not delivered";
    case "held":
      return "Needs you";
    case "cancelled":
      return "Cancelled";
    default:
      return "Logged";
  }
}

const HOUR = 3_600_000;

/** How long free text can still be sent: 24 hours from their last message. */
export function replyWindow(
  lastInboundAt: string | null,
  now: Date,
): { open: boolean; text: string } {
  const left = lastInboundAt ? Date.parse(lastInboundAt) + 24 * HOUR - now.getTime() : 0;
  if (left <= 0) return { open: false, text: "Templates only" };
  const hours = Math.floor(left / HOUR);
  return {
    open: true,
    text: hours >= 1 ? `${hours} h left to reply freely` : `${Math.ceil(left / 60_000)} min left`,
  };
}

/** Who the thread is with: the company, the person, or the masked number. */
export function conversationTitle(
  c: Pick<Conversation, "partyName" | "contactName" | "fromMasked">,
): string {
  return c.partyName ?? c.contactName ?? c.fromMasked;
}

/** The template with the values typed so far; gaps stay visible as [name]. */
export function previewTemplate(body: string, values: Record<string, string>): string {
  return body.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, name: string) => {
    const value = values[name]?.trim();
    return value ? value : `[${name.replaceAll("_", " ")}]`;
  });
}

/** Templates an agent may pick: approved ones, and drafts in the sandbox. */
export function usableTemplates(all: readonly InboxTemplate[], sandbox: boolean): InboxTemplate[] {
  return all.filter(
    (t) =>
      t.status === "approved" || (sandbox && (t.status === "draft" || t.status === "submitted")),
  );
}
