import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { shippersMetadata, ShippersPage } from "@/components/pages/shippers-page";
import { isPrefixedLocale, prefixedLocales } from "@/i18n/locales";
import { isLocalePublished } from "@/i18n/publishing";

/** /shippers in each translated language. */
export function generateStaticParams() {
  return prefixedLocales.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/shippers">): Promise<Metadata> {
  const { locale } = await params;
  return isPrefixedLocale(locale) ? shippersMetadata(locale) : {};
}

export default async function Page({ params }: PageProps<"/[locale]/shippers">) {
  const { locale } = await params;
  if (!isPrefixedLocale(locale) || !isLocalePublished(locale)) notFound();
  return <ShippersPage locale={locale} />;
}
