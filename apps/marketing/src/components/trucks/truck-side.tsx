import Image, { type StaticImageData } from "next/image";

import { cn } from "@truckbuck/ui/lib/utils";

import container32ft from "@/assets/trucks/side/container-32ft.webp";
import container32ftSxl from "@/assets/trucks/side/container-32ft-sxl.webp";
import mcv20ft from "@/assets/trucks/side/mcv-20ft.webp";
import open10Tyre from "@/assets/trucks/side/open-10-tyre.webp";
import open12Tyre from "@/assets/trucks/side/open-12-tyre.webp";
import open14Tyre from "@/assets/trucks/side/open-14-tyre.webp";
import open16Tyre from "@/assets/trucks/side/open-16-tyre.webp";
import open19ft from "@/assets/trucks/side/open-19ft.webp";
import trailer40ft from "@/assets/trucks/side/trailer-40ft.webp";
import truck22ft from "@/assets/trucks/side/truck-22ft.webp";
import truck24ft from "@/assets/trucks/side/truck-24ft.webp";
import type { TruckModel } from "@/lib/truck-kinds";

const pictures: Record<TruckModel, StaticImageData> = {
  "open-19ft": open19ft,
  "mcv-20ft": mcv20ft,
  "truck-22ft": truck22ft,
  "open-10-tyre": open10Tyre,
  "truck-24ft": truck24ft,
  "open-12-tyre": open12Tyre,
  "open-14-tyre": open14Tyre,
  "open-16-tyre": open16Tyre,
  "container-32ft-sxl": container32ftSxl,
  "container-32ft": container32ft,
  "trailer-40ft": trailer40ft,
};

/*
 * Every side view is the same frame at the same scale, with the back of the
 * load at the same place (SIDE in scripts/truck-renders/render.mjs), so one
 * ruler fits them all. Metres, measured across the picture.
 */
const FRAME_WIDTH = 16.6;
const LOAD_START = 0.8;
const METRES_PER_FOOT = 0.303;

/** Where a length in feet falls across the side view, in percent. */
export const sidePercent = (feet: number) =>
  Math.round(((LOAD_START + feet * METRES_PER_FOOT) / FRAME_WIDTH) * 10_000) / 100;

/** A truck from the side, at the same scale as every other. Decorative. */
export function TruckSide({
  model,
  sizes,
  className,
}: {
  model: TruckModel;
  sizes: string;
  className?: string;
}) {
  return (
    <Image
      src={pictures[model]}
      alt=""
      sizes={sizes}
      data-truck-side={model}
      className={cn("h-auto w-full", className)}
    />
  );
}
