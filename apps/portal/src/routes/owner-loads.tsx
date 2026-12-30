/**
 * The load board: invitations from our team first, then open loads matched
 * to the owner's trucks and routes. Anyone signed up can look; accepting
 * needs verified papers. The rate shown is sent back on accept, so the owner
 * never takes a load at a rate they did not see, and the first acceptance
 * wins.
 */
import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { CityField } from "@truckbuck/ui/city-field";
import { EmptyState } from "@truckbuck/ui/empty-state";
import { Field } from "@truckbuck/ui/field";
import { fieldControlVariants, Input } from "@truckbuck/ui/input";
import { formatDateIST, formatDateTimeIST } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import { Loading } from "@/app/gates";
import { PageTitle } from "@/app/layout";
import { type Load, type LoadFilters, PortalError } from "@/lib/api";
import { rupees } from "@/lib/format";
import { MATCH_TEXT, ownerStatus, routeText } from "@/lib/owner-format";
import { queryKeys } from "@/lib/query-keys";
import { useCities } from "@/lib/use-cities";

const DECLINE_REASONS = ["No truck free that day", "Rate too low", "Route does not suit", "Other"];

export function LoadsPage() {
  const api = usePortalApi();
  const [draft, setDraft] = useState<LoadFilters>({});
  // Said here, not on the card: a load someone else took leaves the board.
  const [gone, setGone] = useState<string | null>(null);
  const [filters, setFilters] = useState<LoadFilters>({});
  const board = useQuery({
    queryKey: queryKeys.loads(filters),
    queryFn: () => api.loads(filters),
    refetchInterval: 60_000,
  });
  const cities = useCities();
  const catalogue = useQuery({ queryKey: queryKeys.catalogue, queryFn: () => api.catalogue() });

  function apply(event: FormEvent) {
    event.preventDefault();
    setFilters(Object.fromEntries(Object.entries(draft).filter(([, v]) => v)));
  }

  return (
    <>
      <PageTitle title="Find loads">
        Loads for your truck types, on your routes and near your home city. Rates are what we pay
        you for the trip.
      </PageTitle>
      {board.data && !board.data.verified ? (
        <Card variant="outline" padding="md" className="mb-4" role="status">
          <p className="font-semibold">{ownerStatus(board.data.status).label}</p>
          <p className="text-muted-foreground">
            You can look at loads now. To accept them, finish your{" "}
            <Link to="/papers" className="text-link underline">
              papers
            </Link>{" "}
            and we will check them.
          </p>
        </Card>
      ) : null}
      <Card padding="md" className="mb-4">
        <form
          onSubmit={apply}
          className="grid gap-3 md:grid-cols-5 md:items-end"
          aria-label="Filter loads"
        >
          <Field label="From">
            {(control) => (
              <CityField
                {...control}
                title="Loads from"
                cities={cities}
                allowOther
                clearLabel="Any city"
                placeholder="Any city"
                value={draft.from ?? ""}
                onValueChange={(name) => setDraft({ ...draft, from: name })}
              />
            )}
          </Field>
          <Field label="To">
            {(control) => (
              <CityField
                {...control}
                title="Loads to"
                cities={cities}
                allowOther
                clearLabel="Any city"
                placeholder="Any city"
                value={draft.to ?? ""}
                onValueChange={(name) => setDraft({ ...draft, to: name })}
              />
            )}
          </Field>
          <Field label="Truck type">
            {(control) => (
              <select
                {...control}
                className={fieldControlVariants()}
                value={draft.truck_type ?? ""}
                onChange={(e) => setDraft({ ...draft, truck_type: e.target.value })}
              >
                <option value="">Any of mine</option>
                {catalogue.data?.trucks
                  .filter((t) => board.data?.truck_types.includes(t.slug) ?? true)
                  .map((t) => (
                    <option key={t.slug} value={t.slug}>
                      {t.name}
                    </option>
                  ))}
              </select>
            )}
          </Field>
          <Field label="Pickup date">
            {(control) => (
              <Input
                {...control}
                type="date"
                value={draft.date ?? ""}
                onChange={(e) => setDraft({ ...draft, date: e.target.value })}
              />
            )}
          </Field>
          <Button type="submit" variant="secondary">
            Show loads
          </Button>
        </form>
      </Card>
      {board.isPending ? (
        <Loading label="Finding loads" />
      ) : board.isError ? (
        <p role="alert">{board.error.message}</p>
      ) : (
        <div className="grid gap-6">
          {gone ? (
            <p className="font-medium text-danger" role="alert">
              {gone}
            </p>
          ) : null}
          {board.data.invitations.length ? (
            <section aria-labelledby="loads-invited" className="grid gap-3">
              <h2 id="loads-invited" className="text-xl font-bold">
                Invitations for you
              </h2>
              {board.data.invitations.map((l) => (
                <LoadCard
                  key={l.ref}
                  load={l}
                  verified={board.data.verified}
                  onGone={setGone}
                  invited
                />
              ))}
            </section>
          ) : null}
          <section aria-labelledby="loads-open" className="grid gap-3">
            <h2 id="loads-open" className="text-xl font-bold">
              Open loads
            </h2>
            {board.data.loads.length === 0 ? (
              <EmptyState
                title="No loads match right now"
                description="New loads come in through the day. Check again later, or add more routes on your papers page."
              />
            ) : (
              board.data.loads.map((l) => (
                <LoadCard key={l.ref} load={l} verified={board.data.verified} onGone={setGone} />
              ))
            )}
          </section>
        </div>
      )}
    </>
  );
}

function LoadCard({
  load,
  verified,
  onGone,
  invited = false,
}: {
  load: Load;
  verified: boolean;
  onGone: (message: string) => void;
  invited?: boolean;
}) {
  const api = usePortalApi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const rate = load.invitation?.rate_paise ?? load.rate_paise;
  const route = routeText(load.from_city, load.to_city);

  const accept = useMutation({
    mutationFn: () => api.acceptLoad(load.ref, rate),
    onSuccess: async (trip) => {
      client.setQueryData(queryKeys.ownerTrip(trip.ref), trip);
      await client.invalidateQueries({ queryKey: queryKeys.ownerTrips });
      void client.invalidateQueries({ queryKey: ["loads"] });
      await navigate(`/trips/${trip.ref}`);
    },
    onError: (e) => {
      const code = e instanceof PortalError ? e.code : null;
      setConfirming(false);
      if (code === "already_taken" || code === "not_open")
        onGone(
          code === "already_taken"
            ? `Another truck owner took the load ${route} first.`
            : `The load ${route} is no longer on the board.`,
        );
      else
        setMessage(
          code === "rate_changed"
            ? "The rate for this load has changed. Check the new rate and accept again."
            : e.message,
        );
      if (code === "rate_changed" || code === "already_taken" || code === "not_open")
        void client.invalidateQueries({ queryKey: ["loads"] });
    },
  });
  const decline = useMutation({
    mutationFn: () => api.declineLoad(load.ref, reason),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["loads"] }),
    onError: (e) => setMessage(e.message),
  });

  return (
    <Card padding="lg" className="grid gap-3" role="region" aria-label={`Load ${route}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-bold">{route}</h3>
        <Badge variant={invited ? "accent" : load.match === "return_load" ? "success" : "brand"}>
          {MATCH_TEXT[load.match]}
        </Badge>
        <span className="ml-auto text-xl font-bold">{rupees(rate)}</span>
        {load.sample ? <Badge variant="warning">Sample rate</Badge> : null}
      </div>
      <p className="text-muted-foreground">
        {load.truck_type_name ?? load.truck_type}
        {load.pickup_from ? ` · pickup ${formatDateIST(load.pickup_from)}` : ""}
        {load.material ? ` · ${load.material}` : ""}
        {load.weight_tonnes ? ` · ${load.weight_tonnes} t` : ""}
      </p>
      {invited && load.invitation?.expires_at ? (
        <p className="text-sm">Answer by {formatDateTimeIST(load.invitation.expires_at)}</p>
      ) : null}
      {message ? (
        <p className="text-sm font-medium text-danger" role="alert">
          {message}
        </p>
      ) : null}
      {confirming ? (
        <div className="grid gap-2 rounded-md bg-surface-muted p-3">
          <p>
            Take this load for <strong>{rupees(rate)}</strong>? You will then pick the truck and
            driver.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="cta" loading={accept.isPending} onClick={() => accept.mutate()}>
              Yes, take the load
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Back
            </Button>
          </div>
        </div>
      ) : declining ? (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason) decline.mutate();
          }}
        >
          <Field label="Why are you saying no?">
            {(control) => (
              <select
                {...control}
                className={fieldControlVariants()}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              >
                <option value="">Pick one</option>
                {DECLINE_REASONS.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={!reason} loading={decline.isPending}>
              Say no
            </Button>
            <Button type="button" variant="ghost" onClick={() => setDeclining(false)}>
              Back
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="cta"
            disabled={!verified}
            onClick={() => {
              setMessage(null);
              setConfirming(true);
            }}
          >
            Accept load
          </Button>
          {invited ? (
            <Button variant="ghost" onClick={() => setDeclining(true)}>
              Say no
            </Button>
          ) : null}
          {!verified ? (
            <span className="self-center text-sm text-muted-foreground">
              Accepting opens once your papers are checked.
            </span>
          ) : null}
        </div>
      )}
    </Card>
  );
}
