import Link from "next/link";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";

import { Section, SectionHeading } from "@/components/page/section";
import { sidePercent, TruckSide } from "@/components/trucks/truck-side";
import { getContent } from "@/content";
import { goodForText, truckName } from "@/content/catalog-names";
import type { Locale } from "@/i18n/locales";
import { fill, trimNumber } from "@/lib/format";
import { getPriceHrefFor } from "@/lib/routes";
import { isTruckModel, type TruckModel } from "@/lib/truck-kinds";
import type { TruckType } from "@/server/catalog-types";

import { TruckSizerTabs } from "./truck-sizer-tabs";

const RULER_FEET = [0, 10, 20, 30, 40];
const LONGEST: TruckModel = "trailer-40ft";
const SIZES = "(min-width: 1200px) 72rem, 100vw";

/** The truck over a ruler, with the longest truck's outline behind it. */
function Stage({ model, feet, label }: { model: TruckModel; feet: number; label: string }) {
  const start = sidePercent(0);
  return (
    <div
      aria-hidden="true"
      className="-mx-4 overflow-hidden bg-surface-muted pt-6 md:mx-0 md:rounded-xl md:pt-10"
    >
      <div className="relative">
        {model === LONGEST ? null : (
          <TruckSide
            model={LONGEST}
            sizes={SIZES}
            className="absolute inset-0 opacity-[0.07] brightness-0"
          />
        )}
        <TruckSide
          model={model}
          sizes={SIZES}
          className="relative motion-safe:animate-[tb-truck-in_450ms_ease-out]"
        />
      </div>
      <div className="relative h-16 text-sm text-muted-foreground tabular-nums">
        <span
          className="absolute top-1 h-1.5 rounded-full bg-accent"
          style={{ left: `${start}%`, width: `${sidePercent(feet) - start}%` }}
        />
        {RULER_FEET.map((mark) => (
          <span
            key={mark}
            className="absolute top-4 grid justify-items-center before:h-2 before:w-px before:bg-current"
            style={{ left: `${sidePercent(mark)}%`, translate: "-50%" }}
          >
            {mark === RULER_FEET.at(-1) ? fill(label, { value: mark }) : mark}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Pick a truck by size: every truck in the catalogue at the same scale over one
 * ruler, so a 20 ft and a 40 ft truck look as different as they are. A truck
 * without a side view yet is left out here; /trucks lists them all.
 */
export function TruckSizer({ trucks, locale = "en" }: { trucks: TruckType[]; locale?: Locale }) {
  const content = getContent(locale);
  const t = content.home.trucks;
  const drawn = trucks
    .flatMap((truck) => (isTruckModel(truck.slug) ? [{ ...truck, slug: truck.slug }] : []))
    .sort((a, b) => a.lengthFt - b.lengthFt || a.payloadTonnes - b.payloadTonnes);
  if (drawn.length === 0) return null;

  return (
    <Section labelledBy="trucks-title">
      <SectionHeading id="trucks-title" title={t.title} lead={t.lead} />
      <TruckSizerTabs
        label={t.listLabel}
        trucks={drawn.map((truck) => {
          const name = truckName(truck.name, locale);
          const goodFor = goodForText(truck.goodFor, locale);
          return {
            slug: truck.slug,
            name,
            panel: (
              <div className="grid gap-6">
                <Stage model={truck.slug} feet={truck.lengthFt} label={t.feet} />
                <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
                  <div className="grid gap-1">
                    <h3 className="flex flex-wrap items-center gap-3 text-2xl font-bold">
                      {name}
                      {truck.isSample ? <Badge variant="warning">{t.sample}</Badge> : null}
                    </h3>
                    {goodFor ? <p className="text-muted-foreground">{goodFor}</p> : null}
                  </div>
                  <dl className="flex gap-10">
                    <div>
                      <dt className="text-sm text-muted-foreground">{t.payload}</dt>
                      <dd className="text-2xl font-bold">
                        {fill(t.tonnes, { value: trimNumber(truck.payloadTonnes) })}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-sm text-muted-foreground">{t.length}</dt>
                      <dd className="text-2xl font-bold">
                        {fill(t.feet, { value: trimNumber(truck.lengthFt) })}
                      </dd>
                    </div>
                  </dl>
                  <div className="flex flex-wrap gap-3">
                    <Button asChild>
                      <Link href={getPriceHrefFor(locale)}>{content.cta.getPrice}</Link>
                    </Button>
                    <Button asChild variant="secondary">
                      <Link href={`/trucks/${truck.slug}`}>
                        {t.cta}
                        <span className="sr-only">: {name}</span>
                      </Link>
                    </Button>
                  </div>
                </div>
              </div>
            ),
          };
        })}
      />
    </Section>
  );
}
