"use client";

import { type ComponentProps, useState } from "react";
import { MapPin } from "lucide-react";

import { cn } from "../lib/utils";
import { type CityOption, CityPicker, type CityPickerLabels } from "./city-picker";
import { fieldControlVariants } from "./input";
import { Sheet, SheetContent } from "./sheet";

/**
 * A form field that opens the city list. The value is the city's name as text,
 * so it can also hold a city we don't serve when `allowOther` is set.
 *
 *   <Field label="Home city">
 *     {(control) => <CityField {...control} cities={cities} value={city} onValueChange={setCity} />}
 *   </Field>
 */
export function CityField({
  cities,
  value,
  onValueChange,
  title = "Choose a city",
  placeholder = "Choose a city",
  labels,
  closeLabel,
  allowOther = false,
  clearLabel,
  className,
  ...control
}: Omit<ComponentProps<"input">, "value" | "onChange" | "type"> & {
  cities: readonly CityOption[];
  value: string;
  /** The city is null when the text is not one of `cities`. */
  onValueChange: (name: string, city: CityOption | null) => void;
  title?: string;
  labels?: CityPickerLabels;
  closeLabel?: string;
  /** Accept a city that is not on the list, as typed. */
  allowOther?: boolean;
  /** Adds a button that empties the field, e.g. "Anywhere". */
  clearLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = cities.find((city) => city.name === value) ?? null;

  function choose(name: string, city: CityOption | null) {
    setOpen(false);
    onValueChange(name, city);
  }

  return (
    <div className={cn("relative", className)}>
      <MapPin
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground"
      />
      <input
        {...control}
        type="text"
        readOnly
        autoComplete="off"
        aria-haspopup="dialog"
        value={value}
        placeholder={placeholder}
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          if (["Enter", " ", "ArrowDown"].includes(event.key)) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className={cn(fieldControlVariants(), "cursor-pointer pl-10")}
      />
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          aria-describedby={undefined}
          {...(closeLabel ? { closeLabel } : {})}
        >
          <CityPicker
            title={title}
            cities={cities}
            {...(labels ? { labels } : {})}
            selected={selected?.slug ?? null}
            onPick={(city) => choose(city.name, city)}
            onOther={
              allowOther
                ? (text) => {
                    // "bangalore" typed in full is Bengaluru, not another city.
                    const known = cities.find((city) =>
                      [city.name, ...(city.aliases ?? [])].some(
                        (name) => name.toLowerCase() === text.toLowerCase(),
                      ),
                    );
                    choose(known?.name ?? text, known ?? null);
                  }
                : undefined
            }
          >
            {clearLabel ? (
              <button
                type="button"
                onClick={() => choose("", null)}
                className="min-h-11 w-fit cursor-pointer rounded-md font-semibold text-link underline underline-offset-4 focus-ring"
              >
                {clearLabel}
              </button>
            ) : null}
          </CityPicker>
        </SheetContent>
      </Sheet>
    </div>
  );
}
