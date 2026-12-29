import Link from "next/link";
import { MessageCircle, MessageSquareText } from "lucide-react";

import { Button } from "@truckbuck/ui/button";

import { getContent } from "@/content";
import { type Locale, localizedHref } from "@/i18n/locales";
import { routes } from "@/lib/routes";
import { whatsappUrl } from "@/lib/whatsapp";

/** Outline buttons on the brand-blue closing band. */
export const onBrandButton =
  "border-surface-brand-foreground/40 bg-transparent text-surface-brand-foreground hover:bg-surface-brand-foreground/10";

/**
 * "Chat on WhatsApp" and "Contact" buttons for the shipper, transporter and
 * driver pages. WhatsApp shows only when a number is configured; the contact
 * form always works, so there is always one way to reach a person.
 */
export function ContactActions({
  locale,
  message = "general",
  tone = "default",
}: {
  locale: Locale;
  /** Prefilled WhatsApp text. */
  message?: "general" | "transporter";
  tone?: "default" | "brand";
}) {
  const content = getContent(locale);
  const whatsapp = whatsappUrl(content.whatsapp[message]);
  const className = tone === "brand" ? onBrandButton : "";
  return (
    <>
      {whatsapp ? (
        <Button asChild variant="secondary" size="lg" className={className}>
          <a href={whatsapp} target="_blank" rel="noopener">
            <MessageCircle aria-hidden="true" /> {content.cta.chatOnWhatsapp}
          </a>
        </Button>
      ) : null}
      <Button asChild variant="secondary" size="lg" className={className}>
        <Link href={localizedHref(locale, routes.contact.path)}>
          <MessageSquareText aria-hidden="true" /> {content.nav.contact}
        </Link>
      </Button>
    </>
  );
}
