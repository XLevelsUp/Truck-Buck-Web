import Link from "next/link";

import { Button } from "@truckbuck/ui/button";

import { AppBadges } from "@/components/app-badges";
import { Section, SectionHeading } from "@/components/page/section";
import { TruckPicture } from "@/components/trucks/truck-picture";
import { getContent } from "@/content";
import { type Locale, localizedHref } from "@/i18n/locales";
import { routes } from "@/lib/routes";

/**
 * The other half of the audience: a wide panel sends truck owners to Find
 * load, a smaller one gives drivers the app. Shippers have the rest of the page.
 */
export function Partners({ locale = "en" }: { locale?: Locale }) {
  const { home, nav } = getContent(locale);
  const { title, transporters, drivers } = home.audiences;
  return (
    <Section labelledBy="audiences-title">
      <SectionHeading id="audiences-title" title={title} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="relative grid min-h-80 overflow-hidden rounded-2xl bg-surface-muted md:grid-cols-2">
          <div className="grid content-center justify-items-start gap-3 p-6 md:p-10">
            <h3 className="text-3xl font-extrabold">{transporters.title}</h3>
            <p className="text-lg text-muted-foreground">{transporters.body}</p>
            <Button asChild variant="primary" size="lg" className="mt-2">
              <Link href={localizedHref(locale, routes.transporters.path)}>{nav.findLoad}</Link>
            </Button>
          </div>
          <div aria-hidden="true" className="relative min-h-52">
            <div className="absolute inset-x-0 bottom-0 h-20 bg-primary md:h-24 md:rounded-tl-3xl">
              <div className="mt-11 h-1 w-full bg-[repeating-linear-gradient(90deg,var(--color-surface)_0_2rem,transparent_2rem_4rem)] md:mt-14" />
            </div>
            <div className="absolute inset-x-6 bottom-6 mx-auto max-w-sm md:right-6 md:bottom-8 md:left-2">
              <TruckPicture kind="open-10-tyre" sizes="(min-width: 768px) 24rem, 85vw" />
            </div>
          </div>
        </div>
        <div className="grid content-center gap-3 rounded-2xl border p-6 md:p-8">
          <h3 className="text-2xl font-bold">{drivers.title}</h3>
          <p className="text-muted-foreground">{drivers.body}</p>
          <div className="mt-2">
            <AppBadges locale={locale} />
          </div>
        </div>
      </div>
    </Section>
  );
}
