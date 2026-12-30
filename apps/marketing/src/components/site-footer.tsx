import Link from "next/link";
import type { ReactNode } from "react";

import { Logo } from "@truckbuck/ui/logo";
import { formatIndianMobile } from "@truckbuck/utils";

import { getContent } from "@/content";
import { hasPublishedPosts } from "@/content/blog";
import { company } from "@/content/company";
import { env } from "@/env";
import { type Locale, localizedOrEnglish } from "@/i18n/locales";
import { blogPath, getPriceHrefFor, routes } from "@/lib/routes";
import { whatsappUrl } from "@/lib/whatsapp";

import { CookieSettingsButton } from "./analytics";
import { AppBadges } from "./app-badges";
import { LanguageSwitcher } from "./language-switcher";
import { MissingFact, type NfcRef } from "./missing-fact";

function FooterColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid content-start gap-3">
      <h2 className="font-bold md:text-lg">{title}</h2>
      <ul className="grid gap-2 text-muted-foreground">{children}</ul>
    </div>
  );
}

function FooterLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <li>
      <Link
        href={href}
        className="inline-flex min-h-8 items-center rounded-sm focus-ring hover:text-foreground hover:underline"
      >
        {children}
      </Link>
    </li>
  );
}

/** Fact line: shows the value, or a missing-fact marker in dev (nothing in production). */
function Fact({ label, value, missing }: { label: string; value: string | null; missing: NfcRef }) {
  return (
    <li>
      {value ? (
        <>
          <span className="text-foreground">{label}:</span> {value}
        </>
      ) : (
        <MissingFact what={missing} />
      )}
    </li>
  );
}

export function SiteFooter({
  locale = "en",
  availableLocales = ["en"],
}: {
  locale?: Locale;
  availableLocales?: Locale[];
}) {
  const content = getContent(locale);
  const whatsapp = whatsappUrl(content.whatsapp.general);
  const phone = company.supportPhone ? formatIndianMobile(company.supportPhone) : null;
  const year = 2026;
  // No empty "Contact" heading: until NFC-6, 7, 12 and 14 arrive it shows only in development.
  const hasContact =
    process.env.NODE_ENV !== "production" ||
    [phone, company.supportEmail, whatsapp, company.supportHours, company.social[0]].some(Boolean);

  return (
    <footer className="border-t bg-surface pb-20 md:pb-0">
      <div className="mx-auto grid max-w-(--container-content) grid-cols-2 gap-x-6 gap-y-10 page-gutter py-12 md:grid-cols-3 lg:flex lg:flex-wrap lg:justify-between lg:gap-x-12">
        <FooterColumn title={content.company.forBusinessTitle}>
          <FooterLink href={getPriceHrefFor(locale)}>{content.cta.getPrice}</FooterLink>
          <FooterLink href={routes.freightCalculator.path}>
            {content.nav.freightCalculator}
          </FooterLink>
          <FooterLink href={routes.onlineBooking.path}>{content.nav.onlineBooking}</FooterLink>
          <FooterLink href={routes.trucks.path}>{content.nav.trucks}</FooterLink>
          <FooterLink href={routes.containerTrucks.path}>{content.nav.containerTrucks}</FooterLink>
          <FooterLink href={localizedOrEnglish(locale, routes.shippers.path)}>
            {content.nav.shippers}
          </FooterLink>
          <FooterLink href={routes.pricing.path}>{content.nav.pricing}</FooterLink>
        </FooterColumn>

        <FooterColumn title={content.company.partnersTitle}>
          <FooterLink href={localizedOrEnglish(locale, routes.transporters.path)}>
            {content.nav.findLoad}
          </FooterLink>
          <FooterLink href={localizedOrEnglish(locale, routes.drivers.path)}>
            {content.nav.drivers}
          </FooterLink>
          <li className="pt-2">
            <AppBadges locale={locale} />
          </li>
        </FooterColumn>

        <FooterColumn title={content.company.companyTitle}>
          <FooterLink href={routes.about.path}>{content.nav.about}</FooterLink>
          <FooterLink href={routes.safety.path}>{content.nav.safety}</FooterLink>
          <FooterLink href={routes.help.path}>{content.nav.help}</FooterLink>
          <FooterLink href={localizedOrEnglish(locale, routes.contact.path)}>
            {content.nav.contact}
          </FooterLink>
          {hasPublishedPosts() ? <FooterLink href={blogPath}>{content.nav.blog}</FooterLink> : null}
        </FooterColumn>

        {hasContact ? (
          <FooterColumn title={content.company.contactTitle}>
            <li>
              {phone ? (
                <a
                  href={`tel:${company.supportPhone}`}
                  className="rounded-sm focus-ring hover:underline"
                >
                  {content.company.phone}: {phone}
                </a>
              ) : (
                <MissingFact what="support phone (NFC-6)" />
              )}
            </li>
            <li>
              {company.supportEmail ? (
                <a
                  href={`mailto:${company.supportEmail}`}
                  className="rounded-sm focus-ring hover:underline"
                >
                  {content.company.email}: {company.supportEmail}
                </a>
              ) : (
                <MissingFact what="support email (NFC-6)" />
              )}
            </li>
            <li>
              {whatsapp ? (
                <a
                  href={whatsapp}
                  target="_blank"
                  rel="noopener"
                  className="rounded-sm focus-ring hover:underline"
                >
                  {content.company.whatsapp}
                </a>
              ) : (
                <MissingFact what="WhatsApp number (NFC-7)" />
              )}
            </li>
            <Fact
              label={content.company.hours}
              value={company.supportHours}
              missing="support hours (NFC-12)"
            />
            {company.social.length > 0 ? (
              company.social.map((s) => (
                <FooterLink key={s.href} href={s.href}>
                  {s.label}
                </FooterLink>
              ))
            ) : (
              <li>
                <MissingFact what="social links (NFC-14)" />
              </li>
            )}
          </FooterColumn>
        ) : null}

        <FooterColumn title={content.company.legalTitle}>
          <FooterLink href={routes.privacy.path}>{content.nav.privacy}</FooterLink>
          <FooterLink href={routes.terms.path}>{content.nav.terms}</FooterLink>
          <FooterLink href={routes.refundPolicy.path}>{content.nav.refund}</FooterLink>
          <FooterLink href={routes.grievance.path}>{content.nav.grievance}</FooterLink>
          <FooterLink href={routes.accountDeletion.path}>{content.nav.accountDeletion}</FooterLink>
          {env.NEXT_PUBLIC_GTM_ID ? (
            <li>
              <CookieSettingsButton label={content.consent.settings} />
            </li>
          ) : null}
        </FooterColumn>
      </div>

      <div className="border-t">
        <div className="mx-auto grid max-w-(--container-content) gap-4 page-gutter py-6 text-sm text-muted-foreground md:grid-cols-[auto_1fr] md:items-start md:gap-8">
          <div className="grid content-start gap-4">
            <Logo title="" className="h-12" />
            <LanguageSwitcher
              current={locale}
              available={availableLocales}
              label={content.common.languageLabelFooter}
            />
          </div>
          <ul className="grid gap-1">
            <Fact
              label={content.site.name}
              value={company.legalName}
              missing="registered legal name (NFC-4)"
            />
            <Fact
              label={content.company.address}
              value={company.registeredAddress}
              missing="registered office (NFC-4)"
            />
            <Fact label={content.company.cin} value={company.cin} missing="CIN (NFC-4)" />
            <Fact label={content.company.gstin} value={company.gstin} missing="GSTIN (NFC-4)" />
            <li>
              © {year} {company.legalName ?? content.site.name}. {content.footer.rights}
            </li>
          </ul>
        </div>
      </div>
    </footer>
  );
}
