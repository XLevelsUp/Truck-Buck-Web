import Image from "next/image";

import type { CityOption } from "@truckbuck/ui/city-picker";

import roadTruck from "@/assets/trucks/road.webp";
import { LaneSearch } from "@/components/rates/lane-search";
import { getContent } from "@/content";
import type { Locale } from "@/i18n/locales";

/** The end of the page's road: the same search again, so nobody scrolls back up for it. */
export function FinalSearch({ cities, locale = "en" }: { cities: CityOption[]; locale?: Locale }) {
  const { home, common, cta } = getContent(locale);
  return (
    <section aria-labelledby="final-title" className="overflow-hidden pt-14 md:pt-20">
      <div className="mx-auto grid max-w-(--container-content) gap-6 page-gutter">
        <div className="grid gap-2">
          <h2 id="final-title" className="text-4xl font-extrabold text-balance">
            {home.final.title}
          </h2>
          <p className="text-lg text-muted-foreground">{home.final.body}</p>
        </div>
        <LaneSearch
          cities={cities}
          labels={home.search}
          closeLabel={common.close}
          submitLabel={cta.getPrice}
          wide
        />
      </div>
      <div aria-hidden="true" className="relative mt-8 h-36 md:mt-12 md:h-56">
        <div className="absolute inset-x-0 bottom-0 flex h-14 items-center bg-primary md:h-24">
          <div className="h-1 w-full bg-[repeating-linear-gradient(90deg,var(--color-surface)_0_2.5rem,transparent_2.5rem_5rem)] md:h-1.5" />
        </div>
        <div className="mx-auto h-full max-w-(--container-content) page-gutter">
          <div className="relative h-full">
            <Image
              src={roadTruck}
              alt=""
              sizes="(min-width: 768px) 26rem, 13rem"
              className="absolute right-28 bottom-8 h-auto w-52 md:right-56 md:bottom-14 md:w-[26rem]"
            />
            {/* The last kilometre stone. */}
            <div className="absolute right-0 bottom-4 w-24 overflow-hidden rounded-t-full bg-surface text-center shadow-md md:bottom-8 md:w-40">
              <div className="h-9 bg-accent md:h-16" />
              <div className="py-2 text-2xl font-extrabold md:py-4 md:text-4xl">0 km</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
