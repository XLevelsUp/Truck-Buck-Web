import type { Metadata } from "next";
import Link from "next/link";
import {
  BadgeIndianRupee,
  ChartColumn,
  FileCheck2,
  FileX2,
  Handshake,
  MapPinned,
  PhoneOff,
  ReceiptText,
  SearchX,
  ShieldCheck,
  Users,
} from "lucide-react";

import { Button } from "@truckbuck/ui/button";

import { ContactActions, onBrandButton } from "@/components/contact-actions";
import { BusinessAccountForm } from "@/components/forms/business-account-form";
import { FeatureGrid, FinalCta, PageFaq, PageHero } from "@/components/page/page-blocks";
import { Section, SectionHeading } from "@/components/page/section";
import { languageAlternates } from "@/components/pages/home-page";
import { TruckPicture } from "@/components/trucks/truck-picture";
import { getContent } from "@/content";
import { company } from "@/content/company";
import { env } from "@/env";
import { type Locale, localizedHref } from "@/i18n/locales";
import { heroCopy, type HeroVariant } from "@/lib/experiments";
import { getPriceHrefFor, routes } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";

export function shippersMetadata(locale: Locale): Metadata {
  const { meta } = getContent(locale).shippers;
  const base = pageMetadata({
    title: meta.title,
    description: meta.description,
    path: localizedHref(locale, routes.shippers.path),
  });
  return {
    ...base,
    alternates: { ...base.alternates, languages: languageAlternates(routes.shippers.path) },
  };
}

/** Same order as `problems.items`: a fix is promised only once the client confirms it. */
const problemConfirmed = [
  true,
  true,
  company.claims.tripStatusUpdates,
  company.claims.podEveryTrip,
];

const problemIcons = [
  <PhoneOff key="a" />,
  <Handshake key="b" />,
  <SearchX key="c" />,
  <FileX2 key="d" />,
];

/** /shippers in every language (and its A/B hero variants, English only). */
export function ShippersPage({
  locale,
  heroVariant,
}: {
  locale: Locale;
  heroVariant?: HeroVariant | undefined;
}) {
  const content = getContent(locale);
  const priceHref = getPriceHrefFor(locale);
  const s = content.shippers;
  const f = content.features;
  const hero = heroCopy("shippers", locale, heroVariant);
  return (
    <>
      <PageHero
        eyebrow={s.hero.eyebrow}
        title={hero.title}
        lead={hero.lead}
        variant={hero.variant}
        actions={
          <>
            <Button asChild variant="cta" size="lg">
              <a href="#business-account">{hero.cta}</a>
            </Button>
            <Button asChild variant="secondary" size="lg">
              <Link href={priceHref}>{s.hero.secondary}</Link>
            </Button>
          </>
        }
        aside={
          <div
            aria-hidden="true"
            className="hidden place-items-center rounded-2xl bg-surface-muted p-8 lg:grid"
          >
            <TruckPicture kind="container-32ft" sizes="(min-width: 1024px) 32rem, 1px" />
          </div>
        }
      />

      <Section labelledBy="problems-title" tone="muted">
        <SectionHeading id="problems-title" title={s.problems.title} />
        <ul className="grid gap-4 md:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
          {s.problems.items.map((problem, index) =>
            problemConfirmed[index] ? (
              <li
                key={problem.title}
                className="grid content-start gap-2 rounded-xl border bg-surface p-5"
              >
                <span
                  aria-hidden="true"
                  className="grid size-11 place-items-center rounded-lg bg-danger-soft text-danger-soft-foreground [&_svg]:size-5"
                >
                  {problemIcons[index]}
                </span>
                <h3 className="text-lg font-bold">{problem.title}</h3>
                <p className="text-muted-foreground">{problem.body}</p>
              </li>
            ) : null,
          )}
        </ul>
      </Section>

      <Section labelledBy="features-title">
        <SectionHeading id="features-title" title={s.featuresTitle} />
        <FeatureGrid
          roadmapLabel={content.common.roadmap}
          items={[
            { key: "upfrontFare", icon: <BadgeIndianRupee />, ...f.upfrontFare },
            { key: "vettedNetwork", icon: <ShieldCheck />, ...f.vettedNetwork },
            { key: "liveTracking", icon: <MapPinned />, ...f.liveTracking },
            { key: "podPhotoSignature", icon: <FileCheck2 />, ...f.podPhotoSignature },
            { key: "gstInvoices", icon: <ReceiptText />, ...f.gstInvoices },
            { key: "tripReports", icon: <ChartColumn />, ...f.tripReports },
            { key: "teamAccounts", icon: <Users />, ...f.teamAccounts },
          ]}
        />
      </Section>

      <Section labelledBy="business-account-title" id="business-account" tone="muted">
        <SectionHeading id="business-account-title" title={s.form.title} lead={s.form.lead} />
        <div className="max-w-3xl rounded-2xl border bg-surface p-4 shadow-sm md:p-8">
          <BusinessAccountForm
            labels={{ form: s.form, forms: content.forms, common: content.common }}
            privacyHref={routes.privacy.path}
            turnstileSiteKey={env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null}
            locale={locale}
          />
        </div>
      </Section>

      <PageFaq faqs={content.pageFaqs.shippers} title={content.common.faqTitle} />

      <FinalCta
        title={s.final.title}
        body={s.final.body}
        actions={
          <>
            <Button asChild variant="cta" size="lg">
              <Link href={priceHref}>{content.cta.getPrice}</Link>
            </Button>
            <Button asChild variant="secondary" size="lg" className={onBrandButton}>
              <a href="#business-account">{hero.cta}</a>
            </Button>
          </>
        }
        aside={
          <div className="flex flex-wrap gap-3">
            <ContactActions locale={locale} tone="brand" />
          </div>
        }
      />
    </>
  );
}
