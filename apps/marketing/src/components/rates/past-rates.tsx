"use client";

import { useCallback, useEffect, useState } from "react";

import type { PastTripsResponse } from "@truckbuck/types";
import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { SheetDescription, SheetHeader, SheetTitle } from "@truckbuck/ui/sheet";
import { formatDateIST, formatINR } from "@truckbuck/utils";

import { fill, trimNumber } from "@/lib/format";

import { RateChart } from "./rate-chart";
import type { LaneInfo, RateItem, RateLabels } from "./types";

const rupees = (paise: number) => formatINR(paise, { wholeRupees: true });

async function fetchPage(
  lane: LaneInfo,
  truck: string,
  offset: number,
  signal?: AbortSignal,
): Promise<PastTripsResponse> {
  const query = new URLSearchParams({
    from: lane.from.slug,
    to: lane.to.slug,
    truck,
    offset: String(offset),
  });
  const response = await fetch(`/api/past-trips?${query.toString()}`, { signal: signal ?? null });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as PastTripsResponse;
}

/** Six months of trips behind a market rate: monthly chart, then the trips. */
export function PastRates({
  lane,
  item,
  labels,
  sampleLabel,
  onBook,
}: {
  lane: LaneInfo;
  item: RateItem;
  labels: RateLabels;
  sampleLabel: string;
  onBook: () => void;
}) {
  const p = labels.past;
  const [data, setData] = useState<PastTripsResponse | null>(null);
  const [status, setStatus] = useState<"loading" | "idle" | "error">("loading");

  const receive = useCallback((offset: number, page: PastTripsResponse) => {
    setData((before) =>
      before && offset > 0 ? { ...page, trips: [...before.trips, ...page.trips] } : page,
    );
    setStatus("idle");
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    fetchPage(lane, item.slug, 0, abort.signal)
      .then((page) => receive(0, page))
      .catch(() => {
        if (!abort.signal.aborted) setStatus("error");
      });
    return () => abort.abort();
  }, [lane, item.slug, receive]);

  const names = { from: lane.from.name, to: lane.to.name };
  const shown = data?.trips.length ?? 0;
  const left = data ? data.total - shown : 0;
  const load = () => {
    setStatus("loading");
    fetchPage(lane, item.slug, shown)
      .then((page) => receive(shown, page))
      .catch(() => setStatus("error"));
  };

  return (
    <div className="grid gap-5">
      <SheetHeader>
        <SheetTitle>{fill(p.title, { truck: item.name })}</SheetTitle>
        <SheetDescription>{fill(p.lead, names)}</SheetDescription>
      </SheetHeader>
      {item.rate ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-muted p-4">
          <p className="flex flex-wrap items-center gap-2 text-2xl font-extrabold tabular-nums">
            <span data-testid="past-rate">{rupees(item.rate.ratePaise)}</span>
            {item.sample ? <Badge variant="warning">{sampleLabel}</Badge> : null}
          </p>
          <Button onClick={onBook}>{labels.book}</Button>
        </div>
      ) : null}

      {data?.hidden ? <p>{p.hidden}</p> : null}
      {data && data.months.length >= 2 ? <RateChart months={data.months} labels={p} /> : null}
      {data && shown > 0 ? (
        <section className="grid gap-2">
          <h3 className="text-lg font-bold">{p.tripsTitle}</h3>
          <ul className="divide-y" data-testid="past-trips">
            {data.trips.map((trip, index) => (
              <li key={index} className="flex items-start justify-between gap-4 py-3">
                <span className="grid">
                  <span className="font-semibold">
                    {fill(p.route, {
                      from: trip.fromArea ?? names.from,
                      to: trip.toArea ?? names.to,
                    })}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {[
                      formatDateIST(trip.date),
                      trip.tonnes !== null
                        ? fill(labels.tonnes, { value: trimNumber(trip.tonnes) })
                        : null,
                      trip.distanceKm !== null ? fill(p.km, { km: trip.distanceKm }) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span className="font-bold tabular-nums">{rupees(trip.farePaise)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div aria-live="polite">
        {status === "loading" ? <p className="text-muted-foreground">{p.loading}</p> : null}
        {status === "error" ? <p className="font-medium text-danger">{p.error}</p> : null}
      </div>
      {status === "error" ? (
        <Button variant="secondary" onClick={load}>
          {p.retry}
        </Button>
      ) : left > 0 && status === "idle" ? (
        <Button variant="secondary" onClick={load}>
          {fill(p.more, { count: left })}
        </Button>
      ) : null}
    </div>
  );
}
