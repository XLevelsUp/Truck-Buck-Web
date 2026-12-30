import Link from "next/link";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { formatINR } from "@truckbuck/utils";

import { Section, SectionHeading } from "@/components/page/section";
import { TruckPicture } from "@/components/trucks/truck-picture";
import { getContent } from "@/content";
import { cityName, truckName } from "@/content/catalog-names";
import type { Locale } from "@/i18n/locales";
import { fill } from "@/lib/format";
import { truckKindFor } from "@/lib/truck-kinds";
import type { PopularLane } from "@/server/lane-rates";

import { RateBoardTabs } from "./rate-board-tabs";

export interface RateBoardLabels {
  title: string;
  lead: string;
  route: string;
  caption: string;
  truck: string;
  /** Lowest rate on a route: "from {rate}". */
  from: string;
  rate?: string;
  freight?: string;
  market?: string;
  estimate?: string;
  sample: string;
  more?: string;
}

/** Trucks a shipper sees per route before opening the route's page. */
const SHOWN = 5;

const rupees = (paise: number) => formatINR(paise, { wholeRupees: true });

/** One truck of each class first, then the smallest of the rest, in size order. */
function pickTrucks(rates: PopularLane["rates"], limit: number): PopularLane["rates"] {
  if (rates.length <= limit) return rates;
  const firstOfClass = rates.filter(
    (r, i) => rates.findIndex((other) => other.truck.iconKey === r.truck.iconKey) === i,
  );
  const rest = rates.filter((r) => !firstOfClass.includes(r));
  const picked = [...firstOfClass, ...rest].slice(0, limit);
  return rates.filter((r) => picked.includes(r));
}

/**
 * Rates on popular routes: choose a route, see what its trucks cost. "shipper"
 * shows the rate with GST, as everywhere else on the site, for a few trucks
 * and links to the rest; "owner" (Find Load) shows every truck's freight
 * before GST, which is what a truck owner's payout is worked out from.
 */
export function RateBoard({
  lanes,
  labels,
  id,
  audience = "shipper",
  tone,
  note,
  locale = "en",
}: {
  lanes: PopularLane[];
  labels: RateBoardLabels;
  /** Section heading id (unique on the page). */
  id: string;
  audience?: "shipper" | "owner";
  tone?: "muted";
  /** Line under the heading, e.g. the owner fee. */
  note?: string | null;
  locale?: Locale;
}) {
  if (lanes.length === 0) return null;
  const t = getContent(locale).home.trucks;
  const owner = audience === "owner";
  const paise = ({ rate }: PopularLane["rates"][number]) =>
    owner ? rate.preTaxPaise : rate.ratePaise;

  return (
    <Section labelledBy={id} {...(tone ? { tone } : {})}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeading id={id} title={labels.title} lead={labels.lead} />
        {lanes.some((lane) => lane.sample) ? (
          <Badge variant="warning">{labels.sample}</Badge>
        ) : null}
      </div>
      {note ? <p className="text-muted-foreground">{note}</p> : null}
      <RateBoardTabs
        labelledBy={id}
        routes={lanes.map((lane) => {
          const names = { from: cityName(lane.from, locale), to: cityName(lane.to, locale) };
          const name = fill(labels.route, names);
          const href = `/truck-booking/${lane.slug}`;
          return {
            key: lane.slug,
            name,
            from: fill(labels.from, { rate: rupees(Math.min(...lane.rates.map(paise))) }),
            panel: (
              <div className="grid grid-cols-1 gap-5">
                <h3 className="text-2xl font-bold">
                  <Link href={href} className="rounded-sm focus-ring hover:underline">
                    {name}
                  </Link>
                </h3>
                <table className="w-full text-left">
                  <caption className="sr-only">{fill(labels.caption, names)}</caption>
                  <thead className="text-sm text-muted-foreground">
                    <tr>
                      <th scope="col" className="pb-2 font-medium">
                        {labels.truck}
                      </th>
                      <th scope="col" className="pb-2 text-right font-medium">
                        {owner ? labels.freight : labels.rate}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y border-y">
                    {pickTrucks(lane.rates, owner ? Infinity : SHOWN).map((row) => (
                      <tr key={row.truck.slug}>
                        <th scope="row" className="py-1.5 pr-3 font-normal">
                          <span className="sm:gap-3 flex items-center gap-2 md:gap-5">
                            <span className="sm:w-18 w-14 shrink-0 max-[22rem]:hidden md:w-24">
                              <TruckPicture kind={truckKindFor(row.truck)} sizes="96px" />
                            </span>
                            <span className="grid">
                              <span className="font-bold md:text-lg">
                                {truckName(row.truck.name, locale)}
                              </span>
                              <span className="text-sm text-muted-foreground">
                                {fill(t.tonnes, { value: row.truck.payloadTonnes })}
                              </span>
                            </span>
                          </span>
                        </th>
                        <td className="py-1.5 text-right">
                          <span className="block text-xl font-bold whitespace-nowrap tabular-nums md:text-2xl">
                            {rupees(paise(row))}
                          </span>
                          {!owner && labels.market && labels.estimate ? (
                            <span className="block text-sm text-muted-foreground">
                              {row.rate.basis === "market" ? labels.market : labels.estimate}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {labels.more ? (
                  <Button asChild variant="secondary" className="justify-self-start">
                    <Link href={href}>
                      {labels.more}
                      <span className="sr-only">: {name}</span>
                    </Link>
                  </Button>
                ) : null}
              </div>
            ),
          };
        })}
      />
    </Section>
  );
}
