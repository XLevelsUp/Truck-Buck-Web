"use client";

import { type ReactNode, useState } from "react";
import { Search } from "lucide-react";

import { type City, cityMatches, groupByRegion, type Region } from "@truckbuck/utils";

import { SheetHeader, SheetTitle } from "./sheet";

export interface CityOption extends City {
  /** City and state in the page's language; `name` and `state` stay English for search and regions. */
  label?: string;
  stateLabel?: string;
}

export interface CityPickerLabels {
  searchCity: string;
  noMatches: string;
  regions: Record<Region, string>;
}

const english: CityPickerLabels = {
  searchCity: "Search city",
  noMatches: "No city matches.",
  regions: { north: "North", east: "East", west: "West", south: "South" },
};

const chip =
  "min-h-11 cursor-pointer rounded-full border bg-surface-muted px-4 font-semibold focus-ring hover:border-border-strong aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:text-primary-soft-foreground";

/** Served cities as chips under North, East, West and South, with a search box. Goes in a Sheet. */
export function CityPicker<T extends CityOption>({
  title,
  cities,
  labels = english,
  selected,
  onPick,
  onOther,
  children,
}: {
  title: string;
  cities: readonly T[];
  labels?: CityPickerLabels;
  /** Slug of the chosen city. */
  selected: string | null;
  onPick: (city: T) => void;
  /** Lets people use a city that is not on the list, as typed. */
  onOther?: ((text: string) => void) | undefined;
  /** Shown under the list. */
  children?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const groups = groupByRegion(
    cities.filter(
      (city) =>
        cityMatches(city, typed) ||
        [city.label, city.stateLabel].some((text) =>
          text?.toLowerCase().includes(typed.toLowerCase()),
        ),
    ),
  );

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
          maxLength={80}
          className="min-w-0 flex-1 bg-transparent text-base outline-none"
        />
      </label>
      <div aria-live="polite" className="grid gap-5">
        {groups.length === 0 ? <p>{labels.noMatches}</p> : null}
        {groups.map(({ region, cities: inRegion }) => (
          <div key={region ?? "other"} className="grid gap-2">
            {region ? (
              <h3 className="text-sm font-semibold text-muted-foreground">
                {labels.regions[region]}
              </h3>
            ) : null}
            <ul className="flex flex-wrap gap-2">
              {inRegion.map((city) => (
                <li key={city.slug}>
                  <button
                    type="button"
                    aria-pressed={selected === city.slug}
                    onClick={() => onPick(city)}
                    className={chip}
                  >
                    {city.label ?? city.name}
                    {/* The state helps once a search has narrowed the list. */}
                    {typed ? (
                      <span className="font-normal">, {city.stateLabel ?? city.state}</span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {onOther && typed.length >= 2 ? (
          <button type="button" onClick={() => onOther(typed)} className={`${chip} w-fit`}>
            Use “{typed}”
          </button>
        ) : null}
      </div>
      {children}
    </div>
  );
}
