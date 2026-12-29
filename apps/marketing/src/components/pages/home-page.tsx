import type { Metadata } from "next";

import { Coverage } from "@/components/home/coverage";
import { SocialProof } from "@/components/home/faq-and-proof";
import { AppDownload, GroupedFaq, TripPapers } from "@/components/home/fr8-sections";
import { Hero } from "@/components/home/hero";
import { HowItWorks } from "@/components/home/how-it-works";
import { Audiences, Comparison, FinalCta, TrustStrip } from "@/components/home/sections";
import { TruckCarousel } from "@/components/home/truck-carousel";
import { LiveCountersSection } from "@/components/live-counters";
import { LaneRateCards } from "@/components/rates/lane-rate-cards";
import { getContent } from "@/content";
import { cityName, stateName } from "@/content/catalog-names";
import { htmlLang, type Locale, localizedHref } from "@/i18n/locales";
import { indexableLocales } from "@/i18n/publishing";
import type { Assignment } from "@/lib/experiments";
import { routes } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { getCatalog, getFaqs, getSocialProof } from "@/server/catalog";
import { getPopularLanes } from "@/server/lane-rates";

/** Rate cards on the home page: FR8 shows eight popular lanes. */
const HOME_LANES = 6;

/**
 * hreflang alternates for a page that exists in every locale: reviewed
 * translations only. With English alone there is nothing to alternate
 * between, so no hreflang links are emitted.
 */
export function languageAlternates(path: `/${string}`) {
  const indexable = indexableLocales();
  if (indexable.length < 2) return undefined;
  return {
    ...Object.fromEntries(indexable.map((l) => [htmlLang[l], localizedHref(l, path)])),
    "x-default": path,
  };
}

export function homeMetadata(locale: Locale): Metadata {
  const content = getContent(locale);
  const base = pageMetadata({
    title: content.home.meta.title,
    description: content.site.description,
    path: localizedHref(locale, routes.home.path),
  });
  return {
    ...base,
    // The layout's "%s | TruckBuck" template skips a page in its own segment, so set it here.
    title: { absolute: `${content.site.name} — ${content.home.meta.title}` },
    alternates: { ...base.alternates, languages: languageAlternates(routes.home.path) },
  };
}

/**
 * The home page in every language, in FR8's order: search, stats, rates on popular routes,
 * app, truck sizes, benefits, trip papers, testimonials, FAQs by topic,
 * cities and routes.
 */
export async function HomePage({
  locale,
  assignment,
}: {
  locale: Locale;
  assignment?: Assignment;
}) {
  const content = getContent(locale);
  const [catalog, dbFaqs, social, lanes] = await Promise.all([
    getCatalog(),
    // English FAQs are ops-editable in Supabase; translations come from reviewed content keys.
    locale === "en" ? getFaqs("home") : Promise.resolve(null),
    getSocialProof(),
    getPopularLanes(HOME_LANES),
  ]);
  const cities = catalog.areas.map(({ slug, name, state }) => ({
    slug,
    name,
    state,
    label: cityName({ slug, name }, locale),
    stateLabel: stateName(state, locale),
  }));

  return (
    <>
      <Hero cities={cities} locale={locale} assignment={assignment} />
      {/* Counter labels are English-only, so the band shows on English pages only. */}
      {locale === "en" ? <LiveCountersSection /> : null}
      <LaneRateCards
        lanes={lanes}
        labels={content.home.laneRates}
        id="lane-rates-title"
        locale={locale}
        tone="muted"
      />
      <AppDownload locale={locale} />
      <TruckCarousel trucks={catalog.trucks} locale={locale} />
      <TrustStrip locale={locale} />
      <HowItWorks locale={locale} />
      <Audiences locale={locale} />
      <Comparison locale={locale} />
      {locale === "en" ? <TripPapers /> : null}
      <SocialProof testimonials={social.testimonials} logos={social.logos} locale={locale} />
      <GroupedFaq faqs={content.pageFaqs.home} dbFaqs={dbFaqs} locale={locale} />
      <Coverage
        areas={catalog.areas}
        lanes={catalog.lanes}
        isSample={catalog.usesSampleData}
        locale={locale}
      />
      <FinalCta locale={locale} />
    </>
  );
}
