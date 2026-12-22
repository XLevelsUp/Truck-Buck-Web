import type { Content } from "@/content";
import { env } from "@/env";

/**
 * Click-to-chat link (wa.me) with a prefilled message, or null when no
 * WhatsApp number is configured — callers hide the button then.
 */
export function whatsappUrl(message: string): string | null {
  const number = env.NEXT_PUBLIC_WHATSAPP_NUMBER;
  if (!number) return null;
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

/** The two wa.me links and their text for the "book a truck or find a load" chooser. */
export interface WhatsAppChoice {
  bookHref: string;
  loadHref: string;
  labels: {
    button: string;
    title: string;
    book: string;
    bookHint: string;
    load: string;
    loadHint: string;
  };
}

/** The chooser's links in one language, or null when no WhatsApp number is set. */
export function whatsappChoice(content: Content, button: string): WhatsAppChoice | null {
  const bookHref = whatsappUrl(content.whatsapp.general);
  const loadHref = whatsappUrl(content.whatsapp.transporter);
  if (!bookHref || !loadHref) return null;
  const w = content.whatsapp;
  return {
    bookHref,
    loadHref,
    labels: {
      button,
      title: w.chooserTitle,
      book: w.chooserBook,
      bookHint: w.chooserBookHint,
      load: w.chooserLoad,
      loadHint: w.chooserLoadHint,
    },
  };
}
