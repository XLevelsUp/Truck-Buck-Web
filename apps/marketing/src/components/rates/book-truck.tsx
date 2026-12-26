"use client";

import { useState } from "react";

import type { EstimateRequest } from "@truckbuck/types";
import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { DatePicker } from "@truckbuck/ui/date-picker";
import { Field } from "@truckbuck/ui/field";
import { SheetDescription, SheetHeader, SheetTitle } from "@truckbuck/ui/sheet";
import { formatINR, toISTDateKey } from "@truckbuck/utils";

import type { WidgetConfig, WidgetLabels } from "@/components/estimate/labels";
import { LeadForm } from "@/components/estimate/lead-form";
import { fill } from "@/lib/format";

import type { LaneInfo, RateItem, RateLabels } from "./types";

/** Pickup date, name and phone, with the route, truck and rate already filled in. */
export function BookTruck({
  lane,
  item,
  labels,
  widget,
  config,
  sampleLabel,
  onDone,
}: {
  lane: LaneInfo;
  item: RateItem;
  labels: RateLabels;
  widget: WidgetLabels;
  config: WidgetConfig;
  sampleLabel: string;
  onDone: () => void;
}) {
  const [date, setDate] = useState(() => toISTDateKey(Date.now()));
  const b = labels.booking;
  const w = widget.widget;
  const names = { from: lane.from.name, to: lane.to.name };
  const rate = item.rate ? formatINR(item.rate.ratePaise, { wholeRupees: true }) : null;
  // The server prices the request again; nothing shown here is trusted.
  const request: EstimateRequest = {
    from: `area:${lane.from.slug}`,
    to: `area:${lane.to.slug}`,
    truck: item.slug,
    date,
  };
  // The portal re-prices on its server too: only the route, truck and date go across.
  const portalHref = config.portalUrl
    ? `${config.portalUrl.replace(/\/$/, "")}/book?${new URLSearchParams({
        from: lane.from.slug,
        to: lane.to.slug,
        truck: item.slug,
        date,
      }).toString()}`
    : null;
  const whatsappHref = config.whatsappNumber
    ? `https://wa.me/${config.whatsappNumber}?text=${encodeURIComponent(
        [
          widget.whatsapp.quoteIntro,
          `${widget.whatsapp.route}: ${names.from} → ${names.to}`,
          `${widget.whatsapp.truck}: ${item.name}`,
          `${widget.whatsapp.date}: ${date}`,
          rate ? `${widget.whatsapp.estimate}: ${rate}` : null,
        ]
          .filter(Boolean)
          .join("\n"),
      )}`
    : null;

  return (
    <div className="grid gap-5">
      <SheetHeader>
        <SheetTitle>{fill(rate ? b.title : b.quoteTitle, { truck: item.name })}</SheetTitle>
        <SheetDescription>{fill(b.lead, names)}</SheetDescription>
        {rate ? (
          <p className="flex flex-wrap items-center gap-2 font-semibold" data-testid="booking-rate">
            {fill(b.rate, { rate })}
            {item.sample ? <Badge variant="warning">{sampleLabel}</Badge> : null}
          </p>
        ) : null}
      </SheetHeader>
      <Field label={b.date}>
        {(control) => (
          <DatePicker
            {...control}
            value={date}
            onValueChange={(next) => next && setDate(next)}
            quickPicks={[
              { label: w.today, daysFromToday: 0 },
              { label: w.tomorrow, daysFromToday: 1 },
            ]}
          />
        )}
      </Field>
      {portalHref ? (
        <div className="grid gap-2" data-testid="book-online">
          <Button asChild variant="cta" block>
            <a href={portalHref}>{b.bookOnline}</a>
          </Button>
          <p className="text-sm text-muted-foreground">{b.bookOnlineHint}</p>
          <p className="text-sm font-semibold">{b.orCallBack}</p>
        </div>
      ) : null}
      <LeadForm
        request={request}
        labels={widget}
        turnstileSiteKey={config.turnstileSiteKey}
        callbackMinutes={config.callbackMinutes}
        locale={config.locale}
        whatsappHref={whatsappHref}
        onReset={onDone}
      />
    </div>
  );
}
