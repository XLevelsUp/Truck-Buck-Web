"use client";

import { type KeyboardEvent, useId, useRef, useState } from "react";

const steps: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/**
 * Keyboard and ARIA wiring for a set of tabs whose panels are all rendered on
 * the server. The tabs may wrap, scroll or stack, so all four arrow keys move
 * between them; Home and End jump to the ends.
 */
export function useTabs(count: number) {
  const id = useId();
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const show = (index: number) => {
    setActive(index);
    tabs.current[index]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const step = steps[event.key];
    let next: number;
    if (step) next = (active + step + count) % count;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    else return;
    event.preventDefault();
    show(next);
    tabs.current[next]?.focus({ preventScroll: true });
  };

  return {
    active,
    list: { role: "tablist", onKeyDown } as const,
    tab: (index: number) =>
      ({
        ref: (node: HTMLButtonElement | null) => {
          tabs.current[index] = node;
        },
        type: "button",
        role: "tab",
        id: `${id}-tab-${index}`,
        "aria-controls": `${id}-panel-${index}`,
        "aria-selected": index === active,
        tabIndex: index === active ? 0 : -1,
        onClick: () => show(index),
      }) as const,
    panel: (index: number) =>
      ({
        role: "tabpanel",
        id: `${id}-panel-${index}`,
        "aria-labelledby": `${id}-tab-${index}`,
        hidden: index !== active,
      }) as const,
  };
}
