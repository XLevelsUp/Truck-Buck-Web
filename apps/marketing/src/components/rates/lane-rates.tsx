"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ChevronRight, TrendingDown, TrendingUp } from "lucide-react";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { Sheet, SheetContent } from "@truckbuck/ui/sheet";
import { formatINR } from "@truckbuck/utils";

import type { WidgetConfig, WidgetLabels } from "@/components/estimate/labels";
import { track } from "@/lib/analytics";
import { fill, trimNumber } from "@/lib/format";

import type { LaneInfo, RateItem, RateLabels } from "./types";

// Opened on demand: kept out of the first load.
const loadPast = () => import("./past-rates");
const loadBooking = () => import("./book-truck");
const PastRates = dynamic(() => loadPast().then((m) => m.PastRates), { ssr: false });
const BookTruck = dynamic(() => loadBooking().then((m) => m.BookTruck), { ssr: false });

const rupees = (paise: number) => formatINR(paise, { wholeRupees: true });

/** Every truck on a lane: usual rate, range, trend, past rates and booking. */
export function LaneRates({
  lane,
  items,
  labels,
  widget,
  config,
  sampleLabel,
  closeLabel,
}: {
  lane: LaneInfo;
  items: RateItem[];
  labels: RateLabels;
  widget: WidgetLabels;
  config: WidgetConfig;
  sampleLabel: string;
  closeLabel: string;
}) {
  const [open, setOpen] = useState<{ kind: "past" | "book"; slug: string } | null>(null);
  const item = open ? items.find((i) => i.slug === open.slug) : undefined;

  const priced = items.filter((i) => i.rate !== null).length;
  const market = items.filter((i) => i.rate?.basis === "market").length;
  useEffect(() => {
    track("rates_viewed", { distance_km: lane.km, trucks: priced, market_rates: market });
  }, [lane.km, priced, market]);

  // ?truck=<slug> opens that truck's past rates, so the sheet can be shared.
  useEffect(() => {
    const slug = new URLSearchParams(window.location.search).get("truck");
    if (!slug || !items.some((i) => i.slug === slug && i.rate?.basis === "market")) return;
    const frame = requestAnimationFrame(() => setOpen({ kind: "past", slug }));
    return () => cancelAnimationFrame(frame);
    // Only the address the page was opened with matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, []);

  function show(next: typeof open) {
    setOpen(next);
    const url = new URL(window.location.href);
    if (next?.kind === "past") url.searchParams.set("truck", next.slug);
    else url.searchParams.delete("truck");
    window.history.replaceState(window.history.state, "", url);
  }
  function book(target: RateItem) {
    track("book_truck_opened", { truck: target.slug, basis: target.rate?.basis ?? "none" });
    show({ kind: "book", slug: target.slug });
  }

  return (
    <>
      <ul className="grid gap-4 lg:grid-cols-2" data-testid="lane-rates">
        {items.map((truck) => {
          const { rate } = truck;
          return (
            <li
              key={truck.slug}
              data-truck={truck.slug}
              className="grid gap-4 rounded-2xl border bg-surface p-4 md:grid-cols-[9rem_1fr]"
            >
              <div className="hidden md:block">{truck.media}</div>
              <div className="grid content-start gap-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-bold">
                      <Link
                        href={`/trucks/${truck.slug}`}
                        className="rounded-sm underline-offset-4 focus-ring hover:underline"
                      >
                        {truck.name}
                      </Link>
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {truck.body},{" "}
                      {fill(labels.tonnes, { value: trimNumber(truck.payloadTonnes) })}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {truck.sample ? <Badge variant="warning">{sampleLabel}</Badge> : null}
                    {rate ? (
                      <Badge variant={rate.basis === "market" ? "brand" : "neutral"}>
                        {rate.basis === "market" ? labels.market : labels.estimate}
                      </Badge>
                    ) : null}
                  </div>
                </div>
                {rate ? (
                  <div>
                    <p className="flex items-center gap-2 text-3xl font-extrabold tabular-nums">
                      <span data-testid="lane-rate">{rupees(rate.ratePaise)}</span>
                      {rate.trend ? (
                        <span
                          className={rate.trend === "up" ? "text-danger" : "text-success"}
                          title={labels[rate.trend]}
                        >
                          {rate.trend === "up" ? (
                            <TrendingUp aria-hidden="true" className="size-5" />
                          ) : (
                            <TrendingDown aria-hidden="true" className="size-5" />
                          )}
                          <span className="sr-only">{labels[rate.trend]}</span>
                        </span>
                      ) : null}
                    </p>
                    <p className="text-sm text-muted-foreground tabular-nums">
                      {fill(labels.range, {
                        low: rupees(rate.lowPaise),
                        high: rupees(rate.highPaise),
                      })}
                      {rate.basis === "market"
                        ? ` · ${fill(labels.trips, { count: rate.tripCount })}`
                        : ""}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {labels.transitLabel}: {fill(labels.transit, rate.transitHours)}
                    </p>
                  </div>
                ) : (
                  <p className="text-xl font-bold">{labels.noRate}</p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {rate?.basis === "market" ? (
                    <button
                      type="button"
                      onPointerEnter={() => void loadPast()}
                      onClick={() => {
                        track("past_rates_opened", { truck: truck.slug });
                        show({ kind: "past", slug: truck.slug });
                      }}
                      className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-md font-semibold text-link underline underline-offset-4 focus-ring"
                    >
                      {labels.pastRates}
                      <span className="sr-only">: {truck.name}</span>
                      <ChevronRight aria-hidden="true" className="size-4" />
                    </button>
                  ) : (
                    <span />
                  )}
                  <Button
                    variant={rate ? "primary" : "secondary"}
                    onPointerEnter={() => void loadBooking()}
                    onClick={() => book(truck)}
                  >
                    {rate ? labels.book : labels.quote}
                    <span className="sr-only">: {truck.name}</span>
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <Sheet open={item !== undefined} onOpenChange={(next) => !next && show(null)}>
        <SheetContent closeLabel={closeLabel}>
          <div className="mx-auto w-full max-w-2xl p-1">
            {item && open?.kind === "past" ? (
              <PastRates
                key={item.slug}
                lane={lane}
                item={item}
                labels={labels}
                sampleLabel={sampleLabel}
                onBook={() => book(item)}
              />
            ) : null}
            {item && open?.kind === "book" ? (
              <BookTruck
                key={item.slug}
                lane={lane}
                item={item}
                labels={labels}
                widget={widget}
                config={config}
                sampleLabel={sampleLabel}
                onDone={() => show(null)}
              />
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
