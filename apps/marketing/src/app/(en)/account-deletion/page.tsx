import type { Metadata } from "next";
import Link from "next/link";

import { SupportForm } from "@/components/forms/support-form";
import { LegalDocument } from "@/components/legal-document";
import { getContent } from "@/content";
import { env } from "@/env";
import { getLegalFacts } from "@/lib/legal-facts";
import { routes } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";

const content = getContent();
const d = content.accountDeletion;

export const metadata: Metadata = pageMetadata({
  title: d.title,
  description: d.description,
  path: routes.accountDeletion.path,
});

/**
 * /account-deletion: the public deletion page Google Play asks apps for.
 * Requests go through the grievance form with "Delete my data" chosen, and
 * are stored as account_deletion leads for ops.
 */
export default async function AccountDeletionPage() {
  const facts = await getLegalFacts();
  return (
    <LegalDocument
      title={d.title}
      lastUpdated={d.lastUpdated}
      intro={d.intro}
      sections={d.sections}
      facts={facts}
    >
      <p className="mt-10 leading-7">
        {d.privacyNote}{" "}
        <Link
          href={routes.privacy.path}
          className="rounded-sm text-link underline underline-offset-4 focus-ring"
        >
          {d.privacyLink}
        </Link>
      </p>
      <section aria-labelledby="deletion-form-title" className="mt-10" id="request">
        <h2 id="deletion-form-title" className="mb-5 text-2xl font-bold">
          {d.formTitle}
        </h2>
        <SupportForm
          mode="grievance"
          labels={{ support: content.support, forms: content.forms, common: content.common }}
          privacyHref={routes.privacy.path}
          turnstileSiteKey={env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null}
          defaultTopic="erasure"
        />
      </section>
    </LegalDocument>
  );
}
