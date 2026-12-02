import { Badge, type BadgeProps } from "@truckbuck/ui/badge";

import { humanize } from "@/lib/format";

const VARIANTS: Record<string, BadgeProps["variant"]> = {
  new: "info",
  contacted: "warning",
  converted: "success",
  lost: "neutral",
  spam: "danger",
};

/** Lead status. The text carries the meaning; colour only reinforces it. */
export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={VARIANTS[status] ?? "neutral"} className="px-2 py-0 leading-5">
      {humanize(status)}
    </Badge>
  );
}
