import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { contactMetadata, ContactPage } from "@/components/pages/contact-page";
import { isPrefixedLocale, prefixedLocales } from "@/i18n/locales";
import { isLocalePublished } from "@/i18n/publishing";

/** /contact in each translated language. */
export function generateStaticParams() {
  return prefixedLocales.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/contact">): Promise<Metadata> {
  const { locale } = await params;
  return isPrefixedLocale(locale) ? contactMetadata(locale) : {};
}

export default async function Page({ params }: PageProps<"/[locale]/contact">) {
  const { locale } = await params;
  if (!isPrefixedLocale(locale) || !isLocalePublished(locale)) notFound();
  return <ContactPage locale={locale} />;
}
