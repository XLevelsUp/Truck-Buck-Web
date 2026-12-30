"use client";

import type { ReactNode } from "react";

import { cn } from "@truckbuck/ui/lib/utils";

import { useTabs } from "@/components/use-tabs";

export interface RateBoardRoute {
  key: string;
  name: string;
  /** Lowest rate on the route, e.g. "from ₹13,440". */
  from: string;
  panel: ReactNode;
}

/**
 * The switch between routes on the rate board. Every panel is rendered on the
 * server and stays in the page; this only shows one at a time. Routes sit in a
 * column on a wide screen and in a sideways row on a phone, so all four arrow
 * keys move between them.
 */
export function RateBoardTabs({
  labelledBy,
  routes,
}: {
  labelledBy: string;
  routes: RateBoardRoute[];
}) {
  const tabs = useTabs(routes.length);

  return (
    <div className="grid grid-cols-1 overflow-hidden rounded-xl border bg-surface lg:grid-cols-[21rem_minmax(0,1fr)]">
      <div
        {...tabs.list}
        aria-labelledby={labelledBy}
        className="flex min-w-0 [scrollbar-width:thin] overflow-x-auto border-b lg:flex-col lg:border-r lg:border-b-0"
      >
        {routes.map((route, index) => {
          const selected = index === tabs.active;
          return (
            <button
              key={route.key}
              {...tabs.tab(index)}
              className={cn(
                "sm:px-5 relative grid max-w-[min(72vw,20rem)] shrink-0 cursor-pointer content-center gap-0.5 px-4 py-4 text-left focus-visible:outline-3 focus-visible:-outline-offset-4 focus-visible:outline-ring lg:max-w-none lg:flex-1 lg:shrink lg:not-last:border-b",
                "after:absolute after:inset-x-0 after:bottom-0 after:h-1 lg:after:inset-y-0 lg:after:right-auto lg:after:left-0 lg:after:h-auto lg:after:w-1",
                selected
                  ? "bg-surface after:bg-accent"
                  : "bg-surface-muted text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="text-lg leading-snug font-bold text-balance">{route.name}</span>
              <span className="whitespace-nowrap tabular-nums">{route.from}</span>
            </button>
          );
        })}
      </div>
      {routes.map((route, index) => (
        <div key={route.key} {...tabs.panel(index)} className="sm:p-5 min-w-0 p-4 md:p-8">
          {route.panel}
        </div>
      ))}
    </div>
  );
}
