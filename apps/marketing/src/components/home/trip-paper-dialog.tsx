"use client";

import { useRef } from "react";
import { X } from "lucide-react";

import { Button } from "@truckbuck/ui/button";

/**
 * "What is it?" button and its explainer, in a native <dialog>: modal focus
 * handling and Escape come from the browser, so no dialog library is loaded
 * on the home page for three short texts.
 */
export function TripPaperDialog({
  name,
  body,
  source,
  disclaimer,
  openLabel,
  closeLabel,
}: {
  name: string;
  body: readonly string[];
  source: { label: string; url: string } | null;
  disclaimer: string;
  openLabel: string;
  closeLabel: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        {openLabel}
        <span className="sr-only">: {name}</span>
      </Button>
      <dialog
        ref={dialog}
        aria-label={name}
        // Clicking the backdrop (the dialog element itself, outside its content) closes it.
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-2xl border bg-surface p-0 text-foreground shadow-lg backdrop:bg-overlay"
      >
        <div className="grid gap-4 p-5 md:p-6">
          <div className="flex items-start justify-between gap-4">
            <h3 className="text-2xl font-bold">{name}</h3>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={closeLabel}
              onClick={() => dialog.current?.close()}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
          {body.map((paragraph) => (
            <p key={paragraph.slice(0, 24)} className="leading-7">
              {paragraph}
            </p>
          ))}
          {source ? (
            <p>
              <a
                href={source.url}
                target="_blank"
                rel="noopener"
                className="rounded-sm text-link underline underline-offset-4 focus-ring"
              >
                {source.label}
              </a>
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">{disclaimer}</p>
        </div>
      </dialog>
    </>
  );
}
