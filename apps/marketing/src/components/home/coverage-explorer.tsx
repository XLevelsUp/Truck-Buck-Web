"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, MapPin } from "lucide-react";

import { type CityOption, CityPicker, type CityPickerLabels } from "@truckbuck/ui/city-picker";
import { cn } from "@truckbuck/ui/lib/utils";
import { Sheet, SheetContent } from "@truckbuck/ui/sheet";
import { groupByRegion } from "@truckbuck/utils";

import { fill } from "@/lib/format";

export interface MapCity extends CityOption {
  label: string;
  stateLabel: string;
  x: number;
  y: number;
  /** Where the name fits on the map; null when it would cover another city. */
  text: { x: number; y: number; anchor: "start" | "end" } | null;
}

/** Cities plotted on a dot grid with their routes. Choose one, on the map or in the list. */
export function CoverageExplorer({
  cities,
  routes,
  start,
  frame,
  labelSize,
  labels,
  pickerLabels,
  closeLabel,
}: {
  cities: MapCity[];
  routes: { from: string; to: string }[];
  /** Slug chosen when the page opens. */
  start: string;
  frame: { minX: number; minY: number; width: number; height: number };
  labelSize: number;
  labels: {
    choose: string;
    mapLabel: string;
    listTitle: string;
    routesTitle: string;
    route: string;
    noRoutes: string;
    cityPage: string;
  };
  pickerLabels: CityPickerLabels;
  closeLabel: string;
}) {
  const [chosen, setChosen] = useState(start);
  const [picking, setPicking] = useState(false);
  const result = useRef<HTMLDivElement>(null);
  const bySlug = new Map(cities.map((city) => [city.slug, city]));
  const city = bySlug.get(chosen) ?? cities[0]!;
  const own = routes.filter((route) => route.from === city.slug || route.to === city.slug);
  const lit = new Set([city.slug, ...own.flatMap((route) => [route.from, route.to])]);

  // A lit city always shows its name; names of unlit cities it would cover step aside.
  const width = (item: MapCity) => item.label.length * labelSize * 0.6;
  const forced = cities.filter((item) => lit.has(item.slug) && !item.text);
  const covered = (item: MapCity) =>
    item.text !== null &&
    forced.some((other) => {
      const left = item.text!.anchor === "start" ? item.text!.x : item.text!.x - width(item);
      return (
        Math.abs(other.y - item.y) < labelSize &&
        left < other.x + 12 + width(other) &&
        left + width(item) > other.x
      );
    });

  function choose(slug: string) {
    setChosen(slug);
    // On a phone the list is below the result, so bring the answer back into view.
    result.current?.scrollIntoView({ block: "nearest" });
  }

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] lg:gap-12">
      <div
        ref={result}
        className="grid scroll-my-24 grid-cols-1 content-start gap-4 self-start rounded-2xl bg-surface p-5"
      >
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setPicking(true)}
          className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-xl border border-border-strong px-4 py-2 text-left focus-ring hover:bg-surface-muted"
        >
          <MapPin aria-hidden="true" className="size-5 shrink-0 text-primary" />
          <span className="grid min-w-0 grow">
            <span className="text-sm text-muted-foreground">{labels.choose}</span>{" "}
            <span className="text-xl leading-tight font-bold">{city.label}</span>
          </span>
          <ChevronDown aria-hidden="true" className="size-5 shrink-0" />
        </button>
        <div aria-live="polite" className="grid gap-2">
          {own.length > 0 ? (
            <>
              <h3 className="text-sm font-medium text-muted-foreground">
                {fill(labels.routesTitle, { city: city.label })}
              </h3>
              <ul className="sm:grid-cols-2 grid gap-x-6">
                {own.slice(0, 6).map((route) => (
                  <li key={`${route.from}-${route.to}`}>
                    <Link
                      href={`/truck-booking/${route.from}-to-${route.to}`}
                      prefetch={false}
                      className="inline-flex min-h-10 items-center rounded-sm font-semibold text-link underline underline-offset-4 focus-ring"
                    >
                      {fill(labels.route, {
                        from: bySlug.get(route.from)!.label,
                        to: bySlug.get(route.to)!.label,
                      })}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>{fill(labels.noRoutes, { city: city.label })}</p>
          )}
          <Link
            href={`/truck-booking/${city.slug}`}
            prefetch={false}
            className="inline-flex min-h-10 items-center justify-self-start rounded-sm font-semibold text-link underline underline-offset-4 focus-ring"
          >
            {fill(labels.cityPage, { city: city.label })}
          </Link>
        </div>
      </div>
      {/* Before the map on a phone, under both on a desktop. */}
      <div className="grid gap-4 lg:col-span-2 lg:row-start-2">
        <h3 className="text-lg font-bold">{labels.listTitle}</h3>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4 lg:gap-8">
          {groupByRegion(cities).map(({ region, cities: group }) => (
            <div key={region ?? "other"} className="grid content-start gap-1">
              <h4 className="text-sm font-medium text-muted-foreground">
                {region ? pickerLabels.regions[region] : null}
              </h4>
              <ul className="-mx-2 flex flex-wrap gap-x-1">
                {group.map((item) => (
                  <li key={item.slug}>
                    <button
                      type="button"
                      aria-pressed={item.slug === city.slug}
                      onClick={() => choose(item.slug)}
                      className="min-h-10 cursor-pointer rounded-md px-2 text-left font-semibold focus-ring hover:bg-border aria-pressed:bg-surface-brand aria-pressed:text-surface-brand-foreground"
                    >
                      {item.label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      <svg
        role="img"
        aria-label={labels.mapLabel}
        data-testid="coverage-map"
        viewBox={`${frame.minX} ${frame.minY} ${frame.width} ${frame.height}`}
        className="h-auto w-full self-start overflow-visible lg:col-start-2 lg:row-start-1"
      >
        <defs>
          <pattern id="coverage-grid" width="16" height="16" patternUnits="userSpaceOnUse">
            <circle cx="8" cy="8" r="1.4" className="fill-border" />
          </pattern>
        </defs>
        <rect
          x={frame.minX}
          y={frame.minY}
          width={frame.width}
          height={frame.height}
          fill="url(#coverage-grid)"
        />
        {/* Lit routes last, so they lie on top. */}
        {[...routes]
          .sort((a, b) => +own.includes(a) - +own.includes(b))
          .map((route) => {
            const a = bySlug.get(route.from)!;
            const b = bySlug.get(route.to)!;
            const on = own.includes(route);
            return (
              <line
                key={`${route.from}-${route.to}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                strokeLinecap="round"
                className={on ? "stroke-accent stroke-[5]" : "stroke-border-strong stroke-2"}
              />
            );
          })}
        {cities.map((item) => {
          return (
            // The list beside the map offers the same choice to the keyboard.
            <g key={item.slug} onClick={() => choose(item.slug)} className="cursor-pointer">
              <circle cx={item.x} cy={item.y} r="15" className="fill-transparent" />
              <circle
                cx={item.x}
                cy={item.y}
                r={item.slug === city.slug ? 10 : 6}
                className={cn(
                  "stroke-surface-muted stroke-2",
                  item.slug === city.slug ? "fill-accent" : "fill-primary",
                )}
              />
            </g>
          );
        })}
        {[...cities]
          .sort((a, b) => +lit.has(a.slug) - +lit.has(b.slug))
          .map((item) => {
            const on = lit.has(item.slug);
            const text =
              item.text ??
              (on
                ? { x: item.x + 12, y: item.y + labelSize * 0.35, anchor: "start" as const }
                : null);
            if (!text || (!on && covered(item))) return null;
            return (
              <text
                key={item.slug}
                x={text.x}
                y={text.y}
                fontSize={labelSize}
                textAnchor={text.anchor}
                paintOrder="stroke"
                className={cn(
                  "pointer-events-none stroke-surface-muted stroke-[5]",
                  on
                    ? "fill-foreground font-bold max-md:text-[1.4rem]"
                    : "fill-muted-foreground font-medium max-md:hidden",
                )}
              >
                {item.label}
              </text>
            );
          })}
      </svg>

      <Sheet open={picking} onOpenChange={setPicking}>
        <SheetContent side="right" closeLabel={closeLabel} aria-describedby={undefined}>
          <CityPicker
            title={labels.choose}
            cities={cities}
            labels={pickerLabels}
            selected={city.slug}
            onPick={(picked) => {
              setChosen(picked.slug);
              setPicking(false);
            }}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}
