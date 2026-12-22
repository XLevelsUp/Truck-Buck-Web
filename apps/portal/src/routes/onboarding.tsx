import { type FormEvent, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { Field } from "@truckbuck/ui/field";
import { Input } from "@truckbuck/ui/input";
import { SegmentedControl } from "@truckbuck/ui/segmented-control";
import { isValidGstin, normalizeGstin } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import { PageTitle } from "@/app/layout";
import { env } from "@/env";
import { safeNext } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";

/** Step 1 after the first sign-in: name, role and consent. */
export function WelcomePage() {
  const api = usePortalApi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [name, setName] = useState("");
  const [role, setRole] = useState<"shipper" | "transporter">("shipper");
  const [agreed, setAgreed] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; agreed?: string; form?: string }>({});

  const signUp = useMutation({
    mutationFn: () => api.signUp({ fullName: name.trim(), role }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: queryKeys.me });
      const next = safeNext(params.get("next"));
      await navigate(
        role === "shipper" ? `/company?next=${encodeURIComponent(next)}` : "/truck-owner",
        { replace: true },
      );
    },
    onError: (e) => setErrors({ form: e.message }),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: typeof errors = {};
    if (name.trim().length < 2) found.name = "Enter your full name";
    if (!agreed) found.agreed = "Tick the box to accept the terms and privacy notice";
    setErrors(found);
    if (Object.keys(found).length === 0) signUp.mutate();
  }

  return (
    <>
      <PageTitle title="Welcome to TruckBuck">Two quick questions and you can book.</PageTitle>
      <Card variant="raised" padding="lg" className="max-w-md">
        <form onSubmit={submit} noValidate className="grid gap-5">
          <Field label="Your name" error={errors.name}>
            {(control) => (
              <Input
                {...control}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                maxLength={120}
              />
            )}
          </Field>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-semibold">You are here to</legend>
            <SegmentedControl
              aria-label="You are here to"
              value={role}
              onValueChange={(value) => setRole(value as typeof role)}
              options={[
                { value: "shipper", label: "Book trucks" },
                { value: "transporter", label: "Find loads for my truck" },
              ]}
            />
          </fieldset>
          <div className="grid gap-1">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1 size-4"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
                aria-invalid={errors.agreed ? true : undefined}
              />
              <span>
                I accept the{" "}
                <a className="text-link underline" href={`${env.VITE_SITE_URL}/terms`}>
                  terms of service
                </a>{" "}
                and the{" "}
                <a className="text-link underline" href={`${env.VITE_SITE_URL}/privacy`}>
                  privacy notice
                </a>
                .
              </span>
            </label>
            {errors.agreed ? (
              <p className="text-sm font-medium text-danger" role="alert">
                {errors.agreed}
              </p>
            ) : null}
          </div>
          {errors.form ? (
            <p className="text-sm font-medium text-danger" role="alert">
              {errors.form}
            </p>
          ) : null}
          <Button type="submit" variant="cta" loading={signUp.isPending} block>
            Continue
          </Button>
        </form>
      </Card>
    </>
  );
}

/** Step 2 for shippers: the company the bookings are billed to. */
export function CompanyPage() {
  const api = usePortalApi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [company, setCompany] = useState("");
  const [city, setCity] = useState("");
  const [gstin, setGstin] = useState("");
  const [errors, setErrors] = useState<{
    company?: string;
    city?: string;
    gstin?: string;
    form?: string;
  }>({});

  const register = useMutation({
    mutationFn: () =>
      api.registerCompany({
        company: company.trim(),
        city: city.trim(),
        ...(gstin ? { gstin: normalizeGstin(gstin) } : {}),
      }),
    onSuccess: async (me) => {
      client.setQueryData(queryKeys.me, me);
      await navigate(safeNext(params.get("next")), { replace: true });
    },
    onError: (e) =>
      setErrors(
        "code" in e && e.code === "gstin_taken"
          ? { gstin: "This GSTIN already has an account with us. Call us to be added to it." }
          : { form: e.message },
      ),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: typeof errors = {};
    if (company.trim().length < 2) found.company = "Enter your company or trading name";
    if (city.trim().length < 2) found.city = "Enter your city";
    if (gstin && !isValidGstin(gstin))
      found.gstin = "That GSTIN is not valid. Check it, or leave it empty.";
    setErrors(found);
    if (Object.keys(found).length === 0) register.mutate();
  }

  return (
    <>
      <PageTitle title="Your business">
        Bookings and invoices go in this name. Individuals can use their own name.
      </PageTitle>
      <Card variant="raised" padding="lg" className="max-w-md">
        <form onSubmit={submit} noValidate className="grid gap-5">
          <Field label="Company or trading name" error={errors.company}>
            {(control) => (
              <Input
                {...control}
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                autoComplete="organization"
                maxLength={160}
              />
            )}
          </Field>
          <Field label="City" error={errors.city}>
            {(control) => (
              <Input
                {...control}
                value={city}
                onChange={(e) => setCity(e.target.value)}
                autoComplete="address-level2"
                maxLength={80}
              />
            )}
          </Field>
          <Field
            label="GSTIN"
            optional
            hint="Add it to claim input tax credit on our invoices."
            error={errors.gstin}
          >
            {(control) => (
              <Input
                {...control}
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                maxLength={15}
                autoCapitalize="characters"
              />
            )}
          </Field>
          {errors.form ? (
            <p className="text-sm font-medium text-danger" role="alert">
              {errors.form}
            </p>
          ) : null}
          <Button type="submit" variant="cta" loading={register.isPending} block>
            Save and continue
          </Button>
        </form>
      </Card>
    </>
  );
}

/** Truck owners sign in here too; their tools come in a later phase. */
export function TruckOwnerPage() {
  return (
    <>
      <PageTitle title="Thanks for joining">
        Load booking for truck owners is coming to this site soon. Until then, our team will call
        you with loads on your routes.
      </PageTitle>
      <Button asChild variant="secondary">
        <a href={`${env.VITE_SITE_URL}/find-load`}>See how finding loads works</a>
      </Button>
    </>
  );
}
