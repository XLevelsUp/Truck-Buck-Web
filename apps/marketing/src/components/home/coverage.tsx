import Link from "next/link";

import { Badge } from "@truckbuck/ui/badge";

import { Section, SectionHeading } from "@/components/page/section";
import { getContent } from "@/content";
import { cityName, stateName } from "@/content/catalog-names";
import type { Locale } from "@/i18n/locales";
import { getPriceHrefFor } from "@/lib/routes";
import type { Lane, ServiceArea } from "@/server/catalog-types";

import { CoverageExplorer } from "./coverage-explorer";

/*
 * Abstract coverage map: cities plotted at their real coordinates
 * (equirectangular, scaled for India's latitude) with corridor lines.
 * Deliberately NO country outline — maps of India published in India must
 * show the Survey of India boundary, and this avoids the issue entirely.
 */
const BOUNDS = { west: 68, east: 97.5, north: 37, south: 6 };
const SCALE = 20;
const LNG_FACTOR = Math.cos((22 * Math.PI) / 180);

const project = (lat: number, lng: number) => ({
  x: (lng - BOUNDS.west) * LNG_FACTOR * SCALE,
  y: (BOUNDS.north - lat) * SCALE,
});

function viewBoxFor(areas: ServiceArea[]) {
  const points = areas.map((a) => project(a.lat, a.lng));
  const pad = 30;
  const minX = Math.min(...points.map((p) => p.x)) - pad - 40;
  const maxX = Math.max(...points.map((p) => p.x)) + pad + 80;
  const minY = Math.min(...points.map((p) => p.y)) - pad;
  const maxY = Math.max(...points.map((p) => p.y)) + pad;
  return { minX, minY, width: maxX - minX, height: maxY - minY };
}

/**
 * City names that fit without covering each other: cities on a corridor first.
 * Every city is in the list beside the map, so a dot without a name is fine;
 * its name appears when it is chosen.
 */
function placeLabels(
  areas: ServiceArea[],
  lanes: Lane[],
  frame: ReturnType<typeof viewBoxFor>,
  size: number,
  nameOf: (area: ServiceArea) => string,
) {
  const onLane = new Set(lanes.flatMap((lane) => [lane.from, lane.to]));
  const taken: { x: number; y: number; w: number; h: number }[] = areas.map((area) => {
    const p = project(area.lat, area.lng);
    return { x: p.x - 6, y: p.y - 6, w: 12, h: 12 };
  });
  const labels = new Map<string, { x: number; y: number; anchor: "start" | "end" }>();
  for (const area of [...areas].sort((a, b) => +onLane.has(b.slug) - +onLane.has(a.slug))) {
    const p = project(area.lat, area.lng);
    const w = nameOf(area).length * size * 0.65;
    // To the right of the dot, else to the left.
    const box = [p.x + 10, p.x - 10 - w]
      .map((x) => ({ x, y: p.y - size / 2, w, h: size }))
      .find(
        (b) =>
          b.x > frame.minX + 4 &&
          b.x + b.w < frame.minX + frame.width - 4 &&
          taken.every(
            (t) => b.x + b.w < t.x || t.x + t.w < b.x || b.y + b.h < t.y || t.y + t.h < b.y,
          ),
      );
    if (!box) continue;
    taken.push(box);
    // Left labels end at the dot, so a wrong width guess never covers it.
    const right = box.x > p.x;
    labels.set(area.slug, {
      x: right ? box.x : p.x - 10,
      y: p.y + size * 0.35,
      anchor: right ? "start" : "end",
    });
  }
  return labels;
}

export function Coverage({
  areas,
  lanes,
  isSample,
  locale = "en",
}: {
  areas: ServiceArea[];
  lanes: Lane[];
  isSample: boolean;
  locale?: Locale;
}) {
  const { home, common } = getContent(locale);
  const c = home.coverage;
  if (areas.length === 0) return null;
  const served = new Set(areas.map((area) => area.slug));
  const drawn = lanes.filter(
    (lane) => served.has(lane.from) && served.has(lane.to) && lane.from !== lane.to,
  );
  const frame = viewBoxFor(areas);
  const labelSize = Math.max(13, frame.width / 38);
  const texts = placeLabels(areas, drawn, frame, labelSize, (area) => cityName(area, locale));
  // Opens on the city with the most routes, so the map has something lit.
  const count = (slug: string) =>
    drawn.filter((lane) => lane.from === slug || lane.to === slug).length;
  const start = areas.reduce((best, area) => (count(area.slug) > count(best.slug) ? area : best));

  return (
    <Section labelledBy="coverage-title" tone="muted">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeading id="coverage-title" title={c.title} lead={c.lead} />
        {isSample ? <Badge variant="warning">{c.sample}</Badge> : null}
      </div>
      <CoverageExplorer
        cities={areas.map(({ slug, name, state, aliases, lat, lng }) => ({
          slug,
          name,
          state,
          aliases,
          label: cityName({ slug, name }, locale),
          stateLabel: stateName(state, locale),
          ...project(lat, lng),
          text: texts.get(slug) ?? null,
        }))}
        routes={drawn.map(({ from, to }) => ({ from, to }))}
        start={start.slug}
        frame={frame}
        labelSize={labelSize}
        labels={{
          choose: home.search.choose,
          mapLabel: c.mapLabel,
          listTitle: c.listTitle,
          routesTitle: c.routesTitle,
          route: home.laneRates.route,
          noRoutes: c.noRoutes,
          cityPage: c.cityPage,
        }}
        pickerLabels={{
          searchCity: home.search.searchCity,
          noMatches: home.search.noMatches,
          regions: home.search.regions,
        }}
        closeLabel={common.close}
      />
      <Link
        href={getPriceHrefFor(locale)}
        className="w-fit rounded-sm font-semibold text-link underline underline-offset-4 focus-ring"
      >
        {c.cta}
      </Link>
    </Section>
  );
}
