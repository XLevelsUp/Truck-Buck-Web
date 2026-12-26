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

/** Example values for template previews. */
const SAMPLE_VALUES: Record<string, string> = {
  address: "12 Mill Road, Erode",
  contact: "Priya",
  document: "RC book",
  driver: "Murugan",
  driver_phone: "+91 •••••• 3210",
  eta: "16 Dec, 9:00 am",
  fare: "24,500",
  instructions: "Use gate 2",
  location: "Salem",
  map_link: "https://maps.google.com/…",
  name: "Cauvery Mills",
  pickup: "15 Dec, 6:00 pm",
  pickup_time: "15 Dec, 6:00 pm",
  rate: "21,000",
  reason: "photo is blurred",
  received_by: "Anand",
  ref: "TB-BK-000101",
  route: "Erode to Chennai",
  truck: "14 ft LCV",
  url: "https://track.example/abc",
  valid_until: "17 Dec, 6:00 pm",
  vehicle: "TN30AB7002",
};

/** {{names}} in a text, each once, in order of first appearance (as the database reads them). */
export function templatePlaceholders(body: string): string[] {
  return [...new Set([...body.matchAll(/\{\{([a-z][a-z0-9_]*)\}\}/g)].map((m) => m[1]!))];
}

export const sampleValues = (body: string): Record<string, string> =>
  Object.fromEntries(templatePlaceholders(body).map((v) => [v, SAMPLE_VALUES[v] ?? ""]));

export const TEMPLATE_LIMIT = { whatsapp: 1024, sms: 160 } as const;

/** Things that get a template refused or cost more. Advice: the database checks the hard rules. */
export function templateAdvice(body: string, channel: "whatsapp" | "sms"): string[] {
  const text = body.trim();
  const advice: string[] = [];
  if (channel === "whatsapp") {
    if (/^\{\{/.test(text) || /\}\}$/.test(text))
      advice.push("Meta refuses texts that start or end with a value. Add a word or a full stop.");
    if (/\}\}\s*\{\{/.test(text))
      advice.push("Meta refuses two values side by side. Put words between them.");
  } else if (/[^ -~\s]/.test(text) && text.length > 70) {
    advice.push(
      "Hindi and Tamil SMS fit 70 characters a part, so this one costs more than one SMS.",
    );
  }
  return advice;
}
