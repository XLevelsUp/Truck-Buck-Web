import type { ComponentProps } from "react";

import { cn } from "@truckbuck/ui/lib/utils";

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Renders a binding such as "mod+k" or "g l" as keycaps: Ctrl K, G L. */
export function Kbd({ keys, className, ...props }: { keys: string } & ComponentProps<"span">) {
  const parts = keys
    .split(" ")
    .flatMap((chord) => chord.split("+"))
    .map((key) =>
      key === "mod" ? (IS_MAC ? "⌘" : "Ctrl") : key.length === 1 ? key.toUpperCase() : key,
    );
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)} {...props}>
      {parts.map((part, index) => (
        <kbd
          // Keys can repeat ("g g"), so the index is part of the identity.
          key={`${part}-${index}`}
          className="rounded min-w-5 border border-border-strong bg-surface-muted px-1 text-center font-mono text-[0.6875rem] leading-4 text-muted-foreground"
        >
          {part}
        </kbd>
      ))}
    </span>
  );
}
