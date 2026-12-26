import type { ComponentProps } from "react";

import { cn } from "@truckbuck/ui/lib/utils";

/**
 * Dense native <select> for filters and forms. Native keeps it fully
 * keyboard-operable (type-to-select) and fast on BPO desktops.
 */
export function SelectField({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-8 rounded-md border border-border-strong bg-surface px-2 text-sm text-surface-foreground focus-ring disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}
