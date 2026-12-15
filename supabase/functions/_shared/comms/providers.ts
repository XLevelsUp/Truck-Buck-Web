// Messaging providers for the communication hub (phase 7).
//
// Every channel sits behind one interface. The mock (the default) sends
// nothing and returns a fake reference, so the console can be built and
// tested before a provider is chosen. WhatsApp also has a Meta Cloud API
// implementation (the same API the marketing site uses), selected with
// WHATSAPP_PROVIDER=meta once WHATSAPP_CLOUD_TOKEN and
// WHATSAPP_PHONE_NUMBER_ID are set. Telephony and SMS stay mock until the
// client picks providers (see docs/ops-console/manual-inputs-and-follow-ups.md).

export type Lang = "en" | "hi" | "ta";

export interface SendResult {
  /** 'sent': accepted by the provider. 'held': needs a person (never retried). 'failed': retried by the queue. */
  status: "sent" | "held" | "failed";
  ref?: string;
  error?: string;
}

/** A short-lived link to a file the provider fetches. */
export interface Media {
  url: string;
  fileName: string;
}

export interface TemplateMessage {
  to: string; // E.164
  /** The provider's approved template name (message_templates.provider_template). */
  template: string | null;
  templateApproved: boolean;
  language: Lang;
  /** Values in the template's declared order. */
  params: string[];
  /** Rendered text, for providers without templates (mock, SMS) and logs. */
  body: string;
  /** A PDF or image to attach. */
  media?: Media | null;
}

export interface WhatsappProvider {
  name: string;
  sendTemplate(message: TemplateMessage): Promise<SendResult>;
  /** Free text and / or one file, inside the 24-hour window after the customer's last message. */
  sendText(to: string, text: string | null, media?: Media | null): Promise<SendResult>;
}

export interface SmsProvider {
  name: string;
  send(message: TemplateMessage): Promise<SendResult>;
}

const mockRef = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;

export const mockWhatsapp: WhatsappProvider = {
  name: "mock",
  // The mock "sends" drafts too, so every flow can be tested before Meta approves templates.
  sendTemplate: async () => ({ status: "sent", ref: mockRef("mock-wa") }),
  sendText: async () => ({ status: "sent", ref: mockRef("mock-wa") }),
};

export const mockSms: SmsProvider = {
  name: "mock",
  send: async () => ({ status: "sent", ref: mockRef("mock-sms") }),
};

const GRAPH_VERSION = "v21.0";
/** Meta rejects template params with newlines, tabs or 4+ spaces. */
const param = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 1000) || "-";

export function metaWhatsapp(token: string, phoneNumberId: string): WhatsappProvider {
  async function post(payload: Record<string, unknown>): Promise<SendResult> {
    try {
      const response = await fetch(
        `https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
          signal: AbortSignal.timeout(10_000),
        },
      );
      const data = (await response.json().catch(() => ({}))) as {
        messages?: { id: string }[];
        error?: { message?: string; code?: number };
      };
      if (!response.ok) {
        const message = data.error?.message ?? `HTTP ${response.status}`;
        // 131026 undeliverable, 131047 outside the 24 h window, 132001 template missing: a person must act.
        const permanent = [131026, 131047, 132000, 132001, 132005, 132007].includes(
          data.error?.code ?? 0,
        );
        return { status: permanent ? "held" : "failed", error: message };
      }
      return { status: "sent", ref: data.messages?.[0]?.id };
    } catch (error) {
      return { status: "failed", error: error instanceof Error ? error.message : String(error) };
    }
  }

  return {
    name: "meta",
    sendTemplate: (m) => {
      if (!m.template || !m.templateApproved) {
        return Promise.resolve({ status: "held", error: "Template not approved for WhatsApp yet" });
      }
      const components: Record<string, unknown>[] = [];
      if (m.media) {
        // The approved template must have a DOCUMENT header (quote_sent, trip_delivered_pod).
        components.push({
          type: "header",
          parameters: [
            { type: "document", document: { link: m.media.url, filename: m.media.fileName } },
          ],
        });
      }
      if (m.params.length) {
        components.push({
          type: "body",
          parameters: m.params.map((text) => ({ type: "text", text: param(text) })),
        });
      }
      return post({
        to: m.to.replace(/^\+/, ""),
        type: "template",
        template: { name: m.template, language: { code: m.language }, components },
      });
    },
    sendText: (to, text, media) => {
      const recipient = to.replace(/^\+/, "");
      if (media) {
        // Captions are limited to 1024 characters.
        const caption = text ? { caption: text.slice(0, 1024) } : {};
        return /\.(jpe?g|png)$/i.test(media.fileName)
          ? post({ to: recipient, type: "image", image: { link: media.url, ...caption } })
          : post({
              to: recipient,
              type: "document",
              document: { link: media.url, filename: media.fileName, ...caption },
            });
      }
      return post({
        to: recipient,
        type: "text",
        text: { preview_url: false, body: (text ?? "").slice(0, 4096) },
      });
    },
  };
}

export function whatsappProvider(): WhatsappProvider {
  if (Deno.env.get("WHATSAPP_PROVIDER") === "meta") {
    const token = Deno.env.get("WHATSAPP_CLOUD_TOKEN");
    const phone = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
    if (token && phone) return metaWhatsapp(token, phone);
    console.warn("[comms] WHATSAPP_PROVIDER=meta without credentials: using the mock");
  }
  return mockWhatsapp;
}

export function smsProvider(): SmsProvider {
  return mockSms;
}

/**
 * Staging safety: when COMMS_ALLOWLIST is set (comma-separated E.164), real
 * providers only send to those numbers. Mocks send nothing, so they skip it.
 */
export function blockedByAllowlist(to: string, providerName: string): boolean {
  if (providerName === "mock") return false;
  const list = (Deno.env.get("COMMS_ALLOWLIST") ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  return list.length > 0 && !list.includes(to);
}
