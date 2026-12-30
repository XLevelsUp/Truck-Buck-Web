import Image from "next/image";

import type { CityOption } from "@truckbuck/ui/city-picker";

import roadTruck from "@/assets/trucks/road.webp";
import { LaneSearch } from "@/components/rates/lane-search";
import { getContent } from "@/content";
import type { Locale } from "@/i18n/locales";
import { type Assignment, CONTROL, heroCopy } from "@/lib/experiments";

/** Two low ranges behind the road, like the Ghats seen from the highway. */
function Hills() {
  return (
    <svg viewBox="0 0 1440 176" preserveAspectRatio="none" className="size-full" focusable="false">
      <path
        d="M0 176V104C90 60 170 40 270 72S420 128 520 92 690 20 800 58s150 74 250 44 170-66 250-44 100 36 140 28v90z"
        className="fill-border opacity-35"
      />
      <path
        d="M0 176v-28c120-26 220-34 340-10s200 20 330-6 240-30 360-2 230 24 410-12v58z"
        className="fill-border opacity-70"
      />
    </svg>
  );
}

/**
 * Above the fold at 360×740: H1 (the LCP element, text only), one-line sub,
 * then the rate search. The two cities chosen become the ends of the road.
 */
export function Hero({
  cities,
  locale = "en",
  assignment = CONTROL,
}: {
  cities: CityOption[];
  locale?: Locale;
  /** A/B assignment (English only; see src/lib/experiments.ts). */
  assignment?: Assignment | undefined;
}) {
  const { home, common, experiments } = getContent(locale);
  const hero = heroCopy("home", locale, assignment.hero);
  const submit = assignment.cta === "book_truck" ? experiments.ctaBook : hero.cta;
  return (
    <section
      aria-labelledby="hero-title"
      data-hero-variant={hero.variant}
      className="flex flex-col bg-background lg:min-h-[min(calc(100svh-4rem),56rem)]"
    >
      <div className="mx-auto grid w-full max-w-(--container-content) gap-3 page-gutter pt-6 md:gap-5 md:pt-12 lg:pt-14">
        <h1
          id="hero-title"
          // Indian scripts run longer and taller, so they keep a smaller size.
          className={`${locale === "en" ? "max-w-[18ch] text-display" : "max-w-[26ch] text-5xl"} font-extrabold text-balance`}
        >
          {hero.title}
        </h1>
        <p className="max-w-prose text-lg text-muted-foreground md:text-xl">{hero.lead}</p>
      </div>
      <div id="get-price" className="flex grow scroll-mt-20 flex-col pt-5 md:pt-8">
        <h2 className="sr-only">{home.search.title}</h2>
        <LaneSearch
          cities={cities}
          labels={home.search}
          closeLabel={common.close}
          submitLabel={submit}
          wide
          className="mx-auto w-full max-w-(--container-content) page-gutter"
          road={{
            truck: (
              <Image
                src={roadTruck}
                alt=""
                loading="eager"
                sizes="(min-width: 1024px) 31rem, (min-width: 768px) 24rem, 14rem"
                className="h-auto w-full"
              />
            ),
            backdrop: <Hills />,
          }}
        />
      </div>
    </section>
  );
}
