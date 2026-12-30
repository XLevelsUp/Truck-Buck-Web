import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { CityField } from "@truckbuck/ui/city-field";
import { Field } from "@truckbuck/ui/field";
import { Input } from "@truckbuck/ui/input";

import { usePortalApi } from "@/app/api-context";
import { Loading } from "@/app/gates";
import { PageTitle } from "@/app/layout";
import type { Lane, Me } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { useCities } from "@/lib/use-cities";

const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const MAX_LANES = 10;

/** Truck owners: register the business, or join the record our team already has. */
export function OwnerJoinPage() {
  const api = usePortalApi();
  const me = useQuery({ queryKey: queryKeys.me, queryFn: () => api.me() });
  if (me.isPending) return <Loading />;
  const grant = me.data?.owner_grant;
  return grant ? <JoinGrant id={grant.id} name={grant.name} /> : <RegisterOwner />;
}

/** Once registered, the sign-in gate moves the owner on: to papers, or to loads if verified. */
function useDone() {
  const client = useQueryClient();
  return (me: Me) => {
    client.setQueryData(queryKeys.me, me);
  };
}

function JoinGrant({ id, name }: { id: string; name: string }) {
  const api = usePortalApi();
  const done = useDone();
  const join = useMutation({ mutationFn: () => api.joinOwner(id), onSuccess: done });
  return (
    <>
      <PageTitle title="Your trucks are already with us">
        Our team set up access for this number. Join to see loads and your trips.
      </PageTitle>
      <Card variant="raised" padding="lg" className="grid max-w-md gap-4">
        <p>
          <span className="text-muted-foreground">Truck owner</span>
          <br />
          <span className="text-lg font-bold">{name}</span>
        </p>
        {join.isError ? (
          <p className="text-sm font-medium text-danger" role="alert">
            {join.error.message}
          </p>
        ) : null}
        <Button variant="cta" loading={join.isPending} onClick={() => join.mutate()}>
          Join {name}
        </Button>
        <p className="text-sm text-muted-foreground">
          Not your business? Call us and we will fix it.
        </p>
      </Card>
    </>
  );
}

type Errors = Partial<Record<"name" | "owner" | "pan" | "city" | "types" | "form", string>>;

function RegisterOwner() {
  const api = usePortalApi();
  const client = useQueryClient();
  const done = useDone();
  const catalogue = useQuery({ queryKey: queryKeys.catalogue, queryFn: () => api.catalogue() });
  const [name, setName] = useState("");
  const [owner, setOwner] = useState("");
  const [pan, setPan] = useState("");
  const cities = useCities();
  const [city, setCity] = useState("");
  const [types, setTypes] = useState<string[]>([]);
  const [lanes, setLanes] = useState<Lane[]>([{ from: "", to: "" }]);
  const [referral, setReferral] = useState("");
  const [errors, setErrors] = useState<Errors>({});

  const register = useMutation({
    mutationFn: async () => {
      // A customer's number starts running its own trucks too.
      const me = await client.ensureQueryData({ queryKey: queryKeys.me, queryFn: () => api.me() });
      if (!me.profile?.roles.includes("transporter")) await api.addRole("transporter");
      return api.registerOwner({
        name: name.trim(),
        owner_name: owner.trim(),
        pan,
        city: city.trim(),
        truck_types: types,
        lanes: lanes
          .filter((l) => l.from.trim())
          .map((l) => ({ from: l.from.trim(), to: l.to.trim() || "*" })),
        ...(referral.trim() ? { referral_code: referral.trim() } : {}),
      });
    },
    onSuccess: done,
    onError: (e) => {
      const code = "code" in e ? e.code : null;
      setErrors(
        code === "invalid_pan" || code === "pan_taken"
          ? { pan: e.message }
          : code === "invalid_name"
            ? { name: e.message }
            : { form: e.message },
      );
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: Errors = {};
    if (name.trim().length < 2) found.name = "Enter your company or trading name";
    if (owner.trim().length < 2) found.owner = "Enter the owner's name";
    if (!PAN.test(pan)) found.pan = "Enter the 10-character PAN, for example ABCDE1234F";
    if (city.trim().length < 2) found.city = "Enter your home city";
    if (types.length === 0) found.types = "Pick at least one truck type";
    setErrors(found);
    if (Object.keys(found).length === 0) register.mutate();
  }

  const setLane = (index: number, part: keyof Lane, value: string) =>
    setLanes((all) => all.map((l, i) => (i === index ? { ...l, [part]: value } : l)));

  return (
    <>
      <PageTitle title="Find loads for your trucks">
        Tell us about your business. You can look at loads straight away; you can accept them once
        we have checked your papers.
      </PageTitle>
      <Card variant="raised" padding="lg" className="max-w-xl">
        <form onSubmit={submit} noValidate className="grid gap-5">
          <Field label="Company or trading name" error={errors.name}>
            {(control) => (
              <Input
                {...control}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="organization"
                maxLength={160}
              />
            )}
          </Field>
          <Field label="Owner's name" error={errors.owner}>
            {(control) => (
              <Input
                {...control}
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                autoComplete="name"
                maxLength={120}
              />
            )}
          </Field>
          <Field label="PAN" hint="Of the business, or the owner's own." error={errors.pan}>
            {(control) => (
              <Input
                {...control}
                value={pan}
                onChange={(e) => setPan(e.target.value.replace(/\s/g, "").toUpperCase())}
                maxLength={10}
                autoCapitalize="characters"
                autoComplete="off"
              />
            )}
          </Field>
          <Field label="Home city" hint="Where your trucks usually stand." error={errors.city}>
            {(control) => (
              <CityField
                {...control}
                title="Home city"
                cities={cities}
                allowOther
                value={city}
                onValueChange={setCity}
              />
            )}
          </Field>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-semibold">Truck types you run</legend>
            {catalogue.data?.trucks.map((t) => (
              <label key={t.slug} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={types.includes(t.slug)}
                  onChange={(e) =>
                    setTypes((all) =>
                      e.target.checked ? [...all, t.slug] : all.filter((s) => s !== t.slug),
                    )
                  }
                />
                {t.name}
              </label>
            )) ?? <Loading label="Loading truck types" />}
            {errors.types ? (
              <p className="text-sm font-medium text-danger" role="alert">
                {errors.types}
              </p>
            ) : null}
          </fieldset>
          <fieldset className="grid gap-3">
            <legend className="mb-1 text-sm font-semibold">
              Routes you run <span className="font-normal text-muted-foreground">(optional)</span>
            </legend>
            <p className="text-sm text-muted-foreground">
              We show loads on these routes first. Leave “To” empty for any destination.
            </p>
            {lanes.map((lane, index) => (
              <div key={index} className="grid gap-2 md:grid-cols-[1fr_1fr_auto] md:items-end">
                <Field label={`Route ${index + 1} from`}>
                  {(control) => (
                    <CityField
                      {...control}
                      title="Route from"
                      cities={cities}
                      allowOther
                      clearLabel="No route"
                      placeholder="No route"
                      value={lane.from}
                      onValueChange={(name) => setLane(index, "from", name)}
                    />
                  )}
                </Field>
                <Field label={`Route ${index + 1} to`}>
                  {(control) => (
                    <CityField
                      {...control}
                      title="Route to"
                      cities={cities}
                      allowOther
                      clearLabel="Anywhere"
                      placeholder="Anywhere"
                      value={lane.to}
                      onValueChange={(name) => setLane(index, "to", name)}
                    />
                  )}
                </Field>
                {lanes.length > 1 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setLanes((all) => all.filter((_, i) => i !== index))}
                  >
                    Remove route {index + 1}
                  </Button>
                ) : null}
              </div>
            ))}
            {lanes.length < MAX_LANES ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => setLanes((all) => [...all, { from: "", to: "" }])}
              >
                Add a route
              </Button>
            ) : null}
          </fieldset>
          <Field
            label="Referral code"
            optional
            hint="If someone told you about Truck Buck, type their code."
          >
            {(control) => (
              <Input
                {...control}
                value={referral}
                onChange={(e) => setReferral(e.target.value)}
                maxLength={40}
                autoComplete="off"
              />
            )}
          </Field>
          {errors.form ? (
            <p className="text-sm font-medium text-danger" role="alert">
              {errors.form}
            </p>
          ) : null}
          <Button type="submit" variant="cta" loading={register.isPending} block>
            Register and continue
          </Button>
        </form>
      </Card>
    </>
  );
}
