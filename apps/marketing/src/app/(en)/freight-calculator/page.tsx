import type { Metadata } from "next";
import { Check, X } from "lucide-react";

import { Badge } from "@truckbuck/ui/badge";

import { PageFaq, PageHero } from "@/components/page/page-blocks";
import { Section, SectionHeading } from "@/components/page/section";
import { LaneRateCards } from "@/components/rates/lane-rate-cards";
import { RateSearchCard } from "@/components/rates/rate-search-card";
import { getContent } from "@/content";
import { fill, trimNumber } from "@/lib/format";
import { routes } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { getCatalog, getRateCard } from "@/server/catalog";
import { getPopularLanes, MIN_TRIPS, WINDOW_DAYS } from "@/server/lane-rates";

const content = getContent();
const f = content.freightCalculator;

export const metadata: Metadata = pageMetadata({
  title: f.meta.title,
  description: f.meta.description,
  path: routes.freightCalculator.path,
});

/** The smallest truck with a rate card: its card explains what a rate covers. */
async function referenceCard() {
  const { trucks } = await getCatalog();
  for (const truck of [...trucks].sort((a, b) => a.payloadTonnes - b.payloadTonnes)) {
    const card = await getRateCard(truck.slug);
    if (card) return { truck, card: card.card, sample: card.isSample };
  }
  return null;
}

/**
 * /freight-calculator, FR8's calculator page: the rate search, how the rate
 * and range are worked out, what a rate covers, and rates on popular routes.
 */
export default async function FreightCalculatorPage() {
  const [catalog, reference, lanes] = await Promise.all([
    getCatalog(),
    referenceCard(),
    getPopularLanes(6),
  ]);
  const card = reference?.card;
  const changes = [
    card && card.nightSurchargePct > 0
      ? fill(f.changes.night, {
          start: card.nightStartHourIst,
          end: card.nightEndHourIst,
          pct: trimNumber(card.nightSurchargePct),
        })
      : null,
    card && card.urgentSurchargePct > 0 && card.urgentWithinHours > 0
      ? fill(f.changes.urgent, {
          hours: trimNumber(card.urgentWithinHours),
          pct: trimNumber(card.urgentSurchargePct),
        })
      : null,
    card && card.excludes.length > 0 ? f.changes.tolls : null,
    f.changes.route,
  ].filter((line): line is string => line !== null);

  return (
    <>
      <PageHero
        eyebrow={f.hero.eyebrow}
        title={f.hero.title}
        lead={f.hero.lead}
        aside={<RateSearchCard title={f.searchTitle} catalog={catalog} />}
      />

      <Section labelledBy="how-title">
        <SectionHeading id="how-title" title={f.howTitle} />
        <ul className="grid gap-4 md:grid-cols-2">
          {f.how.map((item) => (
            <li
              key={item.key}
              className="grid content-start gap-1 rounded-xl border bg-surface p-5"
            >
              <h3 className="text-lg font-bold">{item.title}</h3>
              <p className="text-muted-foreground">
                {fill(item.body, { minTrips: MIN_TRIPS, days: WINDOW_DAYS })}
              </p>
            </li>
          ))}
        </ul>
      </Section>

      {reference ? (
        <Section labelledBy="covers-title" tone="muted">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <SectionHeading
              id="covers-title"
              title={f.coversTitle}
              lead={fill(f.coversLead, { truck: reference.truck.name })}
            />
            {reference.sample ? <Badge variant="warning">{content.common.sample}</Badge> : null}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {[
              {
                key: "included",
                title: f.included,
                items: reference.card.includes,
                icon: <Check />,
              },
              { key: "excluded", title: f.excluded, items: reference.card.excludes, icon: <X /> },
            ]
              .filter((list) => list.items.length > 0)
              .map((list) => (
                <div
                  key={list.key}
                  className="grid content-start gap-3 rounded-xl border bg-surface p-5"
                >
                  <h3 className="text-lg font-bold">{list.title}</h3>
                  <ul className="grid gap-2">
                    {list.items.map((item) => (
                      <li key={item} className="flex gap-2">
                        <span aria-hidden="true" className="text-muted-foreground [&_svg]:size-5">
                          {list.icon}
                        </span>
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </div>
        </Section>
      ) : null}

      <Section labelledBy="changes-title">
        <SectionHeading id="changes-title" title={f.changesTitle} />
        <ul className="grid max-w-prose list-disc gap-2 pl-5">
          {changes.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Section>

      <LaneRateCards
        lanes={lanes}
        labels={{ ...content.home.laneRates, title: f.lanesTitle }}
        id="calculator-lanes-title"
        tone="muted"
      />

      <PageFaq faqs={f.faqs} title={content.common.faqTitle} />
    </>
  );
}
