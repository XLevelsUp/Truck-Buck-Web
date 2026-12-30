import Image from "next/image";

import { cn } from "@truckbuck/ui/lib/utils";

import { truckKindFor } from "@/lib/truck-kinds";

import { TruckPicture } from "./truck-picture";

/**
 * A truck's photo/render in a fixed 4:3 frame (space is reserved before the
 * image loads: no CLS), served as AVIF/WebP by next/image. Until real photos
 * arrive (NFC-8) the 3D render of the truck fills the frame.
 */
export function TruckMedia({
  truck,
  imageUrl,
  imageAlt,
  sizes,
  priority = false,
  className,
}: {
  truck: { slug: string; iconKey: string };
  imageUrl: string | null;
  imageAlt: string | null;
  sizes: string;
  priority?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative grid aspect-[4/3] place-items-center overflow-hidden rounded-xl bg-primary-soft text-primary-soft-foreground",
        className,
      )}
    >
      {imageUrl ? (
        <Image
          src={imageUrl}
          alt={imageAlt ?? ""}
          fill
          sizes={sizes}
          priority={priority}
          className="object-cover"
        />
      ) : (
        <TruckPicture kind={truckKindFor(truck)} sizes={sizes} />
      )}
    </div>
  );
}

const CARD_SIZES = "(min-width: 1024px) 22rem, (min-width: 768px) 45vw, 90vw";

/** Inner media for <TruckCard>, whose frame already reserves the 4:3 box. */
export function TruckCardMedia({
  truck,
  imageUrl,
  imageAlt,
}: {
  truck: { slug: string; iconKey: string };
  imageUrl: string | null;
  imageAlt: string | null;
}) {
  if (imageUrl) {
    return (
      <Image src={imageUrl} alt={imageAlt ?? ""} fill sizes={CARD_SIZES} className="object-cover" />
    );
  }
  return (
    <div className="absolute inset-0">
      <TruckPicture kind={truckKindFor(truck)} sizes={CARD_SIZES} />
    </div>
  );
}
