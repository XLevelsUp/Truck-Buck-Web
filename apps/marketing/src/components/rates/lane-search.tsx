"use client";

import { type FormEvent, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpDown, MapPin } from "lucide-react";

import { Button } from "@truckbuck/ui/button";
import { Sheet, SheetContent } from "@truckbuck/ui/sheet";

import type { Content } from "@/content";
import { currentPage, track } from "@/lib/analytics";
import { routes } from "@/lib/routes";

import { type City, CityPicker } from "./city-picker";

type End = "from" | "to";

interface LaneSearchProps {
  cities: City[];
  labels: Content["home"]["search"];
  closeLabel: string;
  from?: string;
  to?: string;
  /** Button under the fields. Left out on lane pages, where every change opens the new lane. */
  submitLabel?: string;
}

/**
 * From and To only. Choosing the second city opens the lane page with every
 * truck's rate, so a price is two choices away.
 */
export function LaneSearch({
  cities,
  labels,
  closeLabel,
  from: initialFrom,
  to: initialTo,
  submitLabel,
}: LaneSearchProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [ends, setEnds] = useState<Record<End, string | null>>({
    from: initialFrom ?? null,
    to: initialTo ?? null,
  });
  const [picking, setPicking] = useState<End | null>(null);
  const city = (slug: string | null) => cities.find((c) => c.slug === slug) ?? null;

  // Links shared before the rate search: /?from=&to=&truck=&date= (also on translated home pages).
  const isHome = submitLabel !== undefined;
  useEffect(() => {
    if (!isHome) return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has("from") || !params.has("to")) return;
    const slugOf = (id: string | null) =>
      cities.find((c) => id === `area:${c.slug}` || id === `sample:${c.slug}`)?.slug;
    const from = slugOf(params.get("from"));
    const to = slugOf(params.get("to"));
    router.replace(
      from && to && from !== to
        ? `/truck-booking/${from}-to-${to}`
        : `${routes.pricing.path}?${params.toString()}#get-price`,
    );
  }, [cities, isHome, router]);

  function open(next: Record<End, string | null>) {
    setEnds(next);
    if (!next.from || !next.to) return;
    startTransition(() => router.push(`/truck-booking/${next.from}-to-${next.to}`));
  }

  function pick(end: End, picked: City) {
    const other: End = end === "from" ? "to" : "from";
    const next = { ...ends, [end]: picked.slug };
    track("estimate_address_entered", {
      field: end === "from" ? "pickup" : "drop",
      method: "search",
    });
    // First choice made: go straight on to the other end.
    setPicking(next[other] ? null : other);
    open(next);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!ends.from) setPicking("from");
    else if (!ends.to) setPicking("to");
    else open(ends);
  }

  const field = (end: End) => {
    const value = city(ends[end]);
    return (
      <button
        type="button"
        onClick={() => {
          track("estimate_started", { page: currentPage() });
          setPicking(end);
        }}
        aria-haspopup="dialog"
        className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-xl border border-border-strong bg-surface py-2 pr-16 pl-4 text-left focus-ring hover:bg-surface-muted"
      >
        <MapPin aria-hidden="true" className="size-5 shrink-0 text-primary" />
        <span className="grid min-w-0">
          <span className="text-sm text-muted-foreground">{labels[end]}</span>{" "}
          <span className="truncate text-lg font-bold">
            {value ? (value.label ?? value.name) : labels.choose}
          </span>
        </span>
      </button>
    );
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-4" aria-busy={pending || undefined}>
      <div className="relative grid gap-2">
        {field("from")}
        {field("to")}
        <button
          type="button"
          aria-label={labels.swap}
          disabled={!ends.from && !ends.to}
          onClick={() => open({ from: ends.to, to: ends.from })}
          className="absolute top-1/2 right-3 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-border-strong bg-surface focus-ring hover:bg-surface-muted disabled:cursor-default disabled:text-muted-foreground"
        >
          <ArrowUpDown aria-hidden="true" className="size-5" />
        </button>
      </div>
      {submitLabel ? (
        <Button type="submit" variant="cta" size="lg" block loading={pending}>
          {submitLabel}
        </Button>
      ) : null}

      <Sheet open={picking !== null} onOpenChange={(next) => !next && setPicking(null)}>
        <SheetContent side="right" closeLabel={closeLabel} aria-describedby={undefined}>
          {picking ? (
            <CityPicker
              key={picking}
              title={picking === "from" ? labels.chooseFrom : labels.chooseTo}
              cities={cities.filter((c) => c.slug !== ends[picking === "from" ? "to" : "from"])}
              labels={labels}
              selected={ends[picking]}
              onPick={(picked) => pick(picking, picked)}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </form>
  );
}
