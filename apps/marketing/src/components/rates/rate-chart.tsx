"use client";

import { useState } from "react";

import type { PastTripsResponse } from "@truckbuck/types";
import { formatINR } from "@truckbuck/utils";

import { fill } from "@/lib/format";

import type { RateLabels } from "./types";

const WIDTH = 560;
const HEIGHT = 190;
const PAD = { top: 16, right: 24, bottom: 28, left: 72 };

const rupees = (paise: number) => formatINR(paise, { wholeRupees: true });
const monthName = (month: string, long = false) =>
  new Intl.DateTimeFormat("en-IN", {
    month: "short",
    ...(long ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));

/** Round axis steps that contain every value. */
function scale(values: number[]): number[] {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const raw = Math.max((max - min) / 2, max * 0.02);
  const size = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((n) => n * size).find((n) => n >= raw) ?? raw;
  const ticks: number[] = [];
  for (let at = Math.floor(min / step) * step; at < max + step; at += step) ticks.push(at);
  return ticks;
}

/**
 * One line: the usual rate per month. Hover or tap a month to read it; the
 * hidden table carries the same numbers for screen readers.
 */
export function RateChart({
  months,
  labels,
}: {
  months: PastTripsResponse["months"];
  labels: RateLabels["past"];
}) {
  const [active, setActive] = useState(months.length - 1);
  const ticks = scale(months.map((m) => m.ratePaise));
  const low = ticks[0]!;
  const high = ticks.at(-1)!;
  const step = (WIDTH - PAD.left - PAD.right) / (months.length - 1);
  const x = (index: number) => PAD.left + index * step;
  const y = (paise: number) =>
    PAD.top + (1 - (paise - low) / (high - low)) * (HEIGHT - PAD.top - PAD.bottom);
  const current = months[active] ?? months.at(-1)!;

  return (
    <figure className="relative grid gap-2">
      <figcaption>
        <h3 className="text-lg font-bold">{labels.chartTitle}</h3>
        <p className="text-sm text-muted-foreground tabular-nums">
          {fill(labels.chartPoint, {
            month: monthName(current.month, true),
            rate: rupees(current.ratePaise),
            count: current.trips,
          })}
        </p>
      </figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        aria-hidden="true"
        className="w-full text-muted-foreground"
        onPointerLeave={() => setActive(months.length - 1)}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={y(tick)}
              y2={y(tick)}
              className="stroke-border"
            />
            <text
              x={PAD.left - 10}
              y={y(tick) + 5}
              textAnchor="end"
              fontSize={15}
              fill="currentColor"
            >
              {rupees(tick)}
            </text>
          </g>
        ))}
        <line
          x1={x(active)}
          x2={x(active)}
          y1={PAD.top}
          y2={HEIGHT - PAD.bottom}
          className="stroke-border-strong"
        />
        <polyline
          points={months.map((m, i) => `${x(i)},${y(m.ratePaise)}`).join(" ")}
          fill="none"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
          className="stroke-primary"
        />
        {months.map((m, i) => (
          <g key={m.month}>
            <circle
              cx={x(i)}
              cy={y(m.ratePaise)}
              r={i === active ? 6 : 4}
              strokeWidth={2}
              className="fill-primary stroke-surface"
            />
            <text x={x(i)} y={HEIGHT - 8} textAnchor="middle" fontSize={15} fill="currentColor">
              {monthName(m.month)}
            </text>
            <rect
              x={x(i) - step / 2}
              y={0}
              width={step}
              height={HEIGHT}
              fill="transparent"
              onPointerEnter={() => setActive(i)}
              onPointerDown={() => setActive(i)}
            />
          </g>
        ))}
      </svg>
      <table className="sr-only">
        <caption>{labels.chartTitle}</caption>
        <thead>
          <tr>
            <th scope="col">{labels.month}</th>
            <th scope="col">{labels.rate}</th>
            <th scope="col">{labels.tripsColumn}</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.month}>
              <th scope="row">{monthName(m.month, true)}</th>
              <td>{rupees(m.ratePaise)}</td>
              <td>{m.trips}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
