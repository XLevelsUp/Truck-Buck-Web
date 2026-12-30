import type { ComponentProps } from "react";

import { type LogoLayout, logoLayouts, markPaths, wordmarkPaths } from "../brand/logo-geometry";
import { cn } from "../lib/utils";

export interface LogoProps extends Omit<ComponentProps<"svg">, "children"> {
  /** stacked: the full lockup (buck above TRUCK BUCK) · mark: the buck alone (favicon, avatars, tight spaces) */
  variant?: LogoLayout;
  /** Accessible name. Pass "" when a visible text label sits next to the logo. */
  title?: string;
  /** White swoosh and "TRUCK", for dark bands and photos. The orange stays. */
  reversed?: boolean;
}

const place = ({ x, y, scale }: { x: number; y: number; scale: number }) =>
  `translate(${x} ${y})${scale === 1 ? "" : ` scale(${scale})`}`;

/**
 * The Truck Buck logo as inline SVG, themed by tokens: the buck and "BUCK"
 * stay brand orange; the swoosh and "TRUCK" are black, or white with
 * `reversed` on dark bands. Size it with a height class (`h-12`); width follows the aspect ratio.
 */
export function Logo({
  variant = "stacked",
  title = "Truck Buck",
  reversed = false,
  className,
  ...props
}: LogoProps) {
  const ink = reversed ? "fill-logo-ink-reversed" : "fill-logo-ink";
  const layout = logoLayouts[variant];
  const labelled = title !== "";
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      fillRule="evenodd"
      role={labelled ? "img" : undefined}
      aria-label={labelled ? title : undefined}
      aria-hidden={labelled ? undefined : true}
      data-slot="logo"
      className={cn("h-12 w-auto shrink-0", className)}
      style={{ aspectRatio: layout.width / layout.height }}
      {...props}
    >
      <g transform={place(layout.mark)}>
        <path d={markPaths.buck} className="fill-logo-accent" />
        <path d={markPaths.ground} className={ink} />
      </g>
      {layout.wordmark ? (
        <g transform={place(layout.wordmark)}>
          <path d={wordmarkPaths.truck} className={ink} />
          <path d={wordmarkPaths.buck} className="fill-logo-accent" />
        </g>
      ) : null}
    </svg>
  );
}
