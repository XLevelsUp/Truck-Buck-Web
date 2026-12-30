import { type KeyboardEvent, useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { cn } from "@truckbuck/ui/lib/utils";
import { cityMatches } from "@truckbuck/utils";

import { useConsoleApi } from "@/data/console-api-context";
import type { Place, ShipperContext } from "@/data/desk-api";
import { errorMessage } from "@/directory/directory-utils";
import { INPUT_CLASS } from "@/directory/form-bits";
import { useCities } from "@/hooks/use-cities";
import { useActiveMembership } from "@/tenant/tenant-context";

/** A stop picked on the desk: a place (for the price) and the address line (for the driver). */
export interface StopValue {
  place: Place;
  addressId: string | null;
  address: string;
}

interface Option {
  key: string;
  primary: string;
  secondary: string;
  saved: ShipperContext["addresses"][number] | null;
  placeId: string | null;
}

/** One autocomplete session per field, so Google bills the lookups as one search. */
function newSession(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;
}

/**
 * Place search for the booking desk: the shipper's saved addresses first,
 * then served cities (by any of their names), then places (Google through the fare-quote function, or the service-area
 * list when no key is set). Arrow keys move, Enter picks, Escape closes.
 */
export function PlaceField({
  id,
  label,
  value,
  onChange,
  savedAddresses = [],
  initialQuery = "",
  error,
}: {
  id: string;
  label: string;
  value: StopValue | null;
  onChange: (value: StopValue | null) => void;
  savedAddresses?: ShipperContext["addresses"];
  initialQuery?: string;
  error?: string | undefined;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const listId = useId();
  const cities = useCities();
  const [query, setQuery] = useState(value?.place.label ?? initialQuery);
  const [debounced, setDebounced] = useState(query);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [session, setSession] = useState(newSession);
  const [pickError, setPickError] = useState<string | null>(null);

  // Keep the box in step when the value is set from outside (Book again, a restored draft).
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    if (value) setQuery(value.place.label);
  }

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 200);
    return () => clearTimeout(timer);
  }, [query]);

  const term = debounced.trim();
  const searching = open && term.length >= 2 && term !== value?.place.label;
  const suggestions = useQuery({
    queryKey: [membership.clientAccountId, "places", session, term],
    queryFn: ({ signal }) =>
      api.placeSuggestions(membership.clientAccountId, term, session, signal),
    enabled: searching,
    staleTime: 60_000,
  });

  const lower = query.trim().toLowerCase();
  const saved: Option[] = open
    ? savedAddresses
        .filter(
          (a) =>
            !lower ||
            a.label.toLowerCase().includes(lower) ||
            a.address.toLowerCase().includes(lower) ||
            a.city.toLowerCase().includes(lower),
        )
        .slice(0, 4)
        .map((a) => ({
          key: `saved:${a.id}`,
          primary: `${a.label}: ${a.address}`,
          secondary: `Saved address · ${a.city}`,
          saved: a,
          placeId: a.placeId,
        }))
    : [];
  const served =
    open && lower && query !== value?.place.label
      ? cities
          .filter((c) => cityMatches(c, lower))
          .sort(
            (a, b) =>
              +b.name.toLowerCase().startsWith(lower) - +a.name.toLowerCase().startsWith(lower),
          )
          .slice(0, 6)
      : [];
  const main: Option[] = served.map((c) => ({
    key: `area:${c.slug}`,
    primary: c.name,
    secondary: c.state,
    saved: null,
    placeId: `area:${c.slug}`,
  }));
  // The place search also returns the cities themselves.
  const names = new Set(served.map((c) => c.name));
  const places = (suggestions.data ?? []).filter((s) => !names.has(s.primary));
  const found: Option[] = searching
    ? places.map((s) => ({
        key: s.placeId,
        primary: s.primary,
        secondary: s.secondary,
        saved: null,
        placeId: s.placeId,
      }))
    : [];
  const options = [...saved, ...main, ...found];
  const activeIndex = Math.min(active, Math.max(0, options.length - 1));

  async function pick(option: Option) {
    setOpen(false);
    setPickError(null);
    try {
      let next: StopValue;
      const s = option.saved;
      if (s && s.lat !== null && s.lng !== null) {
        next = {
          place: { placeId: s.placeId, label: s.address, city: s.city, lat: s.lat, lng: s.lng },
          addressId: s.id,
          address: s.address,
        };
      } else {
        // A saved address without coordinates is priced from its city.
        const place = await api.placeDetails(
          membership.clientAccountId,
          option.placeId ??
            `area:${(s?.city ?? option.primary).toLowerCase().replaceAll(" ", "-")}`,
          session,
        );
        next = { place, addressId: s?.id ?? null, address: s?.address ?? place.label };
      }
      setQuery(next.place.label);
      setSession(newSession());
      onChange(next);
    } catch (e) {
      setPickError(errorMessage(e));
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive(Math.min(options.length - 1, activeIndex + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(Math.max(0, activeIndex - 1));
    } else if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
      const option = options[activeIndex];
      if (open && option) {
        event.preventDefault();
        void pick(option);
      }
    } else if (event.key === "Escape" && open) {
      event.stopPropagation();
      setOpen(false);
    }
  }

  const message = error ?? pickError ?? (suggestions.isError ? suggestions.error.message : null);
  return (
    <div className="relative grid gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        role="combobox"
        aria-expanded={open && options.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          open && options[activeIndex] ? `${listId}-${activeIndex}` : undefined
        }
        aria-invalid={message ? true : undefined}
        autoComplete="off"
        className={INPUT_CLASS}
        placeholder="City, area or saved address"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
          if (value) onChange(null);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
      />
      {open && options.length > 0 ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={`${label} suggestions`}
          className="absolute top-full z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border bg-surface p-1 shadow-lg"
        >
          {options.map((option, index) => (
            <li
              key={option.key}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className={cn(
                "rounded cursor-pointer px-2 py-1 text-sm",
                index === activeIndex && "bg-primary-soft text-primary-soft-foreground",
              )}
              onMouseDown={(e) => {
                e.preventDefault();
                void pick(option);
              }}
            >
              <span className="block truncate font-medium">{option.primary}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {option.secondary}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {message ? (
        <p role="alert" className="text-sm text-danger">
          {message}
        </p>
      ) : value ? (
        <p className="text-xs text-muted-foreground">
          {value.place.city} · {value.place.lat.toFixed(3)}, {value.place.lng.toFixed(3)}
        </p>
      ) : null}
    </div>
  );
}
