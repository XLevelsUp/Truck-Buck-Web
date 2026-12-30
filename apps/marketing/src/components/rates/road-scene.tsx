import type { ReactNode } from "react";

import { cn } from "@truckbuck/ui/lib/utils";

/** A roadside kilometre stone, as on Indian highways: painted top, name below. */
function Stone({
  label,
  name,
  className,
}: {
  label: string;
  name: string | null;
  className: string;
}) {
  return (
    <div
      className={cn(
        "absolute bottom-2 z-10 max-w-[45%] min-w-24 overflow-hidden rounded-t-[2rem] bg-surface text-center shadow-md md:bottom-4 md:min-w-40 md:rounded-t-[3rem]",
        className,
      )}
    >
      <div className="bg-accent px-3 pt-1.5 pb-0.5 text-xs font-semibold text-accent-foreground md:pt-3 md:pb-1 md:text-base">
        {label}
      </div>
      <div className="min-h-7 truncate px-3 py-1 text-sm font-bold md:min-h-12 md:px-5 md:py-2 md:text-2xl">
        {name ?? (
          <span className="mx-auto mt-2 block h-1 w-8 rounded-full bg-border md:mt-3 md:w-14" />
        )}
      </div>
    </div>
  );
}

/**
 * The road from pickup to drop. The chosen cities are written on the stones at
 * each end; with both chosen the truck drives across while the rates load.
 * Decorative: the search fields above say the same thing.
 */
export function RoadScene({
  truck,
  backdrop,
  labels,
  from,
  to,
  arrived,
}: {
  truck: ReactNode;
  backdrop: ReactNode;
  labels: { from: string; to: string };
  from: string | null;
  to: string | null;
  arrived: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      data-testid="road-scene"
      className="relative mt-auto h-44 w-full overflow-hidden md:h-72 lg:h-80"
    >
      <div className="absolute inset-x-0 bottom-[4.75rem] h-24 md:bottom-32 md:h-44">
        {backdrop}
      </div>
      <div className="absolute inset-x-0 bottom-0 h-5 bg-border md:h-8" />
      <div className="absolute inset-x-0 bottom-5 flex h-14 items-center bg-primary md:bottom-8 md:h-24">
        <div className="h-1 w-full bg-[repeating-linear-gradient(90deg,var(--color-surface)_0_2.5rem,transparent_2.5rem_5rem)] md:h-1.5" />
      </div>
      <div className="mx-auto h-full max-w-(--container-content) page-gutter">
        <div className="@container relative h-full">
          <div
            className={cn(
              "absolute bottom-[3.5rem] left-0 w-56 md:bottom-[5.75rem] md:w-96 lg:w-[31rem]",
              "ease-in-out motion-safe:transition-transform motion-safe:duration-[800ms]",
              arrived && "translate-x-[calc(100cqw-100%)]",
            )}
          >
            {truck}
          </div>
          <Stone label={labels.from} name={from} className="left-0" />
          <Stone label={labels.to} name={to} className="right-0" />
        </div>
      </div>
    </div>
  );
}
