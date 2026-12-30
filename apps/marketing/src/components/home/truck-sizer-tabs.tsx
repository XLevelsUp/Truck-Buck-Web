"use client";

import type { ReactNode } from "react";

import { cn } from "@truckbuck/ui/lib/utils";

import { useTabs } from "@/components/use-tabs";

/** The row of truck names over the size picker's stage. Panels come from the server. */
export function TruckSizerTabs({
  label,
  trucks,
}: {
  label: string;
  trucks: { slug: string; name: string; panel: ReactNode }[];
}) {
  const tabs = useTabs(trucks.length);
  return (
    <div className="grid grid-cols-1 gap-6">
      <div
        {...tabs.list}
        aria-label={label}
        className="-mx-4 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:px-0"
      >
        {trucks.map((truck, index) => (
          <button
            key={truck.slug}
            {...tabs.tab(index)}
            className={cn(
              "min-h-11 shrink-0 cursor-pointer rounded-md border px-4 font-semibold whitespace-nowrap focus-ring",
              index === tabs.active
                ? "border-transparent bg-surface-brand text-surface-brand-foreground"
                : "bg-surface hover:border-foreground",
            )}
          >
            {truck.name}
          </button>
        ))}
      </div>
      {trucks.map((truck, index) => (
        <div key={truck.slug} {...tabs.panel(index)}>
          {truck.panel}
        </div>
      ))}
    </div>
  );
}
