import Link from "next/link";
import { FileCheck2, FileText, ScrollText } from "lucide-react";

import { Accordion, AccordionItem } from "@truckbuck/ui/accordion";

import { AppBadges } from "@/components/app-badges";
import { JsonLd } from "@/components/page/page-blocks";
import { Section, SectionHeading } from "@/components/page/section";
import { getContent } from "@/content";
import { helpCategoriesWithAnswers, helpFaqs } from "@/content/help";
import type { Locale } from "@/i18n/locales";
import { fill } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { Faq } from "@/server/catalog-types";

import { TripPaperDialog } from "./trip-paper-dialog";

/* Home sections added for FR8's page order (FR8 parity phase 2). */

/** App download, high on the page as on FR8. Our app is the driver app. */
export function AppDownload({ locale = "en" }: { locale?: Locale }) {
  const f = getContent(locale).home.final;
  return (
    <section aria-labelledby="app-title" className="border-y bg-surface">
      <div className="mx-auto flex max-w-(--container-content) flex-wrap items-center justify-between gap-4 page-gutter py-6">
        <div className="grid gap-1">
          <h2 id="app-title" className="text-xl font-bold">
            {f.appTitle}
          </h2>
          <p className="text-muted-foreground">{f.appBody}</p>
        </div>
        <AppBadges locale={locale} />
      </div>
    </section>
  );
}

const paperIcons = { lr: <FileText />, pod: <FileCheck2 />, ewaybill: <ScrollText /> } as const;

/** LR, POD and e-way bill explainers (English pages only: the text is not translated yet). */
export function TripPapers() {
  const content = getContent();
  const t = content.tripPapers;
  return (
    <Section labelledBy="papers-title">
      <SectionHeading id="papers-title" title={t.title} lead={t.lead} />
      <ul className="grid gap-4 md:grid-cols-3">
        {t.items.map((item) => (
          <li key={item.key} className="grid content-start gap-3 rounded-xl border bg-surface p-5">
            <span
              aria-hidden="true"
              className="grid size-11 place-items-center rounded-lg bg-primary-soft text-primary-soft-foreground [&_svg]:size-5"
            >
              {paperIcons[item.key as keyof typeof paperIcons]}
            </span>
            <h3 className="text-lg font-bold">{item.name}</h3>
            <p className="text-muted-foreground">{item.short}</p>
            <div className="mt-auto">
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

const PER_GROUP = 4;

/**
 * FAQs grouped by topic, as on FR8. English reads the help centre's answers
 * by category (with ops-edited home FAQs first); translated pages keep their
 * reviewed list, since the help centre is English only.
 */
export function GroupedFaq({
  faqs,
  dbFaqs,
  locale = "en",
}: {
  /** The page's own list (translated pages, or English without help answers). */
  faqs: readonly Faq[];
  /** Ops-edited home FAQs (English only), shown as the first group. */
  dbFaqs: readonly Faq[] | null;
  locale?: Locale;
}) {
  const content = getContent(locale);
  const { faq, faqGroups } = content.home;
  const groups: {
    key: string;
    title: string;
    faqs: readonly Faq[];
    more: { label: string; href: string } | null;
  }[] = [];
  if (locale === "en") {
    if (dbFaqs && dbFaqs.length > 0) {
      groups.push({ key: "common", title: faqGroups.common, faqs: dbFaqs, more: null });
    }
    // A question ops also put in the home list shows once, in "Common questions".
    const seen = new Set((dbFaqs ?? []).map((entry) => entry.question));
    const all = helpFaqs().filter((entry) => !seen.has(entry.question));
    for (const category of helpCategoriesWithAnswers(all)) {
      const name = content.help.categories[category];
      groups.push({
        key: category,
        title: name,
        faqs: all.filter((entry) => entry.category === category).slice(0, PER_GROUP),
        more: {
          label: fill(faqGroups.more, { category: name }),
          href: `${routes.help.path}#${category}`,
        },
      });
    }
  }
  if (groups.length === 0 && faqs.length > 0) {
    groups.push({ key: "common", title: faqGroups.common, faqs, more: null });
  }
  if (groups.length === 0) return null;
  const listed = groups.flatMap((group) => group.faqs);

  return (
    <Section labelledBy="faq-title" id="faq">
      <SectionHeading id="faq-title" title={faq.title} />
      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-2">
        {groups.map((group) => (
          <section
            key={group.key}
            aria-labelledby={`faq-${group.key}`}
            className="grid content-start gap-3"
          >
            <h3 id={`faq-${group.key}`} className="text-xl font-bold">
              {group.title}
            </h3>
            <Accordion>
              {group.faqs.map((entry) => (
                <AccordionItem key={entry.question} name="home-faq" title={entry.question}>
                  {entry.answer}
                </AccordionItem>
              ))}
            </Accordion>
            {group.more ? (
              <Link
                href={group.more.href}
                className="justify-self-start rounded-sm text-link underline underline-offset-4 focus-ring"
              >
                {group.more.label}
              </Link>
            ) : null}
          </section>
        ))}
      </div>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: listed.map((entry) => ({
            "@type": "Question",
            name: entry.question,
            acceptedAnswer: { "@type": "Answer", text: entry.answer },
          })),
        }}
      />
    </Section>
  );
}
