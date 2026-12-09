import type { MessageRow } from "@/data/comms-api";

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
