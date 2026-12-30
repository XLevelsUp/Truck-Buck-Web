/**
 * The owner's profile, the papers checklist, bank details and "send for
 * checking". Every paper lands on the console's verification desk; bank
 * details wait for finance. Loads can be seen meanwhile, not accepted.
 */
import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { CityField } from "@truckbuck/ui/city-field";
import { Field } from "@truckbuck/ui/field";
import { Input } from "@truckbuck/ui/input";
import { formatDateIST } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import { Loading } from "@/app/gates";
import { PageTitle } from "@/app/layout";
import { FilePicker } from "@/components/file-picker";
import type { DocType, Lane, Owner, OwnerPaper, PaperOwner } from "@/lib/api";
import {
  DATED_PAPERS,
  fileProblem,
  MISSING_TEXT,
  ownerStatus,
  PAPER_LABELS,
  PAPER_STATUS,
} from "@/lib/owner-format";
import { queryKeys } from "@/lib/query-keys";
import { useCities } from "@/lib/use-cities";

const statusVariant = (status: string) =>
  status === "active" ? "success" : status === "under_review" ? "info" : "warning";

export function OwnerPapersPage() {
  const api = usePortalApi();
  const owner = useQuery({ queryKey: queryKeys.owner, queryFn: () => api.owner() });
  if (owner.isPending) return <Loading label="Loading your papers" />;
  if (owner.isError) return <p role="alert">{owner.error.message}</p>;
  const o = owner.data;
  return (
    <>
      <PageTitle title="Papers and bank" />
      <div className="grid gap-4">
        <ReviewCard owner={o} />
        <BusinessCard owner={o} />
        <Card padding="lg" className="grid gap-3" role="region" aria-labelledby="owner-papers">
          <h2 id="owner-papers" className="text-lg font-bold">
            Your papers
          </h2>
          {(["pan", "bank_proof", "aadhaar", "gst"] as const).map((doc) => (
            <PaperRow
              key={doc}
              ownerType="transporter"
              ownerId={o.id}
              docType={doc}
              paper={o.papers[doc]}
              optional={doc === "aadhaar" || doc === "gst"}
            />
          ))}
        </Card>
        <BankCard owner={o} />
      </div>
    </>
  );
}

function ReviewCard({ owner }: { owner: Owner }) {
  const api = usePortalApi();
  const client = useQueryClient();
  const status = ownerStatus(owner.status);
  const send = useMutation({
    mutationFn: () => api.sendForReview(),
    onSuccess: async (o) => {
      client.setQueryData(queryKeys.owner, o);
      await client.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
  return (
    <Card
      variant="raised"
      padding="lg"
      className="grid gap-3"
      role="region"
      aria-labelledby="owner-review"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="owner-review" className="text-lg font-bold">
          {owner.name}
        </h2>
        <Badge variant={statusVariant(owner.status)}>{status.label}</Badge>
      </div>
      <p className="text-muted-foreground">{owner.status_reason ?? status.detail}</p>
      {owner.status === "documents_pending" ? (
        owner.missing.length ? (
          <div>
            <p className="font-semibold">Still needed before we can check your papers:</p>
            <ul className="list-disc pl-5">
              {owner.missing.map((m) => (
                <li key={m}>
                  {m === "truck" || m === "driver" ? (
                    <Link to="/fleet" className="text-link underline">
                      {MISSING_TEXT[m]}
                    </Link>
                  ) : (
                    MISSING_TEXT[m]
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p>Everything is in. Send your papers and we will check them.</p>
        )
      ) : null}
      {send.isError ? (
        <p className="text-sm font-medium text-danger" role="alert">
          {send.error.message}
        </p>
      ) : null}
      {owner.status === "documents_pending" ? (
        <Button
          variant="cta"
          disabled={!owner.can_send}
          loading={send.isPending}
          onClick={() => send.mutate()}
        >
          Send papers for checking
        </Button>
      ) : null}
      {owner.verified ? (
        <Button asChild variant="cta">
          <Link to="/loads">Find loads</Link>
        </Button>
      ) : null}
    </Card>
  );
}

function BusinessCard({ owner }: { owner: Owner }) {
  const api = usePortalApi();
  const client = useQueryClient();
  const catalogue = useQuery({ queryKey: queryKeys.catalogue, queryFn: () => api.catalogue() });
  const [editing, setEditing] = useState(false);
  const cities = useCities();
  const [city, setCity] = useState(owner.city ?? "");
  const [lanes, setLanes] = useState<Lane[]>(
    owner.lanes.length
      ? owner.lanes.map((l) => ({ from: l.from, to: l.to === "*" ? "" : l.to }))
      : [{ from: "", to: "" }],
  );
  const save = useMutation({
    mutationFn: () =>
      api.updateOwner({
        city: city.trim(),
        lanes: lanes
          .filter((l) => l.from.trim())
          .map((l) => ({ from: l.from.trim(), to: l.to.trim() || "*" })),
      }),
    onSuccess: (o) => {
      client.setQueryData(queryKeys.owner, o);
      void client.invalidateQueries({ queryKey: ["loads"] });
      setEditing(false);
    },
  });
  const typeName = (slug: string) =>
    catalogue.data?.trucks.find((t) => t.slug === slug)?.name ?? slug;

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }

  return (
    <Card padding="lg" className="grid gap-3" role="region" aria-labelledby="owner-business">
      <h2 id="owner-business" className="text-lg font-bold">
        Your business
      </h2>
      <dl className="grid gap-x-6 gap-y-1 md:grid-cols-[auto_1fr]">
        <dt className="text-muted-foreground">Owner</dt>
        <dd>{owner.owner_name ?? "—"}</dd>
        <dt className="text-muted-foreground">PAN</dt>
        <dd>{owner.pan_masked ?? "—"}</dd>
        <dt className="text-muted-foreground">Home city</dt>
        <dd>{owner.city ?? "—"}</dd>
        <dt className="text-muted-foreground">Truck types</dt>
        <dd>{owner.truck_types.map(typeName).join(", ") || "—"}</dd>
        <dt className="text-muted-foreground">Routes</dt>
        <dd>
          {owner.lanes.length
            ? owner.lanes.map((l) => `${l.from} → ${l.to === "*" ? "anywhere" : l.to}`).join("; ")
            : "—"}
        </dd>
      </dl>
      <p className="text-sm text-muted-foreground">To change the name or PAN, call us.</p>
      {editing ? (
        <form onSubmit={submit} noValidate className="grid gap-3">
          <Field label="Home city">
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
          {lanes.map((lane, index) => (
            <div key={index} className="grid gap-2 md:grid-cols-2">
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
                    onValueChange={(name) =>
                      setLanes((all) => all.map((l, i) => (i === index ? { ...l, from: name } : l)))
                    }
                  />
                )}
              </Field>
              <Field label={`Route ${index + 1} to`} hint="Empty for anywhere">
                {(control) => (
                  <CityField
                    {...control}
                    title="Route to"
                    cities={cities}
                    allowOther
                    clearLabel="Anywhere"
                    placeholder="Anywhere"
                    value={lane.to}
                    onValueChange={(name) =>
                      setLanes((all) => all.map((l, i) => (i === index ? { ...l, to: name } : l)))
                    }
                  />
                )}
              </Field>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {lanes.length < 10 ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => setLanes((all) => [...all, { from: "", to: "" }])}
              >
                Add a route
              </Button>
            ) : null}
            <Button type="submit" variant="primary" loading={save.isPending}>
              Save
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              Back
            </Button>
          </div>
          {save.isError ? (
            <p className="text-sm font-medium text-danger" role="alert">
              {save.error.message}
            </p>
          ) : null}
        </form>
      ) : (
        <div>
          <Button variant="secondary" onClick={() => setEditing(true)}>
            Change home city and routes
          </Button>
        </div>
      )}
    </Card>
  );
}

/**
 * One paper: its state on the verification desk and an upload. Dated papers
 * ask for the date they are valid until; the desk checks it against the file.
 */
export function PaperRow({
  ownerType,
  ownerId,
  docType,
  paper,
  optional = false,
}: {
  ownerType: PaperOwner;
  ownerId: string;
  docType: DocType;
  paper: OwnerPaper;
  optional?: boolean;
}) {
  const api = usePortalApi();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [expires, setExpires] = useState("");
  const [error, setError] = useState<string | null>(null);
  const dated = DATED_PAPERS.includes(docType);
  const label = PAPER_LABELS[docType];
  const upload = useMutation({
    mutationFn: () =>
      api.uploadPaper({
        ownerType,
        ownerId,
        docType,
        file: file as File,
        ...(expires ? { expiresOn: expires } : {}),
      }),
    onSuccess: async () => {
      setOpen(false);
      setFile(null);
      setExpires("");
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.owner }),
        client.invalidateQueries({ queryKey: queryKeys.fleet }),
      ]);
    },
    onError: (e) => setError(e.message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const problem =
      fileProblem(file) ?? (dated && !expires ? "Enter the date it is valid until" : null);
    setError(problem);
    if (!problem) upload.mutate();
  }

  const status = paper
    ? (PAPER_STATUS[paper.status] ?? { label: paper.status, variant: "neutral" as const })
    : null;
  const needsUpload =
    !paper || ["rejected", "reupload_requested", "expired"].includes(paper.status);

  return (
    <div className="grid gap-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{label}</span>
        {optional ? <span className="text-sm text-muted-foreground">(optional)</span> : null}
        {status ? <Badge variant={status.variant}>{status.label}</Badge> : <Badge>Not added</Badge>}
        {paper?.expires_on ? (
          <span className="text-sm text-muted-foreground">
            Valid until {formatDateIST(paper.expires_on)}
          </span>
        ) : null}
        {!open ? (
          <Button
            size="sm"
            variant={needsUpload ? "primary" : "ghost"}
            className="ml-auto"
            onClick={() => setOpen(true)}
            aria-label={`${needsUpload ? "Upload" : "Replace"} ${label}`}
          >
            {needsUpload ? "Upload" : "Replace"}
          </Button>
        ) : null}
      </div>
      {paper?.reason && needsUpload ? (
        <p className="text-sm text-danger">Why: {paper.reason}</p>
      ) : null}
      {open ? (
        <form onSubmit={submit} noValidate className="grid gap-3">
          <Field label={`File for ${label}`} hint="PDF or photo, up to 10 MB.">
            {(control) => (
              <FilePicker control={control} onFiles={(files) => setFile(files[0] ?? null)} />
            )}
          </Field>
          {dated ? (
            <Field label={`${label} valid until`}>
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  value={expires}
                  onChange={(e) => setExpires(e.target.value)}
                />
              )}
            </Field>
          ) : null}
          {error ? (
            <p className="text-sm font-medium text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" loading={upload.isPending}>
              Upload {label}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Back
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

function BankCard({ owner }: { owner: Owner }) {
  const api = usePortalApi();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [holder, setHolder] = useState("");
  const [account, setAccount] = useState("");
  const [confirm, setConfirm] = useState("");
  const [ifsc, setIfsc] = useState("");
  const [bankName, setBankName] = useState("");
  const [errors, setErrors] = useState<
    Partial<Record<"holder" | "account" | "confirm" | "ifsc" | "form", string>>
  >({});
  const save = useMutation({
    mutationFn: () =>
      api.setBank({
        holder: holder.trim(),
        accountNumber: account,
        ifsc,
        bankName: bankName.trim(),
      }),
    onSuccess: (o) => {
      client.setQueryData(queryKeys.owner, o);
      setEditing(false);
      setAccount("");
      setConfirm("");
    },
    onError: (e) => setErrors({ form: e.message }),
  });
  const bank = owner.bank;

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: typeof errors = {};
    if (holder.trim().length < 2) found.holder = "Enter the name on the account";
    if (!/^\d{9,18}$/.test(account)) found.account = "Enter the account number (9 to 18 digits)";
    else if (confirm !== account) found.confirm = "The two account numbers do not match";
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc))
      found.ifsc = "Enter the 11-character IFSC, for example SBIN0001234";
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate();
  }

  return (
    <Card padding="lg" className="grid gap-3" role="region" aria-labelledby="owner-bank">
      <h2 id="owner-bank" className="text-lg font-bold">
        Bank account for payments
      </h2>
      {bank ? (
        <div className="grid gap-1">
          <p>
            {bank.holder_name} · {bank.account_masked} · {bank.ifsc}
            {bank.bank_name ? ` · ${bank.bank_name}` : ""}
          </p>
          <p className="text-sm text-muted-foreground">
            {bank.status === "pending_approval"
              ? "Our finance team checks new bank details before the first payment."
              : bank.status === "active"
                ? "Payments go to this account."
                : `Not accepted${bank.reason ? `: ${bank.reason}` : ""}. Add the account again.`}
          </p>
        </div>
      ) : (
        <p className="text-muted-foreground">We pay advances and balances into this account.</p>
      )}
      {editing ? (
        <form onSubmit={submit} noValidate className="grid gap-3">
          <Field label="Name on the account" error={errors.holder}>
            {(control) => (
              <Input
                {...control}
                value={holder}
                onChange={(e) => setHolder(e.target.value)}
                maxLength={120}
              />
            )}
          </Field>
          <Field label="Account number" error={errors.account}>
            {(control) => (
              <Input
                {...control}
                inputMode="numeric"
                autoComplete="off"
                value={account}
                onChange={(e) => setAccount(e.target.value.replace(/\D/g, ""))}
                maxLength={18}
              />
            )}
          </Field>
          <Field label="Account number again" error={errors.confirm}>
            {(control) => (
              <Input
                {...control}
                inputMode="numeric"
                autoComplete="off"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ""))}
                maxLength={18}
              />
            )}
          </Field>
          <Field label="IFSC" error={errors.ifsc}>
            {(control) => (
              <Input
                {...control}
                value={ifsc}
                onChange={(e) => setIfsc(e.target.value.replace(/\s/g, "").toUpperCase())}
                maxLength={11}
                autoCapitalize="characters"
              />
            )}
          </Field>
          <Field label="Bank name" optional>
            {(control) => (
              <Input
                {...control}
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                maxLength={80}
              />
            )}
          </Field>
          {errors.form ? (
            <p className="text-sm font-medium text-danger" role="alert">
              {errors.form}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" loading={save.isPending}>
              Save bank account
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              Back
            </Button>
          </div>
        </form>
      ) : (
        <div>
          <Button variant={bank ? "secondary" : "primary"} onClick={() => setEditing(true)}>
            {bank ? "Change bank account" : "Add bank account"}
          </Button>
        </div>
      )}
    </Card>
  );
}
