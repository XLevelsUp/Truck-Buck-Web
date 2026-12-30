"use client";

import { type FormEvent, type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpDown, MapPin } from "lucide-react";

import { Button } from "@truckbuck/ui/button";
import { type CityOption, CityPicker } from "@truckbuck/ui/city-picker";
import { cn } from "@truckbuck/ui/lib/utils";
import { Sheet, SheetContent } from "@truckbuck/ui/sheet";

import type { Content } from "@/content";
import { currentPage, track } from "@/lib/analytics";
import { routes } from "@/lib/routes";

import { RoadScene } from "./road-scene";

type End = "from" | "to";

interface LaneSearchProps {
  cities: CityOption[];
  labels: Content["home"]["search"];
  closeLabel: string;
  from?: string;
  to?: string;
  /** Button under the fields. Left out on lane pages, where every change opens the new lane. */
  submitLabel?: string;
  /** One line across the page from md up, instead of a stack. */
  wide?: boolean;
  /** Drawn under the search; the chosen cities become the two ends of its road. */
  road?: { truck: ReactNode; backdrop: ReactNode };
  className?: string;
}

/** How long the truck takes to reach the drop. The next page loads meanwhile. */
const DRIVE_MS = 800;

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
  wide = false,
  road,
  className,
}: LaneSearchProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [ends, setEnds] = useState<Record<End, string | null>>({
    from: initialFrom ?? null,
    to: initialTo ?? null,
  });
  const [picking, setPicking] = useState<End | null>(null);
  const [driving, setDriving] = useState(false);
  const drive = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Leaving the page puts the truck back: coming back must not find it still "loading".
  useEffect(
    () => () => {
      clearTimeout(drive.current);
      setDriving(false);
    },
    [],
  );
  const city = (slug: string | null) => cities.find((c) => c.slug === slug) ?? null;

  // Links shared before the rate search: /?from=&to=&truck=&date= (also on translated home pages).
  const isHome = road !== undefined;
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
    const href = `/truck-booking/${next.from}-to-${next.to}` as const;
    const go = () => startTransition(() => router.push(href));
    if (!road || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return go();
    router.prefetch(href);
    setDriving(true);
    clearTimeout(drive.current);
    drive.current = setTimeout(go, DRIVE_MS);
  }

  function pick(end: End, picked: CityOption) {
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
        className={cn(
          "flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-xl border border-border-strong bg-surface py-2 pr-16 pl-4 text-left focus-ring hover:bg-surface-muted",
          wide && "md:min-h-20 md:pr-10",
          wide && end === "to" && "md:pl-10",
        )}
      >
        <MapPin aria-hidden="true" className="size-5 shrink-0 text-primary" />
        <span className="grid min-w-0">
          <span className="text-sm text-muted-foreground">{labels[end]}</span>{" "}
          <span className="line-clamp-2 text-lg leading-snug font-bold">
            {value ? (value.label ?? value.name) : labels.choose}
          </span>
        </span>
      </button>
    );
  };

  const form = (
    <form
      onSubmit={onSubmit}
      className={cn("grid gap-4", wide && "md:grid-cols-[1fr_auto] md:gap-3", className)}
      aria-busy={pending || driving || undefined}
    >
      <div className={cn("relative grid gap-2", wide && "md:grid-cols-2 md:gap-3")}>
        {field("from")}
        {field("to")}
        <button
          type="button"
          aria-label={labels.swap}
          disabled={!ends.from && !ends.to}
          onClick={() => open({ from: ends.to, to: ends.from })}
          className={cn(
            "absolute top-1/2 right-3 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-border-strong bg-surface focus-ring hover:bg-surface-muted disabled:cursor-default disabled:text-muted-foreground",
            wide && "md:right-1/2 md:translate-x-1/2 md:rotate-90",
          )}
        >
          <ArrowUpDown aria-hidden="true" className="size-5" />
        </button>
      </div>
      {submitLabel ? (
        <Button
          type="submit"
          variant="cta"
          size="lg"
          block
          loading={pending || driving}
          className={cn(wide && "md:h-full md:w-auto md:rounded-xl md:px-10 md:text-xl")}
        >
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
            >
              <Link
                href={`${routes.pricing.path}#get-price`}
                className="inline-flex min-h-11 items-center rounded-md font-semibold text-link underline underline-offset-4 focus-ring"
              >
                {labels.otherPlace}
              </Link>
            </CityPicker>
          ) : null}
        </SheetContent>
      </Sheet>
    </form>
  );
  if (!road) return form;
  const nameOf = (end: End) => {
    const value = city(ends[end]);
    return value ? (value.label ?? value.name) : null;
  };
  return (
    <>
      {form}
      <RoadScene
        {...road}
        labels={labels}
        from={nameOf("from")}
        to={nameOf("to")}
        arrived={driving}
      />
    </>
  );
}
