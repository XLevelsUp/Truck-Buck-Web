import Image, { type StaticImageData } from "next/image";

import { cn } from "@truckbuck/ui/lib/utils";

import container32ft from "@/assets/trucks/container-32ft.webp";
import container32ftSxl from "@/assets/trucks/container-32ft-sxl.webp";
import lcv from "@/assets/trucks/lcv.webp";
import mcv20ft from "@/assets/trucks/mcv-20ft.webp";
import mini from "@/assets/trucks/mini.webp";
import open10Tyre from "@/assets/trucks/open-10-tyre.webp";
import open12Tyre from "@/assets/trucks/open-12-tyre.webp";
import open14Tyre from "@/assets/trucks/open-14-tyre.webp";
import open16Tyre from "@/assets/trucks/open-16-tyre.webp";
import open19ft from "@/assets/trucks/open-19ft.webp";
import pickup from "@/assets/trucks/pickup.webp";
import reefer from "@/assets/trucks/reefer.webp";
import trailer40ft from "@/assets/trucks/trailer-40ft.webp";
import truck22ft from "@/assets/trucks/truck-22ft.webp";
import truck24ft from "@/assets/trucks/truck-24ft.webp";
import type { TruckKind } from "@/lib/truck-kinds";

const pictures: Record<TruckKind, StaticImageData> = {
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
  mini,
  pickup,
  lcv,
  reefer,
};

/**
 * A 3D render of a truck on a transparent 4:3 frame, shadow included.
 * Made from our own models by scripts/truck-renders, so there are no brand
 * names on them. Decorative: the truck's name is always written next to it.
 */
export function TruckPicture({
  kind,
  sizes,
  className,
}: {
  kind: TruckKind;
  sizes: string;
  className?: string;
}) {
  return (
    <Image
      src={pictures[kind]}
      alt=""
      sizes={sizes}
      data-truck-picture={kind}
      className={cn("h-auto w-full", className)}
    />
  );
}
