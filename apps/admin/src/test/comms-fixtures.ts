import type { CommsApi, MessageRow, MessageStatus } from "@/data/comms-api";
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

/** In-memory messages for a booking (booking-1) and its shipper (shipper-1). */
export function createFakeCommsApi() {
  const state = {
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

  const api: CommsApi = {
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
