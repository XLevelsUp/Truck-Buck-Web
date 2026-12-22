import type { Metadata } from "next";
import Link from "next/link";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { TruckCard } from "@truckbuck/ui/truck-card";

import { PageFaq, PageHero } from "@/components/page/page-blocks";
import { Section, SectionHeading } from "@/components/page/section";
import { LaneRateCards } from "@/components/rates/lane-rate-cards";
import { TruckCardMedia } from "@/components/trucks/truck-media";
import { truckSpecs } from "@/components/trucks/truck-specs";
import { getContent } from "@/content";
import { fill } from "@/lib/format";
import { getPriceHref, routes } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { getCatalog } from "@/server/catalog";
import type { TruckType } from "@/server/catalog-types";
import { getPopularLanes } from "@/server/lane-rates";

const content = getContent();
const c = content.containerTrucks;

export const metadata: Metadata = pageMetadata({
  title: c.meta.title,
  description: c.meta.description,
  path: routes.containerTrucks.path,
});

const isContainer = (truck: TruckType) =>
  truck.iconKey === "container" ||
  truck.truckClass === "container" ||
  truck.bodyType === "container";

/** /container-trucks: every container truck in the catalogue, when to pick one, and its rates. */
export default async function ContainerTrucksPage() {
  const [{ trucks }, lanes] = await Promise.all([getCatalog(), getPopularLanes(6, isContainer)]);
  const containers = trucks.filter(isContainer).sort((a, b) => a.lengthFt - b.lengthFt);

  return (
    <>
      <PageHero
        eyebrow={c.hero.eyebrow}
        title={c.hero.title}
        lead={c.hero.lead}
        actions={
          <Button asChild variant="cta" size="lg">
            <Link href={getPriceHref}>{content.cta.getPrice}</Link>
          </Button>
        }
      />

      <Section labelledBy="sizes-title">
        <SectionHeading
          id="sizes-title"
          title={c.sizesTitle}
          {...(containers.length > 0
            ? {
                lead: fill(c.sizesLead, {
                  count: containers.length,
                  smallest: containers[0]!.name,
                  largest: containers.at(-1)!.name,
                }),
              }
            : {})}
        />
        {containers.length > 0 ? (
          <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {containers.map((truck) => (
              <li key={truck.slug}>
                <TruckCard
                  className="h-full"
                  name={truck.name}
                  media={
                    <TruckCardMedia
                      iconKey={truck.iconKey}
                      imageUrl={truck.imageUrl}
                      imageAlt={truck.imageAlt}
                    />
                  }
                  summary={truck.goodFor}
                  badge={
                    truck.isSample ? (
                      <Badge variant="warning">{content.common.sample}</Badge>
                    ) : undefined
                  }
                  specs={truckSpecs(truck, true)}
                  action={
                    <Button asChild variant="secondary" block>
                      <Link href={`/trucks/${truck.slug}`}>
                        {c.details}
                        <span className="sr-only">: {truck.name}</span>
                      </Link>
                    </Button>
                  }
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="max-w-prose text-lg text-muted-foreground">{c.none}</p>
        )}
      </Section>

      <Section labelledBy="when-title" tone="muted">
        <SectionHeading id="when-title" title={c.whenTitle} />
        <ul className="grid gap-4 md:grid-cols-3">
          {c.when.map((item) => (
            <li
              key={item.title}
              className="grid content-start gap-1 rounded-xl border bg-surface p-5"
            >
              <h3 className="text-lg font-bold">{item.title}</h3>
              <p className="text-muted-foreground">{item.body}</p>
            </li>
          ))}
        </ul>
        <div className="max-w-prose rounded-xl bg-info-soft p-4 text-info-soft-foreground">
          <h3 className="font-bold">{c.openTitle}</h3>
          <p>{c.openBody}</p>
        </div>
      </Section>

      <LaneRateCards
        lanes={lanes}
        labels={{ ...content.home.laneRates, title: c.ratesTitle }}
        id="container-rates-title"
      />

      <PageFaq faqs={c.faqs} title={content.common.faqTitle} />
    </>
  );
}
