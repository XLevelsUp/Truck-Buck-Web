"use client";

import { useEffect, useId, useRef, useState } from "react";
import { MessageCircle, Package, Truck } from "lucide-react";

import { Button, type ButtonProps } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";

import type { WhatsAppChoice } from "@/lib/whatsapp";

export interface WhatsAppChooserProps extends WhatsAppChoice {
  /** Analytics placement of the two links (see placementOf in analytics.tsx). */
  placement: string;
  /** Where the panel opens relative to the button. */
  side?: "top" | "bottom";
  variant?: ButtonProps["variant"];
  block?: boolean;
  className?: string;
}

/**
 * WhatsApp button that first asks who you are, as FR8's does: book a truck
 * or find a load, then opens the chat with the matching message. A plain
 * disclosure (no dialog library), so it adds little to the page's script.
 */
export function WhatsAppChooser({
  bookHref,
  loadHref,
  labels,
  placement,
  side = "top",
  variant = "secondary",
  block = false,
  className,
}: WhatsAppChooserProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const options = [
    { href: bookHref, label: labels.book, hint: labels.bookHint, icon: <Package />, key: "book" },
    { href: loadHref, label: labels.load, hint: labels.loadHint, icon: <Truck />, key: "load" },
  ];

  return (
    <div ref={root} className={cn("relative", block && "w-full", className)}>
      <Button
        ref={button}
        type="button"
        variant={variant}
        block={block}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <MessageCircle aria-hidden="true" /> {labels.button}
      </Button>
      <div
        id={panelId}
        role="group"
        aria-labelledby={titleId}
        hidden={!open}
        className={cn(
          "absolute right-0 z-popover w-72 max-w-[calc(100vw-2rem)] rounded-xl border bg-surface p-3 shadow-lg",
          side === "top" ? "bottom-full mb-2" : "top-full mt-2",
        )}
      >
        <p id={titleId} className="px-2 pb-2 font-bold">
          {labels.title}
        </p>
        <ul className="grid gap-1">
          {options.map((option) => (
            <li key={option.key}>
              <a
                href={option.href}
                target="_blank"
                rel="noopener"
                data-track-placement={`${placement}_${option.key}`}
                onClick={() => setOpen(false)}
                className="flex min-h-12 items-center gap-3 rounded-lg px-2 py-2 focus-ring hover:bg-surface-muted"
              >
                <span
                  aria-hidden="true"
                  className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-soft-foreground [&_svg]:size-5"
                >
                  {option.icon}
                </span>
                <span className="grid">
                  <span className="font-semibold">{option.label}</span>
                  <span className="text-sm text-muted-foreground">{option.hint}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
