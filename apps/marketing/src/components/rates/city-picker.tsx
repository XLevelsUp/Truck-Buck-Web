"use client";

import { useState } from "react";
import Link from "next/link";
import { MapPin, Search } from "lucide-react";

import { cn } from "@truckbuck/ui/lib/utils";
import { SheetHeader, SheetTitle } from "@truckbuck/ui/sheet";

import type { Content } from "@/content";
import { type Region, regionOf, regionOrder } from "@/lib/regions";
import { routes } from "@/lib/routes";

export interface City {
  slug: string;
  name: string;
  state: string;
  /** City and state in the page's language; `name` and `state` stay English for search and regions. */
  label?: string;
  stateLabel?: string;
}

const chip =
  "min-h-11 cursor-pointer rounded-full border px-4 font-semibold focus-ring aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:text-primary-soft-foreground";

/** Served cities with search, grouped by region once there is more than one. */
export function CityPicker({
  title,
  cities,
  labels,
  selected,
  onPick,
}: {
  title: string;
  cities: City[];
  labels: Content["home"]["search"];
  selected: string | null;
  onPick: (city: City) => void;
}) {
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState<Region | null>(null);

  const present = regionOrder.filter((r) => cities.some((c) => regionOf(c.state) === r));
  const needle = query.trim().toLowerCase();
  const matches = cities.filter(
    (city) =>
      (region === null || regionOf(city.state) === region) &&
      [city.name, city.state, city.label, city.stateLabel].some((text) =>
        text?.toLowerCase().includes(needle),
      ),
  );
  const groups = [
    ...present.map((r) => ({
      key: r,
      heading: present.length > 1 ? labels.regions[r] : null,
      cities: matches.filter((c) => regionOf(c.state) === r),
    })),
    { key: "other", heading: null, cities: matches.filter((c) => regionOf(c.state) === null) },
  ].filter((group) => group.cities.length > 0);

  return (
    <div className="grid gap-4 p-1">
      <SheetHeader>
        <SheetTitle>{title}</SheetTitle>
      </SheetHeader>
      <label className="flex min-h-12 items-center gap-2 rounded-lg border border-border-strong px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
        <Search aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
        <span className="sr-only">{labels.searchCity}</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={labels.searchCity}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-base outline-none"
        />
      </label>
      {present.length > 1 ? (
        <div role="group" aria-label={labels.regionLabel} className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={region === null}
            onClick={() => setRegion(null)}
            className={chip}
          >
            {labels.allRegions}
          </button>
          {present.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={region === r}
              onClick={() => setRegion(r)}
              className={chip}
            >
              {labels.regions[r]}
            </button>
          ))}
        </div>
      ) : null}
      <div aria-live="polite" className="grid gap-4">
        {groups.length === 0 ? <p className="py-4">{labels.noMatches}</p> : null}
        {groups.map((group) => (
          <div key={group.key} className="grid gap-1">
            {group.heading ? (
              <h3 className="text-sm font-semibold text-muted-foreground">{group.heading}</h3>
            ) : null}
            <ul>
              {group.cities.map((city) => (
                <li key={city.slug}>
                  <button
                    type="button"
                    onClick={() => onPick(city)}
                    aria-current={selected === city.slug || undefined}
                    className={cn(
                      "flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-lg px-2 text-left focus-ring hover:bg-surface-muted",
                      selected === city.slug && "bg-primary-soft text-primary-soft-foreground",
                    )}
                  >
                    <MapPin aria-hidden="true" className="size-5 shrink-0" />
                    <span className="grid">
                      <span className="font-semibold">{city.label ?? city.name}</span>{" "}
                      <span className="text-sm">{city.stateLabel ?? city.state}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <Link
        href={`${routes.pricing.path}#get-price`}
        className="inline-flex min-h-11 items-center rounded-md font-semibold text-link underline underline-offset-4 focus-ring"
      >
        {labels.otherPlace}
      </Link>
    </div>
  );
}
