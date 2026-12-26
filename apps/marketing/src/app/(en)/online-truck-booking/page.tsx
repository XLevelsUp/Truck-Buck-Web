import type { Metadata } from "next";

import { MissingFact, type NfcRef } from "@/components/missing-fact";
import { PageFaq, PageHero } from "@/components/page/page-blocks";
import { Section, SectionHeading } from "@/components/page/section";
import { RateSearchCard } from "@/components/rates/rate-search-card";
import { getContent } from "@/content";
import { company } from "@/content/company";
import { routes } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { getCatalog } from "@/server/catalog";

const content = getContent();
const o = content.onlineBooking;

export const metadata: Metadata = pageMetadata({
  title: o.meta.title,
  description: o.meta.description,
  path: routes.onlineBooking.path,
});

/**
 * /online-truck-booking: how booking works today. Until customer accounts
 * (phase 3), "Book" sends the route, truck and rate to an agent who confirms.
 * Steps that rest on a claim the client hasn't confirmed stay hidden.
 */
export default async function OnlineBookingPage() {
  const catalog = await getCatalog();
  const s = o.steps;
  const steps: {
    key: string;
    title: string;
    body: string;
    confirmed: boolean;
    missing?: NfcRef;
  }[] = [
    { key: "search", ...s.search, confirmed: true },
    { key: "compare", ...s.compare, confirmed: true },
    { key: "book", ...s.book, confirmed: true },
    { key: "confirm", ...s.confirm, confirmed: true },
    {
      key: "track",
      ...s.track,
      confirmed: company.claims.tripStatusUpdates,
      missing: "trip updates claim (NFC-11)",
    },
    { key: "pod", ...s.pod, confirmed: company.claims.podEveryTrip, missing: "POD claim (NFC-11)" },
  ];
  const production = process.env.NODE_ENV === "production";
  const visible = steps.filter((step) => step.confirmed || !production);

  return (
    <>
      <PageHero
        eyebrow={o.hero.eyebrow}
        title={o.hero.title}
        lead={o.hero.lead}
        aside={<RateSearchCard title={o.searchTitle} catalog={catalog} />}
      />

      <Section labelledBy="steps-title" tone="muted">
        <SectionHeading id="steps-title" title={o.stepsTitle} />
        <ol className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {visible.map((step, index) => (
            <li key={step.key} className="flex gap-4 rounded-xl border bg-surface p-5">
              <span
                aria-hidden="true"
                className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft font-bold text-primary-soft-foreground"
              >
                {index + 1}
              </span>
              <span className="grid content-start gap-1">
                <h3 className="text-lg font-bold">{step.title}</h3>
                <span className="text-muted-foreground">{step.body}</span>
                {!step.confirmed && step.missing ? <MissingFact what={step.missing} /> : null}
              </span>
            </li>
          ))}
        </ol>
      </Section>

      <Section labelledBy="why-title">
        <SectionHeading id="why-title" title={o.whyTitle} />
        <ul className="grid gap-4 md:grid-cols-2">
          {o.why.map((item) => (
            <li
              key={item.title}
              className="grid content-start gap-1 rounded-xl border bg-surface p-5"
            >
              <h3 className="text-lg font-bold">{item.title}</h3>
              <p className="text-muted-foreground">{item.body}</p>
            </li>
          ))}
        </ul>
      </Section>

      <PageFaq faqs={o.faqs} title={content.common.faqTitle} />
    </>
  );
}
