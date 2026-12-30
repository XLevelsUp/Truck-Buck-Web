import { getContent } from "@/content";
import type { Catalog } from "@/server/catalog-types";

import { LaneSearch } from "./lane-search";

/** The From / To rate search in a card, for page heroes other than home. */
export function RateSearchCard({ title, catalog }: { title: string; catalog: Catalog }) {
  const { home, common, cta } = getContent();
  const cities = catalog.areas.map(({ slug, name, state, aliases }) => ({
    slug,
    name,
    state,
    aliases,
  }));
  return (
    <div id="get-price" className="scroll-mt-20 rounded-2xl border bg-surface p-4 shadow-lg md:p-6">
      <h2 className="mb-4 text-xl font-bold">{title}</h2>
      <LaneSearch
        cities={cities}
        labels={home.search}
        closeLabel={common.close}
        submitLabel={cta.getPrice}
      />
    </div>
  );
}
