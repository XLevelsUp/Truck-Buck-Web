/**
 * The booking page's trip sections: where the truck is, the papers (LR, POD,
 * e-way bill), help requests and cancelling with the charge shown first. All
 * of it comes from portal_trip, so a customer only ever sees their own trip
 * and never a cost, margin or transporter detail.
 */
import { type FormEvent, type ReactNode, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { Field } from "@truckbuck/ui/field";
import { fieldControlVariants, Input } from "@truckbuck/ui/input";
import { formatDateIST, formatDateTimeIST } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import {
  type Booking,
  HELP_TOPICS,
  type HelpTopic,
  PortalError,
  type Trip,
  type TripDocument,
} from "@/lib/api";
import { rupees } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";

const HELP_LABELS: Record<HelpTopic, string> = {
  delivery: "Delivery or delay",
  pod: "Proof of delivery",
  payment: "Payment or invoice",
};

const POD_LABELS: Record<string, string> = {
  pending: "Being collected",
  collected: "Collected",
  submitted: "Collected",
  verified: "Checked",
  rejected: "Being collected again",
};

const when = (value: string | null) => (value ? formatDateTimeIST(value) : null);

/** Keeps the trip cache in step after a change. */
function useSetTrip(ref: string) {
  const client = useQueryClient();
  return (trip: Trip) => client.setQueryData(queryKeys.trip(ref), trip);
}

/** Opens a paper in a new tab; the link lasts 10 minutes, so it is fetched on click. */
function useOpenDocument(ref: string) {
  const api = usePortalApi();
  const [fallback, setFallback] = useState<string | null>(null);
  const open = useMutation({
    mutationFn: (document: TripDocument) => api.documentUrl(ref, document),
    onSuccess: (url) => {
      setFallback(url);
      window.open(url, "_blank", "noopener,noreferrer");
    },
  });
  return { open, fallback };
}

export function TripProgress({ booking, trip }: { booking: Booking; trip: Trip }) {
  const t = trip.trip;
  if (!t) return null;
  const steps: [string, string | null][] = [
    ["Truck assigned", t.assigned_at],
    ["Reached pickup", t.reached_pickup_at],
    ["Loaded", t.loaded_at],
    ["Reached drop", t.reached_drop_at],
    ["Delivered", t.unloaded_at],
  ];
  return (
    <Card padding="lg" aria-labelledby="trip-progress">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="trip-progress" className="text-lg font-bold">
          Where is my truck?
        </h2>
        {t.delayed ? <Badge variant="danger">Running late</Badge> : null}
      </div>
      {t.delayed ? (
        <p>This trip is running behind plan. Your agent is on it and will update you.</p>
      ) : null}
      {t.last_location_text ? (
        <p>
          Last seen: <strong>{t.last_location_text}</strong>
          {t.last_update_at ? `, ${when(t.last_update_at)}` : ""}
        </p>
      ) : null}
      {t.eta ? (
        <p>
          Expected at drop: <strong>{when(t.eta)}</strong>
        </p>
      ) : null}
      {!booking.truck_check && t.vehicle_number ? (
        <p>
          Truck <strong>{t.vehicle_number}</strong>
          {t.driver ? `, driven by ${t.driver}` : ""}
        </p>
      ) : null}
      <ol className="grid gap-2 md:grid-cols-5" aria-label="Trip milestones">
        {steps.map(([label, at]) => (
          <li
            key={label}
            className={`rounded-md border p-2 text-sm ${at ? "border-brand" : "border-border text-muted-foreground"}`}
          >
            <span className="block font-medium">{label}</span>
            <span>{at ? when(at) : "Not yet"}</span>
          </li>
        ))}
      </ol>
      {t.crossings.length ? (
        <div className="grid gap-1">
          <h3 className="font-bold">Toll crossings</h3>
          <ol className="grid gap-1 text-sm" aria-label="Toll crossings">
            {t.crossings.map((c) => (
              <li key={`${c.plaza} ${c.at}`}>
                {c.plaza}, <span className="text-muted-foreground">{when(c.at)}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {t.halting.charge_paise ? (
        <p className="text-sm">
          Waiting charge so far: <strong>{rupees(t.halting.charge_paise)}</strong> for{" "}
          {t.halting.days} {t.halting.days === 1 ? "day" : "days"} beyond the free time.{" "}
          {t.halting.sample ? <Badge variant="warning">Sample charge</Badge> : null}
        </p>
      ) : null}
      <ShareTracking refCode={trip.ref} />
    </Card>
  );
}

function ShareTracking({ refCode }: { refCode: string }) {
  const api = usePortalApi();
  const [copied, setCopied] = useState(false);
  const share = useMutation({ mutationFn: () => api.shareLink(refCode) });
  if (!share.data) {
    return (
      <div className="grid gap-1">
        <div>
          <Button
            variant="secondary"
            size="sm"
            loading={share.isPending}
            onClick={() => share.mutate()}
          >
            Share tracking link
          </Button>
        </div>
        {share.error ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {share.error.message}
          </p>
        ) : null}
      </div>
    );
  }
  const { url, expires_at } = share.data;
  return (
    <div className="grid gap-2">
      <Field
        label="Tracking link"
        hint={`Anyone with this link can follow the truck until ${formatDateIST(expires_at)}.`}
      >
        {(control) => (
          <Input {...control} readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            void navigator.clipboard?.writeText(url).then(() => setCopied(true));
          }}
        >
          {copied ? "Copied" : "Copy link"}
        </Button>
        <Button asChild size="sm" variant="ghost">
          <a
            href={`https://wa.me/?text=${encodeURIComponent(`Track my TruckBuck trip: ${url}`)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Send on WhatsApp
          </a>
        </Button>
      </div>
    </div>
  );
}

function Paper({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid gap-2 border-t border-border pt-4 first-of-type:border-0 first-of-type:pt-0">
      <h3 className="font-bold">{title}</h3>
      {children}
    </div>
  );
}

export function TripPapers({ trip }: { trip: Trip }) {
  const { open, fallback } = useOpenDocument(trip.ref);
  const button = (label: string, document: TripDocument) => (
    <Button
      size="sm"
      variant="secondary"
      loading={open.isPending && open.variables === document}
      onClick={() => open.mutate(document)}
    >
      {label}
    </Button>
  );
  return (
    <Card padding="lg" aria-labelledby="trip-papers">
      <h2 id="trip-papers" className="text-lg font-bold">
        Papers
      </h2>
      <Paper title="Lorry receipt (LR)">
        {trip.lr ? (
          <>
            <p>
              LR <strong>{trip.lr.number}</strong>, issued {when(trip.lr.issued_at)}
            </p>
            <div className="flex flex-wrap gap-2">
              {button("Download LR", { kind: "lr_pdf" })}
              {trip.lr.signed ? button("Signed copy", { kind: "lr_signed" }) : null}
            </div>
          </>
        ) : (
          <p className="text-muted-foreground">The LR is issued when your goods are loaded.</p>
        )}
      </Paper>
      <Paper title="Proof of delivery (POD)">
        {trip.pod ? (
          <>
            <p>
              {POD_LABELS[trip.pod.status] ?? "Collected"}
              {trip.pod.received_by ? `. Received by ${trip.pod.received_by}` : ""}
              {trip.pod.received_at ? `, ${when(trip.pod.received_at)}` : ""}
            </p>
            {trip.pod.files.length ? (
              <div className="flex flex-wrap gap-2">
                {trip.pod.files.map((file, index) => (
                  <span key={file.id}>
                    {button(`POD ${index + 1}`, { kind: "pod_file", id: file.id })}
                  </span>
                ))}
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-muted-foreground">Shown here once your goods are delivered.</p>
        )}
      </Paper>
      <EwayBill trip={trip} openFile={() => open.mutate({ kind: "eway_bill" })} />
      {open.error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {open.error.message}
        </p>
      ) : fallback ? (
        <p className="text-sm text-muted-foreground">
          Did it not open?{" "}
          <a
            className="text-link underline"
            href={fallback}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open the file
          </a>{" "}
          (link works for 10 minutes).
        </p>
      ) : null}
    </Card>
  );
}

const EWAY_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const MAX_EWAY_BYTES = 5 * 1024 * 1024;

function EwayBill({ trip, openFile }: { trip: Trip; openFile: () => void }) {
  const api = usePortalApi();
  const setTrip = useSetTrip(trip.ref);
  const e = trip.eway_bill;
  const [editing, setEditing] = useState(false);
  const [number, setNumber] = useState(e.number ?? "");
  const [validUntil, setValidUntil] = useState(e.valid_until ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () =>
      api.saveEwayBill(trip.ref, {
        number,
        ...(validUntil ? { validUntil } : {}),
        ...(file ? { file } : {}),
      }),
    onSuccess: (next) => {
      setTrip(next);
      setEditing(false);
      setFile(null);
    },
    onError: (err) => setError(err.message),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!/^\d{12}$/.test(number.replace(/\s/g, ""))) {
      setError("Enter the 12-digit e-way bill number");
      return;
    }
    if (file && !EWAY_FILE_TYPES.includes(file.type)) {
      setError("Upload a PDF or a photo");
      return;
    }
    if (file && file.size > MAX_EWAY_BYTES) {
      setError("The file is over 5 MB. Upload a smaller copy.");
      return;
    }
    save.mutate();
  };

  return (
    <Paper title="E-way bill">
      {e.number ? (
        <p>
          <strong>{e.number}</strong>
          {e.valid_until ? `, valid until ${formatDateIST(e.valid_until)}` : ""}
          {e.sample ? (
            <span className="block text-sm font-semibold">
              Sample for testing. Not valid on the road.
            </span>
          ) : null}
        </p>
      ) : (
        <p className="text-muted-foreground">
          Goods worth more than ₹50,000 need an e-way bill. Add it here and it goes on the LR.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {e.has_file ? (
          <Button size="sm" variant="secondary" onClick={openFile}>
            Open e-way bill
          </Button>
        ) : null}
        {e.can_edit && !editing ? (
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
            {e.number ? "Change e-way bill" : "Add e-way bill"}
          </Button>
        ) : null}
      </div>
      {editing ? (
        <form noValidate className="grid gap-3" onSubmit={submit}>
          <Field label="E-way bill number" error={error}>
            {(control) => (
              <Input
                {...control}
                inputMode="numeric"
                autoComplete="off"
                value={number}
                onChange={(ev) => setNumber(ev.target.value)}
                maxLength={14}
              />
            )}
          </Field>
          <Field label="Valid until" hint="Optional">
            {(control) => (
              <Input
                {...control}
                type="date"
                value={validUntil}
                onChange={(ev) => setValidUntil(ev.target.value)}
              />
            )}
          </Field>
          <Field label="Copy of the e-way bill" hint="Optional. PDF or photo, up to 5 MB.">
            {(control) => (
              <input
                {...control}
                type="file"
                accept={EWAY_FILE_TYPES.join(",")}
                className="text-sm"
                onChange={(ev) => setFile(ev.target.files?.[0] ?? null)}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" loading={save.isPending}>
              Save e-way bill
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              Back
            </Button>
          </div>
        </form>
      ) : null}
    </Paper>
  );
}

export function TripHelp({ trip }: { trip: Trip }) {
  const api = usePortalApi();
  const setTrip = useSetTrip(trip.ref);
  const [topic, setTopic] = useState<HelpTopic | "">("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const ask = useMutation({
    mutationFn: () => api.openHelp(trip.ref, topic as HelpTopic, message.trim()),
    onSuccess: (ticket) => {
      setTrip({ ...trip, help: [ticket, ...trip.help] });
      setSent(ticket.ref);
      setTopic("");
      setMessage("");
    },
    onError: (err) => setError(err.message),
  });
  const open = trip.help.filter((h) => !["resolved", "closed"].includes(h.status));
  return (
    <Card padding="lg" aria-labelledby="trip-help">
      <h2 id="trip-help" className="text-lg font-bold">
        Need help with this trip?
      </h2>
      {trip.help.length ? (
        <ul className="grid gap-2" aria-label="Your requests">
          {trip.help.map((h) => (
            <li key={h.ref} className="rounded-md border border-border p-2 text-sm">
              <span className="font-medium">
                {HELP_LABELS[h.topic as HelpTopic] ?? "Request"} · {h.ref}
              </span>
              <br />
              {["resolved", "closed"].includes(h.status)
                ? "Answered and closed."
                : h.replied
                  ? "Your agent has replied. We will close it once it is sorted."
                  : h.reply_due_at
                    ? `We will reply by ${when(h.reply_due_at)}.`
                    : "We will reply soon."}
            </li>
          ))}
        </ul>
      ) : null}
      {sent ? <p role="status">Sent as {sent}. Your agent will get back to you.</p> : null}
      {open.length >= 3 ? (
        <p className="text-muted-foreground">
          You have 3 open requests. We will answer them first.
        </p>
      ) : (
        <form
          noValidate
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            if (!topic) {
              setError("Choose what it is about");
              return;
            }
            if (message.trim().length < 5) {
              setError("Tell us what you need in a few words");
              return;
            }
            ask.mutate();
          }}
        >
          <Field label="What is it about?">
            {(control) => (
              <select
                {...control}
                className={fieldControlVariants()}
                value={topic}
                onChange={(e) => setTopic(e.target.value as HelpTopic | "")}
              >
                <option value="">Choose</option>
                {HELP_TOPICS.map((t) => (
                  <option key={t} value={t}>
                    {HELP_LABELS[t]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Your message" error={error}>
            {(control) => (
              <textarea
                {...control}
                className={`${fieldControlVariants()} min-h-16 py-2`}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={1000}
              />
            )}
          </Field>
          <div>
            <Button type="submit" variant="secondary" loading={ask.isPending}>
              Send request
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

/**
 * Cancelling. The charge is shown before the customer confirms and is sent
 * back with the request: if it has changed since (the truck moved on), the
 * server refuses and the new figure is shown instead of being charged blind.
 */
export function CancelBooking({
  booking,
  trip,
  onCancelled,
}: {
  booking: Booking;
  trip: Trip;
  onCancelled: (b: Booking) => void;
}) {
  const api = usePortalApi();
  const client = useQueryClient();
  const quote = trip.cancel;
  const charge = quote.charge_paise ?? 0;
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState("");
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reason = [picked === "Other" ? "" : picked, details.trim()].filter(Boolean).join(": ");
  const cancel = useMutation({
    mutationFn: () => api.cancelBooking(booking.ref, reason, charge > 0 ? charge : null),
    onSuccess: (b) => {
      setOpen(false);
      onCancelled(b);
      void client.invalidateQueries({ queryKey: queryKeys.trip(booking.ref) });
    },
    onError: (e) => {
      setError(e.message);
      if (e instanceof PortalError && e.code === "charge_changed") {
        void client.invalidateQueries({ queryKey: queryKeys.trip(booking.ref) });
      }
    },
  });

  if (!open) {
    return (
      <div>
        <Button variant="link" onClick={() => setOpen(true)}>
          {booking.status === "requested" ? "Cancel this request" : "Cancel this booking"}
        </Button>
      </div>
    );
  }
  return (
    <Card padding="md" variant="muted">
      <form
        noValidate
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.length < 3) {
            setError("Tell us why you are cancelling");
            return;
          }
          cancel.mutate();
        }}
      >
        {charge > 0 ? (
          <p>
            Cancelling now costs <strong>{rupees(charge)}</strong>
            {quote.label ? ` (${quote.label.toLowerCase()})` : ""}. This is added to your bill.{" "}
            {quote.sample ? <Badge variant="warning">Sample charge</Badge> : null}
          </p>
        ) : (
          <p>Cancelling now is free, because no truck has been assigned yet.</p>
        )}
        {quote.reasons.length ? (
          <fieldset className="grid gap-1">
            <legend className="text-sm font-medium">Reason</legend>
            <div className="flex flex-wrap gap-2">
              {quote.reasons.map((r) => (
                <label key={r} className="flex items-center gap-1 text-sm">
                  <input
                    type="radio"
                    name="cancel-reason"
                    value={r}
                    checked={picked === r}
                    onChange={() => setPicked(r)}
                  />
                  {r}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        <Field
          label="Why are you cancelling?"
          hint="Add a few words, or pick a reason above."
          error={error}
        >
          {(control) => (
            <textarea
              {...control}
              className={`${fieldControlVariants()} min-h-16 py-2`}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              maxLength={250}
            />
          )}
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="danger" loading={cancel.isPending}>
            {charge > 0 ? `Cancel and pay ${rupees(charge)}` : "Cancel booking"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Keep it
          </Button>
        </div>
      </form>
    </Card>
  );
}
