import Link from "next/link";

import { Badge } from "@truckbuck/ui/badge";
import { formatINR } from "@truckbuck/utils";

import { Section, SectionHeading } from "@/components/page/section";
import { cityName, truckName } from "@/content/catalog-names";
import type { Locale } from "@/i18n/locales";
import { fill } from "@/lib/format";
import type { PopularLane } from "@/server/lane-rates";

export interface LaneRateCardLabels {
  title: string;
  lead: string;
  route: string;
  caption: string;
  truck: string;
  rate?: string;
  freight?: string;
  market?: string;
  estimate?: string;
  sample: string;
  more?: string;
}

const rupees = (paise: number) => formatINR(paise, { wholeRupees: true });

/**
 * Rate cards for popular routes, FR8's home-page block: one card per route,
 * every priced truck with its usual rate. "shipper" shows the rate with GST,
 * as everywhere else on the site; "owner" (Find Load) shows the freight
 * before GST, which is what a truck owner's payout is worked out from.
 */
export function LaneRateCards({
  lanes,
  labels,
  id,
  audience = "shipper",
  tone,
  note,
  locale = "en",
}: {
  lanes: PopularLane[];
  labels: LaneRateCardLabels;
  /** Section heading id (unique on the page). */
  id: string;
  audience?: "shipper" | "owner";
  tone?: "muted";
  /** Line under the heading, e.g. the owner fee. */
  note?: string | null;
  locale?: Locale;
}) {
  if (lanes.length === 0) return null;
  const anySample = lanes.some((lane) => lane.sample);
  return (
    <Section labelledBy={id} {...(tone ? { tone } : {})}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeading id={id} title={labels.title} lead={labels.lead} />
        {anySample ? <Badge variant="warning">{labels.sample}</Badge> : null}
      </div>
      {note ? <p className="text-muted-foreground">{note}</p> : null}
      <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {lanes.map((lane) => {
          const names = { from: cityName(lane.from, locale), to: cityName(lane.to, locale) };
          const href = `/truck-booking/${lane.slug}`;
          return (
            <li
              key={lane.slug}
              className="grid content-start gap-3 rounded-xl border bg-surface p-4"
            >
              <h3 className="text-lg font-bold">
                <Link href={href} className="rounded-sm focus-ring hover:underline">
                  {fill(labels.route, names)}
                </Link>
              </h3>
              <table className="w-full text-left text-sm">
                <caption className="sr-only">{fill(labels.caption, names)}</caption>
                <thead className="text-muted-foreground">
                  <tr>
                    <th scope="col" className="pb-1 font-medium">
                      {labels.truck}
                    </th>
                    <th scope="col" className="pb-1 text-right font-medium">
                      {audience === "owner" ? labels.freight : labels.rate}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {lane.rates.map(({ truck, rate }) => (
                    <tr key={truck.slug}>
                      <th scope="row" className="py-2 pr-2 font-medium">
                        {truckName(truck.name, locale)}
                        {audience === "shipper" && labels.market && labels.estimate ? (
                          <span className="block text-xs font-normal text-muted-foreground">
                            {rate.basis === "market" ? labels.market : labels.estimate}
                          </span>
                        ) : null}
                      </th>
                      <td className="py-2 text-right font-bold whitespace-nowrap tabular-nums">
                        {rupees(audience === "owner" ? rate.preTaxPaise : rate.ratePaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {labels.more ? (
                <Link
                  href={href}
                  className="mt-auto rounded-sm text-link underline underline-offset-4 focus-ring"
                >
                  {labels.more}
                  <span className="sr-only">: {fill(labels.route, names)}</span>
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
