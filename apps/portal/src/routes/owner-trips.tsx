/**
 * The owner's trips: picking the truck and driver for an accepted load, the
 * LR and the signed LR, the POD, and the money for each trip. All of it from
 * portal_owner_trip, so an owner only ever reaches their own trips.
 */
import { type FormEvent, type ReactNode, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { EmptyState } from "@truckbuck/ui/empty-state";
import { Field } from "@truckbuck/ui/field";
import { fieldControlVariants, Input } from "@truckbuck/ui/input";
import { formatDateIST, formatDateTimeIST } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import { Loading } from "@/app/gates";
import { Notice, PageTitle } from "@/app/layout";
import type { OwnerTrip, OwnerTripDocument } from "@/lib/api";
import { amount, rupees } from "@/lib/format";
import {
  fileProblem,
  PAYABLE_KIND,
  PAYABLE_STATUS,
  routeText,
  TO_DO_TEXT,
  tripStatus,
  UPLOAD_TYPES,
} from "@/lib/owner-format";
import { queryKeys } from "@/lib/query-keys";

export function OwnerTripsPage() {
  const api = usePortalApi();
  const trips = useQuery({
    queryKey: queryKeys.ownerTrips,
    queryFn: () => api.ownerTrips(),
    refetchInterval: 60_000,
  });
  if (trips.isPending) return <Loading label="Loading your trips" />;
  if (trips.isError) return <p role="alert">{trips.error.message}</p>;
  return (
    <>
      <PageTitle title="My trips" />
      {trips.data.length === 0 ? (
        <EmptyState
          title="No trips yet"
          description="Loads you accept show here."
          action={
            <Button asChild variant="cta">
              <Link to="/loads">Find loads</Link>
            </Button>
          }
        />
      ) : (
        <ul className="grid gap-3">
          {trips.data.map((t) => (
            <li key={t.ref}>
              <Card padding="md" interactive>
                <div className="flex flex-wrap items-center gap-2">
                  <Link to={`/trips/${t.ref}`} className="font-bold text-link underline">
                    {routeText(t.from_city, t.to_city)}
                  </Link>
                  <Badge variant={t.status === "cancelled" ? "neutral" : "brand"}>
                    {tripStatus(t.status)}
                  </Badge>
                  {t.to_do ? <Badge variant="warning">{TO_DO_TEXT[t.to_do]}</Badge> : null}
                  {t.rate_paise !== null ? (
                    <span className="ml-auto font-semibold">{rupees(t.rate_paise)}</span>
                  ) : null}
                </div>
                <p className="text-sm text-muted-foreground">
                  {t.ref}
                  {t.pickup_from ? ` · pickup ${formatDateIST(t.pickup_from)}` : ""}
                  {t.vehicle_number ? ` · ${t.vehicle_number}` : ""}
                  {t.driver ? ` · ${t.driver}` : ""}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function useSetTrip(ref: string) {
  const client = useQueryClient();
  return (trip: OwnerTrip) => {
    client.setQueryData(queryKeys.ownerTrip(ref), trip);
    void client.invalidateQueries({ queryKey: queryKeys.ownerTrips });
    void client.invalidateQueries({ queryKey: queryKeys.fleet });
  };
}

export function OwnerTripPage() {
  const { ref = "" } = useParams();
  const api = usePortalApi();
  const trip = useQuery({
    queryKey: queryKeys.ownerTrip(ref),
    queryFn: () => api.ownerTrip(ref),
    refetchInterval: 60_000,
  });
  if (trip.isPending) return <Loading label="Loading the trip" />;
  if (trip.isError) return <Notice title="Trip not found">{trip.error.message}</Notice>;
  const t = trip.data;
  return (
    <>
      <PageTitle title={routeText(t.from_city, t.to_city)}>
        {t.ref} · {tripStatus(t.status)}
        {t.rate_paise !== null ? ` · ${rupees(t.rate_paise)}` : ""}
      </PageTitle>
      <div className="grid gap-4">
        {t.to_do ? (
          <Card variant="outline" padding="md" role="status">
            <p className="font-semibold">Next: {TO_DO_TEXT[t.to_do]}</p>
          </Card>
        ) : null}
        {t.assignable ? <AssignTruck trip={t} /> : null}
        <TripDetails trip={t} />
        <TripLr trip={t} />
        <TripPod trip={t} />
        <TripMoney trip={t} />
      </div>
    </>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Card padding="lg" className="grid gap-3" role="region" aria-labelledby={id}>
      <h2 id={id} className="text-lg font-bold">
        {title}
      </h2>
      {children}
    </Card>
  );
}

function AssignTruck({ trip }: { trip: OwnerTrip }) {
  const api = usePortalApi();
  const setTrip = useSetTrip(trip.ref);
  const options = trip.assignable!;
  const [truck, setTruck] = useState(options.trucks.find((k) => k.ok)?.id ?? "");
  const [driver, setDriver] = useState(options.drivers.find((d) => d.ok)?.id ?? "");
  const assign = useMutation({
    mutationFn: () => api.assignTrip(trip.ref, truck, driver),
    onSuccess: setTrip,
  });
  return (
    <Section id="trip-assign" title="Pick the truck and driver">
      {options.trucks.length === 0 ? (
        <p>
          You have no truck of this type.{" "}
          <Link to="/fleet" className="text-link underline">
            Add one
          </Link>
          .
        </p>
      ) : null}
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (truck && driver) assign.mutate();
        }}
      >
        <Field label="Truck">
          {(control) => (
            <select
              {...control}
              className={fieldControlVariants()}
              value={truck}
              onChange={(e) => setTruck(e.target.value)}
            >
              <option value="">Pick a truck</option>
              {options.trucks.map((k) => (
                <option key={k.id} value={k.id} disabled={!k.ok}>
                  {k.vehicle_number}
                  {k.reason ? ` (${k.reason})` : ""}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Driver">
          {(control) => (
            <select
              {...control}
              className={fieldControlVariants()}
              value={driver}
              onChange={(e) => setDriver(e.target.value)}
            >
              <option value="">Pick a driver</option>
              {options.drivers.map((d) => (
                <option key={d.id} value={d.id} disabled={!d.ok}>
                  {d.name}
                  {d.reason ? ` (${d.reason})` : ""}
                </option>
              ))}
            </select>
          )}
        </Field>
        {assign.isError ? (
          <p className="text-sm font-medium text-danger" role="alert">
            {assign.error.message}
          </p>
        ) : null}
        <Button type="submit" variant="cta" disabled={!truck || !driver} loading={assign.isPending}>
          Confirm truck and driver
        </Button>
      </form>
    </Section>
  );
}

const MILESTONES: [keyof OwnerTrip["milestones"], string][] = [
  ["assigned", "Truck assigned"],
  ["reached_pickup", "At pickup"],
  ["loaded", "Loaded"],
  ["reached_drop", "At drop"],
  ["unloaded", "Unloaded"],
];

function TripDetails({ trip }: { trip: OwnerTrip }) {
  return (
    <Section id="trip-details" title="Trip">
      <dl className="grid gap-x-6 gap-y-1 md:grid-cols-[auto_1fr]">
        <dt className="text-muted-foreground">Pickup</dt>
        <dd>
          {trip.pickup_address ?? trip.from_city ?? "—"}
          {trip.pickup_from ? `, ${formatDateTimeIST(trip.pickup_from)}` : ""}
        </dd>
        {trip.pickup_contact ? (
          <>
            <dt className="text-muted-foreground">Ask for</dt>
            <dd>{trip.pickup_contact}</dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">Drop</dt>
        <dd>{trip.drop_address ?? trip.to_city ?? "—"}</dd>
        <dt className="text-muted-foreground">Goods</dt>
        <dd>
          {trip.material ?? "—"}
          {trip.weight_tonnes ? `, ${trip.weight_tonnes} t` : ""}
          {trip.packages ? `, ${trip.packages} packages` : ""}
        </dd>
        {trip.vehicle_number ? (
          <>
            <dt className="text-muted-foreground">Truck</dt>
            <dd>
              {trip.vehicle_number}
              {trip.driver ? `, ${trip.driver}` : ""}
            </dd>
          </>
        ) : null}
        {trip.instructions ? (
          <>
            <dt className="text-muted-foreground">Notes</dt>
            <dd>{trip.instructions}</dd>
          </>
        ) : null}
      </dl>
      <ol className="grid gap-1" aria-label="Progress">
        {MILESTONES.map(([key, label]) => (
          <li key={key} className={trip.milestones[key] ? "" : "text-muted-foreground"}>
            {trip.milestones[key] ? "✓" : "○"} {label}
            {trip.milestones[key] ? ` · ${formatDateTimeIST(trip.milestones[key])}` : ""}
          </li>
        ))}
      </ol>
      {trip.last_location ? (
        <p className="text-sm text-muted-foreground">Last seen: {trip.last_location}</p>
      ) : null}
    </Section>
  );
}

function useOpen(ref: string) {
  const api = usePortalApi();
  const [fallback, setFallback] = useState<string | null>(null);
  const open = useMutation({
    mutationFn: (document: OwnerTripDocument) => api.ownerDocumentUrl(ref, document),
    onSuccess: (url) => {
      setFallback(url);
      window.open(url, "_blank", "noopener,noreferrer");
    },
  });
  return { open, fallback };
}

function TripLr({ trip }: { trip: OwnerTrip }) {
  const api = usePortalApi();
  const setTrip = useSetTrip(trip.ref);
  const { open, fallback } = useOpen(trip.ref);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: () => api.uploadSignedLr(trip.ref, file as File),
    onSuccess: (t) => {
      setFile(null);
      setTrip(t);
    },
    onError: (e) => setError(e.message),
  });
  const lr = trip.lr;

  function submit(event: FormEvent) {
    event.preventDefault();
    const problem = fileProblem(file);
    setError(problem);
    if (!problem) upload.mutate();
  }

  return (
    <Section id="trip-lr" title="Lorry receipt (LR)">
      {!lr ? (
        <p className="text-muted-foreground">We issue the LR when the truck is loaded.</p>
      ) : (
        <>
          <p>
            LR {lr.number}, issued {formatDateTimeIST(lr.issued_at)}.{" "}
            {lr.signed ? <Badge variant="success">Signed copy received</Badge> : null}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              loading={open.isPending}
              onClick={() => open.mutate({ kind: "lr_pdf" })}
            >
              Download LR
            </Button>
            {lr.signed ? (
              <Button variant="ghost" onClick={() => open.mutate({ kind: "lr_signed" })}>
                Open signed LR
              </Button>
            ) : null}
          </div>
          {trip.to_do === "signed_lr" ? (
            <form onSubmit={submit} noValidate className="grid gap-2">
              <Field
                label="Signed LR"
                hint="A photo or PDF of the LR signed at pickup, up to 10 MB."
              >
                {(control) => (
                  <input
                    {...control}
                    type="file"
                    accept={UPLOAD_TYPES.join(",")}
                    className="text-sm"
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  />
                )}
              </Field>
              {error ? (
                <p className="text-sm font-medium text-danger" role="alert">
                  {error}
                </p>
              ) : null}
              <div>
                <Button type="submit" variant="primary" loading={upload.isPending}>
                  Upload signed LR
                </Button>
              </div>
            </form>
          ) : null}
        </>
      )}
      {open.isError ? (
        <p className="text-sm font-medium text-danger" role="alert">
          {open.error.message}
        </p>
      ) : null}
      {fallback ? (
        <p className="text-sm">
          Did not open?{" "}
          <a className="text-link underline" href={fallback} target="_blank" rel="noreferrer">
            Open the file
          </a>
        </p>
      ) : null}
    </Section>
  );
}

const POD_STATUS: Record<string, string> = {
  pending: "Being checked",
  verified: "Checked",
  rejected: "Not accepted",
};

function TripPod({ trip }: { trip: OwnerTrip }) {
  const api = usePortalApi();
  const setTrip = useSetTrip(trip.ref);
  const { open } = useOpen(trip.ref);
  const [receivedBy, setReceivedBy] = useState("");
  const [packages, setPackages] = useState("");
  const [shortage, setShortage] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const submitPod = useMutation({
    mutationFn: () =>
      api.submitPod(trip.ref, {
        receivedBy: receivedBy.trim(),
        ...(packages ? { packagesReceived: Number(packages) } : {}),
        ...(shortage ? { shortageNotes: shortage.trim() } : {}),
        files,
      }),
    onSuccess: (t) => {
      setFiles([]);
      setTrip(t);
    },
    onError: (e) => setError(e.message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const problem =
      files.length === 0
        ? "Attach a photo or PDF of the signed POD"
        : files.length > 10
          ? "Attach up to 10 files"
          : (files.map(fileProblem).find(Boolean) ??
            (receivedBy.trim().length < 2 ? "Enter who received the load" : null));
    setError(problem);
    if (!problem) submitPod.mutate();
  }

  if (trip.pods.length === 0 && trip.to_do !== "pod") return null;
  return (
    <Section id="trip-pod" title="Proof of delivery (POD)">
      {trip.pods.map((p, index) => (
        <div key={index} className="rounded-md border border-border p-2 text-sm">
          <Badge
            variant={
              p.status === "rejected" ? "danger" : p.status === "verified" ? "success" : "info"
            }
          >
            {POD_STATUS[p.status] ?? p.status}
          </Badge>{" "}
          Received by {p.received_by ?? "—"}, sent {formatDateTimeIST(p.at)}
          {p.reason ? <span className="block text-danger">Why: {p.reason}</span> : null}
          <span className="mt-1 flex flex-wrap gap-2">
            {p.files.map((f) => (
              <Button
                key={f.id}
                size="sm"
                variant="ghost"
                onClick={() => open.mutate({ kind: "pod_file", id: f.id })}
              >
                Open {f.name ?? "file"}
              </Button>
            ))}
          </span>
        </div>
      ))}
      {trip.to_do === "pod" ? (
        <form onSubmit={submit} noValidate className="grid gap-3">
          <Field label="Received by" hint="Name of the person who signed for the goods.">
            {(control) => (
              <Input
                {...control}
                value={receivedBy}
                onChange={(e) => setReceivedBy(e.target.value)}
                maxLength={120}
              />
            )}
          </Field>
          <Field label="Packages received" optional>
            {(control) => (
              <Input
                {...control}
                inputMode="numeric"
                value={packages}
                onChange={(e) => setPackages(e.target.value.replace(/\D/g, ""))}
                maxLength={6}
              />
            )}
          </Field>
          <Field label="Shortage or damage" optional>
            {(control) => (
              <Input
                {...control}
                value={shortage}
                onChange={(e) => setShortage(e.target.value)}
                maxLength={500}
              />
            )}
          </Field>
          <Field
            label="POD photos or PDFs"
            hint="The signed delivery copy. Up to 10 files, 10 MB each."
          >
            {(control) => (
              <input
                {...control}
                type="file"
                multiple
                accept={UPLOAD_TYPES.join(",")}
                className="text-sm"
                onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
              />
            )}
          </Field>
          {error ? (
            <p className="text-sm font-medium text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <div>
            <Button type="submit" variant="cta" loading={submitPod.isPending}>
              Send POD
            </Button>
          </div>
        </form>
      ) : null}
    </Section>
  );
}

function TripMoney({ trip }: { trip: OwnerTrip }) {
  if (trip.money.length === 0) return null;
  return (
    <Section id="trip-money" title="Payments for this trip">
      <ul className="grid gap-2">
        {trip.money.map((m, index) => (
          <li key={index} className="flex flex-wrap gap-2">
            <span className="font-semibold">{PAYABLE_KIND[m.kind] ?? m.kind}</span>
            <span>{amount(m.amount_paise - m.deductions_paise)}</span>
            {m.deductions_paise ? (
              <span className="text-sm text-muted-foreground">
                after {amount(m.deductions_paise)} deducted
                {m.deduction_reason ? ` (${m.deduction_reason})` : ""}
              </span>
            ) : null}
            <Badge variant={m.status === "paid" ? "success" : "neutral"}>
              {PAYABLE_STATUS[m.status] ?? m.status}
            </Badge>
            {m.due_on && m.status !== "paid" ? (
              <span className="text-sm text-muted-foreground">due {formatDateIST(m.due_on)}</span>
            ) : null}
          </li>
        ))}
      </ul>
      <Link to="/earnings" className="text-link underline">
        All payments and UTRs
      </Link>
    </Section>
  );
}
