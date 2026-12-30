import type { ReactNode } from "react";

import { Section, SectionHeading } from "@/components/page/section";
import { getContent } from "@/content";
import type { Locale } from "@/i18n/locales";

import { TripPaperDialog } from "./trip-paper-dialog";

/** One field of a drawn form: its label, and a grey line where the writing goes. */
function Field({ label, wide = false }: { label: string; wide?: boolean }) {
  return (
    <span className={`grid content-start gap-1.5 ${wide ? "col-span-2" : ""}`}>
      <span className="text-sm leading-tight font-medium">{label}</span>
      <span className={`h-1.5 rounded-full bg-border ${wide ? "w-4/5" : "w-full"}`} />
    </span>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <span className="col-span-2 grid grid-cols-2 gap-3 rounded-md border p-3">
      <span className="col-span-2 text-sm font-bold">{title}</span>
      {children}
    </span>
  );
}

/**
 * LR, POD and e-way bill drawn as papers with their key parts named. Our own
 * drawings: no government emblem and no copy of an official form.
 */
export function TripPapers({ locale = "en" }: { locale?: Locale }) {
  const content = getContent(locale);
  const t = content.tripPapers;
  const l = t.labels;
  const drawings: Record<string, ReactNode> = {
    lr: (
      <>
        <Field label={l.from} />
        <Field label={l.to} />
        <Field label={l.goods} wide />
        <Field label={l.weight} />
        <Field label={l.freight} />
      </>
    ),
    pod: (
      <>
        <Field label={l.goods} wide />
        <Field label={l.received} wide />
        <span className="grid content-start gap-1">
          <span className="text-sm leading-tight font-medium">{l.signature}</span>
          <svg viewBox="0 0 96 32" className="h-9 w-24 fill-none stroke-primary stroke-2">
            <path
              strokeLinecap="round"
              d="M3 24C12 4 20 2 18 14s-9 14-3 12 12-16 16-14-4 12 2 11 8-12 12-10-1 10 5 8 7-9 12-7 6 8 12 4 10-6 16-5"
            />
          </svg>
        </span>
        <span className="grid size-20 -rotate-12 place-items-center place-self-center rounded-full border-3 border-accent p-1 text-center text-sm leading-tight font-bold">
          {l.stamp}
        </span>
      </>
    ),
    ewaybill: (
      <>
        <Part title={l.partA}>
          <Field label={l.invoice} />
          <Field label={l.goods} />
        </Part>
        <Part title={l.partB}>
          <Field label={l.truckNumber} />
          <Field label={l.validUntil} />
        </Part>
      </>
    ),
  };
  return (
    <Section labelledBy="papers-title">
      <SectionHeading id="papers-title" title={t.title} lead={t.lead} />
      {/* A row to swipe on a phone, three side by side from md up. */}
      <ul className="-mx-4 flex snap-x gap-5 overflow-x-auto px-4 pb-4 md:mx-0 md:grid md:grid-cols-3 md:gap-x-8 md:gap-y-4 md:overflow-visible md:px-0">
        {t.items.map((item) => (
          <li
            key={item.key}
            className="grid w-[82%] shrink-0 snap-center grid-cols-1 content-start gap-4 md:row-span-2 md:w-auto md:grid-rows-subgrid"
          >
            <div
              aria-hidden="true"
              className="grid min-h-64 content-start rounded-sm border bg-surface shadow-md"
            >
              <span className="border-t-8 border-b border-t-primary px-5 py-3 font-bold">
                {item.name}
              </span>
              <span className="grid grid-cols-2 gap-x-4 gap-y-4 p-5">{drawings[item.key]}</span>
            </div>
            <div className="grid justify-items-start gap-2">
              <h3 className="text-xl font-bold">{item.name}</h3>
              <p className="text-muted-foreground">{item.short}</p>
              <TripPaperDialog
                name={item.name}
                body={item.body}
                source={item.source}
                disclaimer={t.disclaimer}
                openLabel={t.open}
                closeLabel={content.common.close}
              />
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}
