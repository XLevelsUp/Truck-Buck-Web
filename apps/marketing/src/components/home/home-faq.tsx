import Link from "next/link";

import { Accordion, AccordionItem } from "@truckbuck/ui/accordion";

import { JsonLd } from "@/components/page/page-blocks";
import { Section, SectionHeading } from "@/components/page/section";
import { getContent } from "@/content";
import type { Locale } from "@/i18n/locales";
import { fill } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { Faq } from "@/server/catalog-types";

/** The home page answers the first doubts; Help has every answer, by topic. */
const SHOWN = 6;
/** Positions in `pageFaqs.home` left to Help: the callback and WhatsApp questions. */
const HELP_ONLY = [5, 6];

export function HomeFaq({
  faqs,
  locale = "en",
}: {
  /** Ops-edited questions (English), or null to use the page's own list. */
  faqs: readonly Faq[] | null;
  locale?: Locale;
}) {
  const content = getContent(locale);
  const own = content.pageFaqs.home;
  const helpOnly = new Set(HELP_ONLY.map((index) => own[index]?.question));
  const listed = (faqs && faqs.length > 0 ? faqs : own)
    .filter((entry) => !helpOnly.has(entry.question))
    .slice(0, SHOWN);
  if (listed.length === 0) return null;

  return (
    <Section labelledBy="faq-title" id="faq" tone="muted">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-16">
        <div className="grid content-start justify-items-start gap-4">
          <SectionHeading id="faq-title" title={content.home.faq.title} />
          <Link
            href={routes.help.path}
            className="rounded-sm font-semibold text-link underline underline-offset-4 focus-ring"
          >
            {fill(content.home.faqGroups.more, { category: content.nav.help })}
          </Link>
        </div>
        <Accordion>
          {listed.map((entry) => (
            <AccordionItem key={entry.question} name="home-faq" title={entry.question}>
              {entry.answer}
            </AccordionItem>
          ))}
        </Accordion>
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
