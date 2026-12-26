/** The owner's trucks and drivers, each with its papers for the verification desk. */
import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { EmptyState } from "@truckbuck/ui/empty-state";
import { Field } from "@truckbuck/ui/field";
import { fieldControlVariants, Input } from "@truckbuck/ui/input";
import { formatDateIST } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import { Loading } from "@/app/gates";
import { PageTitle } from "@/app/layout";
import {
  DRIVER_PAPERS,
  type Fleet,
  type FleetDriver,
  type FleetTruck,
  TRUCK_PAPERS,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

import { PaperRow } from "./owner-papers";

const TRUCK_STATUS: Record<string, string> = {
  available: "Free",
  on_trip: "On a trip",
  maintenance: "In the workshop",
  inactive: "Not in use",
};

export function FleetPage() {
  const api = usePortalApi();
  const fleet = useQuery({ queryKey: queryKeys.fleet, queryFn: () => api.fleet() });
  if (fleet.isPending) return <Loading label="Loading your trucks" />;
  if (fleet.isError) return <p role="alert">{fleet.error.message}</p>;
  return (
    <>
      <PageTitle title="Trucks and drivers">
        Add each truck with its RC, insurance, permit and fitness, and each driver with their
        licence. A truck takes loads once its papers are approved and valid.
      </PageTitle>
      <div className="grid gap-6">
        <section aria-labelledby="fleet-trucks" className="grid gap-3">
          <h2 id="fleet-trucks" className="text-xl font-bold">
            Trucks
          </h2>
          {fleet.data.trucks.length === 0 ? (
            <EmptyState title="No trucks yet" description="Add your first truck below." />
          ) : (
            fleet.data.trucks.map((t) => <TruckCard key={t.id} truck={t} />)
          )}
          <AddTruck />
        </section>
        <section aria-labelledby="fleet-drivers" className="grid gap-3">
          <h2 id="fleet-drivers" className="text-xl font-bold">
            Drivers
          </h2>
          {fleet.data.drivers.length === 0 ? (
            <EmptyState title="No drivers yet" description="Add a driver below." />
          ) : (
            fleet.data.drivers.map((d) => <DriverCard key={d.id} driver={d} />)
          )}
          <AddDriver />
        </section>
      </div>
    </>
  );
}

function useSetFleet() {
  const client = useQueryClient();
  return (fleet: Fleet) => {
    client.setQueryData(queryKeys.fleet, fleet);
    void client.invalidateQueries({ queryKey: queryKeys.owner });
  };
}

function TruckCard({ truck }: { truck: FleetTruck }) {
  const api = usePortalApi();
  const setFleet = useSetFleet();
  const status = useMutation({
    mutationFn: (to: "available" | "maintenance" | "inactive") => api.setTruckStatus(truck.id, to),
    onSuccess: setFleet,
  });
  return (
    <Card
      padding="lg"
      className="grid gap-3"
      role="region"
      aria-label={`Truck ${truck.vehicle_number}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-bold">{truck.vehicle_number}</h3>
        <span className="text-muted-foreground">
          {truck.truck_type_name ?? truck.truck_type}
          {truck.capacity_tonnes ? ` · ${truck.capacity_tonnes} t` : ""}
        </span>
        <Badge variant={truck.status === "on_trip" ? "brand" : "neutral"}>
          {TRUCK_STATUS[truck.status] ?? truck.status}
        </Badge>
        {truck.ready_today ? (
          <Badge variant="success">Ready for loads</Badge>
        ) : (
          <Badge variant="warning">Papers needed</Badge>
        )}
      </div>
      {truck.status !== "on_trip" ? (
        <label className="grid max-w-xs gap-1 text-sm font-semibold">
          Truck is
          <select
            className={fieldControlVariants()}
            value={truck.status}
            disabled={status.isPending}
            onChange={(e) =>
              status.mutate(e.target.value as "available" | "maintenance" | "inactive")
            }
          >
            <option value="available">Free for loads</option>
            <option value="maintenance">In the workshop</option>
            <option value="inactive">Not in use</option>
          </select>
        </label>
      ) : null}
      {status.isError ? (
        <p className="text-sm font-medium text-danger" role="alert">
          {status.error.message}
        </p>
      ) : null}
      {TRUCK_PAPERS.map((doc) => (
        <PaperRow
          key={doc}
          ownerType="truck"
          ownerId={truck.id}
          docType={doc}
          paper={truck.papers[doc]}
          optional={doc === "puc"}
        />
      ))}
    </Card>
  );
}

function DriverCard({ driver }: { driver: FleetDriver }) {
  const api = usePortalApi();
  const setFleet = useSetFleet();
  const active = useMutation({
    mutationFn: (to: boolean) => api.setDriverActive(driver.id, to),
    onSuccess: setFleet,
  });
  const isActive = driver.status === "active";
  return (
    <Card padding="lg" className="grid gap-3" role="region" aria-label={`Driver ${driver.name}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-bold">{driver.name}</h3>
        <span className="text-muted-foreground">{driver.phone_masked}</span>
        <Badge variant={isActive ? "success" : "neutral"}>
          {isActive ? "Active" : "Not driving"}
        </Badge>
        {driver.licence_expiry ? (
          <span className="text-sm text-muted-foreground">
            Licence valid until {formatDateIST(driver.licence_expiry)}
          </span>
        ) : null}
        {driver.status !== "blocked" ? (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            loading={active.isPending}
            onClick={() => active.mutate(!isActive)}
          >
            {isActive ? "Mark not driving" : "Mark driving"}
          </Button>
        ) : null}
      </div>
      {active.isError ? (
        <p className="text-sm font-medium text-danger" role="alert">
          {active.error.message}
        </p>
      ) : null}
      {DRIVER_PAPERS.map((doc) => (
        <PaperRow
          key={doc}
          ownerType="driver"
          ownerId={driver.id}
          docType={doc}
          paper={driver.papers[doc]}
          optional={doc === "aadhaar"}
        />
      ))}
    </Card>
  );
}

function AddTruck() {
  const api = usePortalApi();
  const setFleet = useSetFleet();
  const catalogue = useQuery({ queryKey: queryKeys.catalogue, queryFn: () => api.catalogue() });
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState("");
  const [type, setType] = useState("");
  const [tonnes, setTonnes] = useState("");
  const [errors, setErrors] = useState<
    Partial<Record<"number" | "type" | "tonnes" | "form", string>>
  >({});
  const add = useMutation({
    mutationFn: () =>
      api.addTruck({
        vehicle_number: number,
        truck_type: type,
        ...(tonnes ? { capacity_tonnes: Number(tonnes) } : {}),
      }),
    onSuccess: (fleet) => {
      setFleet(fleet);
      setOpen(false);
      setNumber("");
      setTonnes("");
    },
    onError: (e) =>
      setErrors(
        "code" in e && (e.code === "invalid_vehicle_number" || e.code === "truck_taken")
          ? { number: e.message }
          : { form: e.message },
      ),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: typeof errors = {};
    if (number.replace(/[\s-]/g, "").length < 6)
      found.number = "Enter the vehicle number as on the RC";
    if (!type) found.type = "Pick the truck type";
    if (tonnes && !(Number(tonnes) > 0 && Number(tonnes) <= 60))
      found.tonnes = "Enter the capacity in tonnes";
    setErrors(found);
    if (Object.keys(found).length === 0) add.mutate();
  }

  if (!open)
    return (
      <div>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Add a truck
        </Button>
      </div>
    );
  return (
    <Card padding="lg">
      <form onSubmit={submit} noValidate className="grid gap-3" aria-label="Add a truck">
        <Field
          label="Vehicle number"
          hint="As on the RC, for example TN 38 AB 1234."
          error={errors.number}
        >
          {(control) => (
            <Input
              {...control}
              value={number}
              onChange={(e) => setNumber(e.target.value.toUpperCase())}
              maxLength={13}
              autoCapitalize="characters"
              autoComplete="off"
            />
          )}
        </Field>
        <Field label="Truck type" error={errors.type}>
          {(control) => (
            <select
              {...control}
              className={fieldControlVariants()}
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              <option value="">Pick one</option>
              {catalogue.data?.trucks.map((t) => (
                <option key={t.slug} value={t.slug}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Capacity in tonnes" optional error={errors.tonnes}>
          {(control) => (
            <Input
              {...control}
              inputMode="decimal"
              value={tonnes}
              onChange={(e) => setTonnes(e.target.value)}
              maxLength={5}
            />
          )}
        </Field>
        {errors.form ? (
          <p className="text-sm font-medium text-danger" role="alert">
            {errors.form}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" loading={add.isPending}>
            Save truck
          </Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Back
          </Button>
        </div>
      </form>
    </Card>
  );
}

function AddDriver() {
  const api = usePortalApi();
  const setFleet = useSetFleet();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [licence, setLicence] = useState("");
  const [errors, setErrors] = useState<Partial<Record<"name" | "phone" | "form", string>>>({});
  const add = useMutation({
    mutationFn: () =>
      api.addDriver({
        name: name.trim(),
        phone,
        ...(licence ? { licence_number: licence } : {}),
      }),
    onSuccess: (fleet) => {
      setFleet(fleet);
      setOpen(false);
      setName("");
      setPhone("");
      setLicence("");
    },
    onError: (e) =>
      setErrors(
        "code" in e && e.code === "invalid_phone" ? { phone: e.message } : { form: e.message },
      ),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: typeof errors = {};
    if (name.trim().length < 2) found.name = "Enter the driver's name";
    if (!/^[6-9]\d{9}$/.test(phone.replace(/\D/g, "").slice(-10)))
      found.phone = "Enter a 10-digit mobile number";
    setErrors(found);
    if (Object.keys(found).length === 0) add.mutate();
  }

  if (!open)
    return (
      <div>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Add a driver
        </Button>
      </div>
    );
  return (
    <Card padding="lg">
      <form onSubmit={submit} noValidate className="grid gap-3" aria-label="Add a driver">
        <Field label="Driver's name" error={errors.name}>
          {(control) => (
            <Input
              {...control}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
            />
          )}
        </Field>
        <Field label="Driver's mobile number" error={errors.phone}>
          {(control) => (
            <Input
              {...control}
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={14}
            />
          )}
        </Field>
        <Field label="Licence number" optional>
          {(control) => (
            <Input
              {...control}
              value={licence}
              onChange={(e) => setLicence(e.target.value.toUpperCase())}
              maxLength={20}
              autoCapitalize="characters"
            />
          )}
        </Field>
        {errors.form ? (
          <p className="text-sm font-medium text-danger" role="alert">
            {errors.form}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" loading={add.isPending}>
            Save driver
          </Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Back
          </Button>
        </div>
      </form>
    </Card>
  );
}
