import Image from "next/image";
import { ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@truckbuck/ui/badge";
import { formatINR } from "@truckbuck/utils";

import roadTruck from "@/assets/trucks/road.webp";
import { Section, SectionHeading } from "@/components/page/section";
import { TruckPicture } from "@/components/trucks/truck-picture";
import { getContent } from "@/content";
import { cityName, truckName } from "@/content/catalog-names";
import type { Locale } from "@/i18n/locales";
import { fill } from "@/lib/format";
import { truckKindFor } from "@/lib/truck-kinds";
import type { PopularLane } from "@/server/lane-rates";

const rupees = (paise: number) => formatINR(paise, { wholeRupees: true });

/** Stands in for a name or figure while no route has a rate yet. */
const blank = <span className="block h-2 w-24 rounded-full bg-border" />;

/**
 * Booking in four stops along the road from the first screen. Each stop's
 * picture shows what the shipper sees at that point, using a real route and
 * its rate from the catalogue; the numbered list carries the content.
 */
export function HowItWorks({
  lane,
  locale = "en",
}: {
  lane?: PopularLane | undefined;
  locale?: Locale;
}) {
  const { how: h, result, laneRates } = getContent(locale).home;
  const example = lane?.rates[0];

  const pictures: ReactNode[] = [
    <div key="route" className="grid content-center gap-5 p-6">
      {[
        { label: h.screens.from, city: lane?.from },
        { label: h.screens.to, city: lane?.to },
      ].map(({ label, city }, index) => (
        <div key={label} className="relative flex items-center gap-4">
          {index === 0 ? (
            <span className="absolute top-1/2 left-[0.4375rem] h-[calc(100%+1.25rem)] w-0.5 bg-border" />
          ) : null}
          <span
            className={`relative size-4 shrink-0 rounded-full border-4 bg-surface ${index === 0 ? "border-foreground" : "border-accent"}`}
          />
          <span className="grid min-w-0 gap-0.5">
            <span className="text-sm text-muted-foreground">{label}</span>
            <span className="text-lg leading-tight font-bold">
              {city ? cityName(city, locale) : blank}
            </span>
          </span>
        </div>
      ))}
    </div>,
    <div key="fare" className="grid content-center gap-2 p-6">
      <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        {h.screens.fare}
        {lane?.sample ? <Badge variant="warning">{laneRates.sample}</Badge> : null}
      </span>
      <span className="text-2xl leading-tight font-bold tabular-nums">
        {example
          ? fill(result.range, {
              min: rupees(example.rate.lowPaise),
              max: rupees(example.rate.highPaise),
            })
          : blank}
      </span>
      {example ? (
        <span className="text-muted-foreground">{truckName(example.truck.name, locale)}</span>
      ) : null}
    </div>,
    <div key="assigned" className="relative grid place-items-center px-4 pb-9">
      <div className="w-52">
        <TruckPicture kind={example ? truckKindFor(example.truck) : "mcv-20ft"} sizes="208px" />
      </div>
      <span className="absolute inset-x-0 bottom-4 flex items-center justify-center gap-1.5 px-3 text-sm font-semibold">
        <ShieldCheck className="size-4 shrink-0" />
        {h.screens.vetted}
      </span>
    </div>,
    <div key="moving" className="relative">
      <div className="absolute inset-x-0 bottom-0 flex h-16 items-center bg-primary">
        <div className="mt-5 h-1 w-full bg-[repeating-linear-gradient(90deg,var(--color-surface)_0_1.5rem,transparent_1.5rem_3rem)]" />
      </div>
      <Image
        src={roadTruck}
        alt=""
        sizes="288px"
        className="absolute bottom-9 left-1/2 w-60 max-w-[88%] -translate-x-1/2"
      />
    </div>,
  ];

  return (
    <Section labelledBy="how-title" tone="muted">
      <SectionHeading id="how-title" title={h.title} lead={h.lead} />
      <ol className="grid grid-cols-1 lg:grid-cols-4">
        {h.steps.map((step, index) => (
          <li
            key={step.title}
            className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-5 lg:grid-cols-1 lg:grid-rows-[13rem_5rem_auto]"
          >
            {/* The road: down the left on a phone, across the page on a desktop. */}
            <div
              aria-hidden="true"
              className="relative row-span-2 lg:row-span-1 lg:row-start-2 lg:flex lg:items-end"
            >
              <span
                className={`absolute inset-y-0 left-1/2 flex w-5 -translate-x-1/2 justify-center bg-primary lg:inset-x-0 lg:top-auto lg:bottom-2 lg:h-6 lg:w-auto lg:translate-x-0 lg:items-center ${index === 0 ? "rounded-t-full lg:rounded-l-full lg:rounded-tr-none" : ""} ${index === h.steps.length - 1 ? "rounded-b-full lg:rounded-r-full lg:rounded-bl-none" : ""}`}
              >
                <span className="h-full w-0.5 bg-[repeating-linear-gradient(180deg,var(--color-surface)_0_0.75rem,transparent_0.75rem_1.5rem)] lg:h-0.5 lg:w-full lg:bg-[repeating-linear-gradient(90deg,var(--color-surface)_0_0.75rem,transparent_0.75rem_1.5rem)]" />
              </span>
              <span className="relative block w-14 overflow-hidden rounded-t-full bg-surface text-center shadow-md lg:ml-6">
                <span className="block h-4 bg-accent" />
                <span className="block pb-1 text-2xl leading-9 font-bold">{index + 1}</span>
              </span>
            </div>
            <div className="grid content-start gap-1 pt-2 lg:row-start-3 lg:pt-5 lg:pr-8">
              <h3 className="text-xl font-bold">{step.title}</h3>
              <p className="text-muted-foreground">{step.body}</p>
            </div>
            <div
              aria-hidden="true"
              className="mt-4 mb-10 grid h-44 max-w-sm overflow-hidden rounded-xl bg-surface lg:row-start-1 lg:mt-0 lg:mr-5 lg:mb-0 lg:h-auto lg:max-w-none"
            >
              {pictures[index]}
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}
