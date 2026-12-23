import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { Field } from "@truckbuck/ui/field";
import { fieldControlVariants, Input } from "@truckbuck/ui/input";
import { PhoneInput } from "@truckbuck/ui/phone-input";
import { SegmentedControl } from "@truckbuck/ui/segmented-control";
import { normalizeIndianMobile } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import { Loading } from "@/app/gates";
import { PageTitle } from "@/app/layout";
import {
  type BookingInput,
  PAYMENT_OPTIONS,
  PICKUP_SLOTS,
  PortalError,
  type Price,
} from "@/lib/api";
import { istDate, PAYMENT_LABELS, rupees, SLOT_LABELS } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";

interface Form {
  from: string;
  to: string;
  truck: string;
  pickup_date: string;
  pickup_slot: BookingInput["pickup_slot"];
  pickup_address: string;
  drop_address: string;
  material: string;
  weight: string;
  payment_option: BookingInput["payment_option"];
  contact_name: string;
  contact_phone: string;
  drop_contact_name: string;
  drop_contact_phone: string;
  instructions: string;
}

type Errors = Partial<Record<keyof Form | "form", string>>;

const SLUG = /^[a-z0-9-]{2,60}$/;
const slugParam = (value: string | null) => (value && SLUG.test(value) ? value : "");

function initialForm(params: URLSearchParams): Form {
  const date = params.get("date") ?? "";
  return {
    from: slugParam(params.get("from")),
    to: slugParam(params.get("to")),
    truck: slugParam(params.get("truck")),
    // Today or later, at most 60 days ahead (the database checks the same).
    pickup_date:
      /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= istDate(0) && date <= istDate(60)
        ? date
        : istDate(1),
    pickup_slot: "morning",
    pickup_address: "",
    drop_address: "",
    material: "",
    weight: "",
    payment_option: "after_loading",
    contact_name: "",
    contact_phone: "",
    drop_contact_name: "",
    drop_contact_phone: "",
    instructions: "",
  };
}

function validate(form: Form, price: Price | undefined): Errors {
  const errors: Errors = {};
  if (!form.from) errors.from = "Choose the pickup city";
  if (!form.to) errors.to = "Choose the drop city";
  if (form.from && form.from === form.to) errors.to = "Choose a different drop city";
  if (!form.truck) errors.truck = "Choose a truck";
  if (!form.pickup_date || form.pickup_date < istDate(0) || form.pickup_date > istDate(60)) {
    errors.pickup_date = "Choose a date in the next 60 days";
  }
  if (form.pickup_address.trim().length < 5)
    errors.pickup_address = "Enter the full pickup address";
  if (form.drop_address.trim().length < 5) errors.drop_address = "Enter the full drop address";
  if (form.material.trim().length < 2) errors.material = "Say what goods you are sending";
  const weight = Number(form.weight);
  if (!form.weight || !Number.isFinite(weight) || weight <= 0 || weight > 60) {
    errors.weight = "Enter the weight in tonnes, e.g. 3.5";
  }
  if (form.contact_phone && !normalizeIndianMobile(form.contact_phone)) {
    errors.contact_phone = "Enter a 10-digit Indian mobile number";
  }
  if (form.drop_contact_phone && !normalizeIndianMobile(form.drop_contact_phone)) {
    errors.drop_contact_phone = "Enter a 10-digit Indian mobile number";
  }
  if (form.instructions.length > 500) errors.instructions = "Keep it under 500 characters";
  if (!errors.from && !errors.to && !errors.truck && !price) {
    errors.form = "Wait for the price to load, then book.";
  }
  return errors;
}

export function BookPage() {
  const api = usePortalApi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const again = params.get("again");
  const [form, setForm] = useState<Form>(() => initialForm(params));
  const [errors, setErrors] = useState<Errors>({});
  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const catalogue = useQuery({ queryKey: queryKeys.catalogue, queryFn: () => api.catalogue() });
  const previous = useQuery({
    queryKey: queryKeys.booking(again ?? ""),
    queryFn: () => api.booking(again ?? ""),
    enabled: Boolean(again),
  });

  // Book again: copy the trip, never the date (the customer picks a new one).
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  const b = previous.data;
  if (b && copiedFrom !== b.ref) {
    setCopiedFrom(b.ref);
    setForm((f) => ({
      ...f,
      from: b.from.slug ?? f.from,
      to: b.to.slug ?? f.to,
      truck: b.truck_type.slug ?? f.truck,
      pickup_address: b.pickup_address ?? "",
      drop_address: b.drop_address ?? "",
      material: b.material ?? "",
      weight: b.weight_tonnes === null ? "" : String(b.weight_tonnes),
      payment_option: b.payment_option ?? f.payment_option,
      contact_name: b.pickup_contact_name ?? "",
      contact_phone: b.pickup_contact_phone ?? "",
      drop_contact_name: b.drop_contact_name ?? "",
      drop_contact_phone: b.drop_contact_phone ?? "",
      instructions: b.instructions ?? "",
    }));
  }

  const route = { from: form.from, to: form.to, truck: form.truck };
  const routeReady = Boolean(route.from && route.to && route.truck && route.from !== route.to);
  const price = useQuery({
    queryKey: queryKeys.price(route.from, route.to, route.truck),
    queryFn: () => api.price(route),
    enabled: routeReady,
    staleTime: 5 * 60_000,
    retry: false,
  });

  const create = useMutation({
    mutationFn: () =>
      api.createBooking(route, {
        pickup_date: form.pickup_date,
        pickup_slot: form.pickup_slot,
        pickup_address: form.pickup_address.trim(),
        drop_address: form.drop_address.trim(),
        material: form.material.trim(),
        weight_tonnes: Number(form.weight),
        payment_option: form.payment_option,
        ...(form.contact_name.trim() ? { contact_name: form.contact_name.trim() } : {}),
        ...(form.contact_phone
          ? { contact_phone: normalizeIndianMobile(form.contact_phone) ?? "" }
          : {}),
        ...(form.drop_contact_name.trim()
          ? { drop_contact_name: form.drop_contact_name.trim() }
          : {}),
        ...(form.drop_contact_phone
          ? { drop_contact_phone: normalizeIndianMobile(form.drop_contact_phone) ?? "" }
          : {}),
        ...(form.instructions.trim() ? { instructions: form.instructions.trim() } : {}),
      }),
    onSuccess: async ({ ref }) => {
      await client.invalidateQueries({ queryKey: queryKeys.bookings });
      await navigate(`/bookings/${ref}?new=1`);
    },
    onError: (e) => {
      const field = e instanceof PortalError ? FIELD_FOR_CODE[e.code ?? ""] : undefined;
      setErrors(field ? { [field]: e.message } : { form: e.message });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found = validate(form, price.data);
    setErrors(found);
    if (Object.keys(found).length === 0) create.mutate();
  }

  if (catalogue.isPending || (again && previous.isPending)) return <Loading />;
  if (catalogue.isError) return <p role="alert">{catalogue.error.message}</p>;
  const { cities, trucks } = catalogue.data;
  const select = fieldControlVariants();

  return (
    <>
      <PageTitle title={again ? "Book this trip again" : "Book a truck"}>
        Tell us the trip. Your agent calls within 30 minutes to confirm it.
      </PageTitle>
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-6">
        <Card padding="lg">
          <h2 className="text-lg font-bold">Trip</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Pickup city" error={errors.from}>
              {(control) => (
                <select
                  {...control}
                  className={select}
                  value={form.from}
                  onChange={(e) => set("from", e.target.value)}
                >
                  <option value="">Choose a city</option>
                  {cities.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.name}, {c.state}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Drop city" error={errors.to}>
              {(control) => (
                <select
                  {...control}
                  className={select}
                  value={form.to}
                  onChange={(e) => set("to", e.target.value)}
                >
                  <option value="">Choose a city</option>
                  {cities.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.name}, {c.state}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Truck" error={errors.truck} className="md:col-span-2">
              {(control) => (
                <select
                  {...control}
                  className={select}
                  value={form.truck}
                  onChange={(e) => set("truck", e.target.value)}
                >
                  <option value="">Choose a truck</option>
                  {trucks.map((t) => (
                    <option key={t.slug} value={t.slug}>
                      {t.name}
                      {t.payload_tonnes ? ` · up to ${t.payload_tonnes} t` : ""}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <PriceSummary
            ready={routeReady}
            loading={price.isFetching}
            error={price.error}
            price={price.data}
          />
        </Card>

        <Card padding="lg">
          <h2 className="text-lg font-bold">Pickup</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Date" error={errors.pickup_date}>
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  min={istDate(0)}
                  max={istDate(60)}
                  value={form.pickup_date}
                  onChange={(e) => set("pickup_date", e.target.value)}
                />
              )}
            </Field>
            <Field label="Time">
              {(control) => (
                <select
                  {...control}
                  className={select}
                  value={form.pickup_slot}
                  onChange={(e) => set("pickup_slot", e.target.value as Form["pickup_slot"])}
                >
                  {PICKUP_SLOTS.map((slot) => (
                    <option key={slot} value={slot}>
                      {SLOT_LABELS[slot]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Pickup address" error={errors.pickup_address} className="md:col-span-2">
              {(control) => (
                <textarea
                  {...control}
                  className={`${select} min-h-20 py-2`}
                  value={form.pickup_address}
                  onChange={(e) => set("pickup_address", e.target.value)}
                  maxLength={300}
                  autoComplete="street-address"
                />
              )}
            </Field>
            <Field label="Contact at pickup" optional hint="Leave empty to use your name.">
              {(control) => (
                <Input
                  {...control}
                  value={form.contact_name}
                  onChange={(e) => set("contact_name", e.target.value)}
                  maxLength={120}
                />
              )}
            </Field>
            <Field
              label="Their mobile"
              optional
              hint="Leave empty to use your number."
              error={errors.contact_phone}
            >
              {(control) => (
                <PhoneInput
                  {...control}
                  value={form.contact_phone}
                  onValueChange={({ national }) => set("contact_phone", national)}
                />
              )}
            </Field>
          </div>
        </Card>

        <Card padding="lg">
          <h2 className="text-lg font-bold">Drop</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Drop address" error={errors.drop_address} className="md:col-span-2">
              {(control) => (
                <textarea
                  {...control}
                  className={`${select} min-h-20 py-2`}
                  value={form.drop_address}
                  onChange={(e) => set("drop_address", e.target.value)}
                  maxLength={300}
                />
              )}
            </Field>
            <Field label="Contact at drop" optional>
              {(control) => (
                <Input
                  {...control}
                  value={form.drop_contact_name}
                  onChange={(e) => set("drop_contact_name", e.target.value)}
                  maxLength={120}
                />
              )}
            </Field>
            <Field label="Their mobile" optional error={errors.drop_contact_phone}>
              {(control) => (
                <PhoneInput
                  {...control}
                  value={form.drop_contact_phone}
                  onValueChange={({ national }) => set("drop_contact_phone", national)}
                />
              )}
            </Field>
          </div>
        </Card>

        <Card padding="lg">
          <h2 className="text-lg font-bold">Goods and payment</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field
              label="What are you sending?"
              hint="For example: cotton bales, steel pipes"
              error={errors.material}
            >
              {(control) => (
                <Input
                  {...control}
                  value={form.material}
                  onChange={(e) => set("material", e.target.value)}
                  maxLength={120}
                />
              )}
            </Field>
            <Field label="Weight (tonnes)" error={errors.weight}>
              {(control) => (
                <Input
                  {...control}
                  value={form.weight}
                  onChange={(e) => set("weight", e.target.value.replace(/[^\d.]/g, ""))}
                  inputMode="decimal"
                  maxLength={5}
                />
              )}
            </Field>
            <fieldset className="grid gap-2 md:col-span-2">
              <legend className="mb-1 text-sm font-semibold">How will you pay?</legend>
              <SegmentedControl
                aria-label="How will you pay?"
                value={form.payment_option}
                onValueChange={(value) => set("payment_option", value as Form["payment_option"])}
                options={PAYMENT_OPTIONS.map((value) => ({ value, label: PAYMENT_LABELS[value] }))}
              />
            </fieldset>
            <Field
              label="Notes for the driver"
              optional
              error={errors.instructions}
              className="md:col-span-2"
            >
              {(control) => (
                <textarea
                  {...control}
                  className={`${select} min-h-16 py-2`}
                  value={form.instructions}
                  onChange={(e) => set("instructions", e.target.value)}
                  maxLength={500}
                />
              )}
            </Field>
          </div>
        </Card>

        {errors.form ? (
          <p className="font-medium text-danger" role="alert">
            {errors.form}
          </p>
        ) : null}
        <div className="grid gap-2">
          <Button type="submit" variant="cta" size="lg" loading={create.isPending} block>
            Request booking
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            Nothing is charged now. You can cancel free until your agent confirms.
          </p>
        </div>
      </form>
    </>
  );
}

const FIELD_FOR_CODE: Record<string, keyof Form> = {
  invalid_date: "pickup_date",
  invalid_slot: "pickup_date",
  invalid_address: "pickup_address",
  invalid_material: "material",
  invalid_weight: "weight",
  invalid_phone: "contact_phone",
  invalid_note: "instructions",
  invalid_truck: "truck",
  invalid_route: "to",
};

function PriceSummary({
  ready,
  loading,
  error,
  price,
}: {
  ready: boolean;
  loading: boolean;
  error: Error | null;
  price: Price | undefined;
}) {
  if (!ready) {
    return (
      <p className="text-sm text-muted-foreground">
        Choose both cities and a truck to see the price.
      </p>
    );
  }
  if (loading && !price)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Working out the price…
      </p>
    );
  if (error)
    return (
      <p role="alert" className="text-sm font-medium text-danger">
        {error.message}
      </p>
    );
  if (!price) return null;
  return (
    <div className="grid gap-2 rounded-lg bg-surface-muted p-4" data-testid="price">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xl font-bold">{rupees(price.rate_paise)}</span>
        <span className="text-sm text-muted-foreground">incl. {price.gst_pct}% GST</span>
        {price.is_sample ? <Badge variant="warning">Sample price</Badge> : null}
      </div>
      <p className="text-sm">
        Most trips cost {rupees(price.low_paise)} – {rupees(price.high_paise)}.{" "}
        {price.basis === "market"
          ? `Based on ${price.trip_count} recent trips on this route.`
          : "An estimate from our rate card for this distance."}{" "}
        About {Math.round(price.distance_km)} km, {price.transit_hours.min}–
        {price.transit_hours.max} hours on the road.
      </p>
      {price.is_sample ? (
        <p className="text-sm text-warning-soft-foreground">
          This is a sample price while we load our live rates. Your agent confirms the final price
          when they call.
        </p>
      ) : null}
      {price.includes.length ? (
        <p className="text-sm text-muted-foreground">
          Includes {price.includes.join(", ").toLowerCase()}.
        </p>
      ) : null}
    </div>
  );
}
