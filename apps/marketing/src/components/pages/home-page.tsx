import type { Metadata } from "next";

import { Coverage } from "@/components/home/coverage";
import { SocialProof } from "@/components/home/faq-and-proof";
import { FinalSearch } from "@/components/home/final-search";
import { Hero } from "@/components/home/hero";
import { HomeFaq } from "@/components/home/home-faq";
import { HowItWorks } from "@/components/home/how-it-works";
import { Partners } from "@/components/home/partners";
import { TripPapers } from "@/components/home/trip-papers";
import { TruckSizer } from "@/components/home/truck-sizer";
import { WhyUs } from "@/components/home/why-us";
import { LiveCountersSection } from "@/components/live-counters";
import { RateBoard } from "@/components/rates/rate-board";
import { getContent } from "@/content";
import { cityName, stateName } from "@/content/catalog-names";
import { htmlLang, type Locale, localizedHref } from "@/i18n/locales";
import { indexableLocales } from "@/i18n/publishing";
import type { Assignment } from "@/lib/experiments";
import { routes } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { getCatalog, getFaqs, getSocialProof } from "@/server/catalog";
import { getPopularLanes } from "@/server/lane-rates";

/** Routes on the home page's rate board. */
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
    // The layout's "%s | Truck Buck" template skips a page in its own segment, so set it here.
    title: { absolute: `${content.site.name} — ${content.home.meta.title}` },
    alternates: { ...base.alternates, languages: languageAlternates(routes.home.path) },
  };
}

/**
 * The home page in every language, as one road (docs/landing-page-plan.md):
 * search, rates on popular routes, truck sizes, how it works, why us, truck owners
 * and drivers, cities, trip papers, questions, and the search again.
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
  const cities = catalog.areas.map(({ slug, name, state, aliases }) => ({
    slug,
    name,
    state,
    aliases,
    label: cityName({ slug, name }, locale),
    stateLabel: stateName(state, locale),
  }));

  return (
    <>
      <Hero cities={cities} locale={locale} assignment={assignment} />
      {/* Counter labels are English-only, so the band shows on English pages only. */}
      {locale === "en" ? <LiveCountersSection /> : null}
      <RateBoard
        lanes={lanes}
        labels={content.home.laneRates}
        id="lane-rates-title"
        locale={locale}
        tone="muted"
      />
      <TruckSizer trucks={catalog.trucks} locale={locale} />
      <HowItWorks lane={lanes[0]} locale={locale} />
      <WhyUs locale={locale} />
      <Partners locale={locale} />
      <Coverage
        areas={catalog.areas}
        lanes={catalog.lanes}
        isSample={catalog.usesSampleData}
        locale={locale}
      />
      <TripPapers locale={locale} />
      <SocialProof testimonials={social.testimonials} logos={social.logos} locale={locale} />
      <HomeFaq faqs={dbFaqs} locale={locale} />
      <FinalSearch cities={cities} locale={locale} />
    </>
  );
}
