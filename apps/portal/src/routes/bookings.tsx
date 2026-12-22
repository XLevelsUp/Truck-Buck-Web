import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { EmptyState } from "@truckbuck/ui/empty-state";
import { Field } from "@truckbuck/ui/field";
import { fieldControlVariants } from "@truckbuck/ui/input";
import { StatusTimeline } from "@truckbuck/ui/status-timeline";
import { formatIndianMobile } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import { Loading } from "@/app/gates";
import { Notice, PageTitle } from "@/app/layout";
import { env } from "@/env";
import { type Booking, PortalError } from "@/lib/api";
import {
  fareWithGst,
  PAYMENT_LABELS,
  pickupWhen,
  rupees,
  statusText,
  timelineStatus,
  waDigits,
} from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";

const statusVariant = (status: string) =>
  status === "cancelled"
    ? "neutral"
    : status === "exception"
      ? "danger"
      : status === "requested"
        ? "warning"
        : "brand";

export function BookingsPage() {
  const api = usePortalApi();
  const bookings = useQuery({
    queryKey: queryKeys.bookings,
    queryFn: () => api.bookings(),
    refetchInterval: 60_000,
  });

  if (bookings.isPending) return <Loading label="Loading your bookings" />;
  if (bookings.isError) return <p role="alert">{bookings.error.message}</p>;

  return (
    <>
      <PageTitle title="My bookings" />
      {bookings.data.length === 0 ? (
        <EmptyState
          title="No bookings yet"
          description="Book your first truck in about two minutes."
          action={
            <Button asChild variant="cta">
              <Link to="/book">Book a truck</Link>
            </Button>
          }
        />
      ) : (
        <ul className="grid gap-3">
          {bookings.data.map((b) => (
            <li key={b.ref}>
              <Card padding="md" interactive>
                <div className="flex flex-wrap items-center gap-2">
                  <Link to={`/bookings/${b.ref}`} className="font-bold text-link underline">
                    {b.from.name} → {b.to.name}
                  </Link>
                  <Badge variant={statusVariant(b.status)}>{statusText(b.status).label}</Badge>
                  <span className="ml-auto text-sm text-muted-foreground">{b.ref}</span>
                </div>
                <p className="text-sm text-muted-foreground">
                  {b.truck_type.name} · {pickupWhen(b)}
                  {fareWithGst(b) !== null ? ` · ${rupees(fareWithGst(b) ?? 0)}` : ""}
                  {b.price_is_sample ? " (sample price)" : ""}
                </p>
                <div>
                  <Button asChild variant="link" size="sm">
                    <Link to={`/book?again=${encodeURIComponent(b.ref)}`}>Book again</Link>
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function BookingPage() {
  const { ref = "" } = useParams();
  const [params] = useSearchParams();
  const api = usePortalApi();
  const client = useQueryClient();
  const booking = useQuery({
    queryKey: queryKeys.booking(ref),
    queryFn: () => api.booking(ref),
    // Live while something is happening; the truck check needs a fresh view.
    refetchInterval: (query) =>
      ["cancelled", "closed", "settled", "paid"].includes(query.state.data?.status ?? "")
        ? false
        : 30_000,
    retry: (count, error) =>
      !(error instanceof PortalError && error.code === "not_found") && count < 2,
  });

  const update = (b: Booking) => {
    client.setQueryData(queryKeys.booking(ref), b);
    void client.invalidateQueries({ queryKey: queryKeys.bookings });
  };

  if (booking.isPending) return <Loading label="Loading your booking" />;
  if (booking.isError) {
    return (
      <Notice title="Booking not found">
        Check the link, or see{" "}
        <Link className="text-link underline" to="/bookings">
          all your bookings
        </Link>
        .
      </Notice>
    );
  }
  const b = booking.data;
  const status = statusText(b.status);
  const total = fareWithGst(b);

  return (
    <>
      {params.get("new") ? (
        <Card variant="brand" padding="md" className="mb-6" role="status">
          <p className="font-bold">Request sent. Booking {b.ref}.</p>
          <p>Your agent will call you within 30 minutes to confirm it.</p>
        </Card>
      ) : null}
      <PageTitle title={`${b.from.name ?? "Pickup"} → ${b.to.name ?? "Drop"}`}>
        {b.ref} · {b.truck_type.name}
      </PageTitle>

      <div className="grid gap-6">
        <Card padding="lg">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold">{status.label}</h2>
            {b.status === "exception" ? <Badge variant="danger">Action needed</Badge> : null}
          </div>
          <p>{status.detail}</p>
          {b.status !== "cancelled" ? (
            <StatusTimeline
              current={timelineStatus(b.status)}
              orientation="responsive"
              labels={{
                requested: "Booked",
                accepted: "Truck found",
                driver_assigned: "Truck assigned",
                in_transit: "On the way",
                delivered: "Delivered",
              }}
            />
          ) : null}
          <AgentContact booking={b} />
        </Card>

        {b.truck_check ? <TruckCheck booking={b} onAnswered={update} /> : null}

        <Card padding="lg">
          <h2 className="text-lg font-bold">Trip details</h2>
          <dl className="sm:grid-cols-2 grid gap-3">
            <Detail label="Pickup">{pickupWhen(b)}</Detail>
            <Detail label="Truck">{b.truck_type.name}</Detail>
            <Detail label="Pickup address">{b.pickup_address}</Detail>
            <Detail label="Drop address">{b.drop_address}</Detail>
            <Detail label="Pickup contact">
              {[
                b.pickup_contact_name,
                b.pickup_contact_phone && formatIndianMobile(b.pickup_contact_phone),
              ]
                .filter(Boolean)
                .join(" · ") || "—"}
            </Detail>
            <Detail label="Drop contact">
              {[
                b.drop_contact_name,
                b.drop_contact_phone && formatIndianMobile(b.drop_contact_phone),
              ]
                .filter(Boolean)
                .join(" · ") || "—"}
            </Detail>
            <Detail label="Goods">
              {b.material}
              {b.weight_tonnes !== null ? `, ${b.weight_tonnes} t` : ""}
            </Detail>
            <Detail label="Payment">
              {b.payment_option ? PAYMENT_LABELS[b.payment_option] : "—"}
            </Detail>
            <Detail label="Fare">
              {total !== null ? `${rupees(total)} incl. ${b.gst_pct ?? 0}% GST` : "—"}{" "}
              {b.price_is_sample ? <Badge variant="warning">Sample price</Badge> : null}
            </Detail>
            {b.instructions ? <Detail label="Notes">{b.instructions}</Detail> : null}
          </dl>
          {b.price_is_sample ? (
            <p className="text-sm text-muted-foreground">
              Sample price while we load our live rates. Your agent confirms the final fare with
              you.
            </p>
          ) : null}
        </Card>

        <div className="flex flex-wrap gap-3">
          <Button asChild variant="secondary">
            <Link to={`/book?again=${encodeURIComponent(b.ref)}`}>Book again</Link>
          </Button>
          <Button asChild variant="ghost">
            <Link to="/bookings">All bookings</Link>
          </Button>
        </div>

        {b.can_cancel ? <CancelBooking booking={b} onCancelled={update} /> : null}
      </div>
    </>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-medium">{children || "—"}</dd>
    </div>
  );
}

function AgentContact({ booking }: { booking: Booking }) {
  const phone = env.VITE_SUPPORT_PHONE;
  const whatsapp = env.VITE_WHATSAPP_NUMBER;
  if (booking.status === "cancelled") return null;
  const message = `Hi, this is about my TruckBuck booking ${booking.ref}.`;
  return (
    <div className="grid gap-2 border-t border-border pt-4">
      <p>
        {booking.agent ? (
          <>
            Your agent: <strong>{booking.agent.name}</strong>
          </>
        ) : (
          "An agent will be assigned shortly."
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        {phone ? (
          <Button asChild variant="primary" size="sm">
            <a href={`tel:${phone}`}>Call us</a>
          </Button>
        ) : null}
        {whatsapp ? (
          <Button asChild variant="secondary" size="sm">
            <a
              href={`https://wa.me/${waDigits(whatsapp)}?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              WhatsApp us
            </a>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function minutesLeft(dueAt: string, now: number) {
  return Math.max(0, Math.ceil((new Date(dueAt).getTime() - now) / 60_000));
}

function TruckCheck({
  booking,
  onAnswered,
}: {
  booking: Booking;
  onAnswered: (b: Booking) => void;
}) {
  const api = usePortalApi();
  const check = booking.truck_check!;
  const [now, setNow] = useState(() => Date.now());
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!check.open) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [check.open]);

  const answer = useMutation({
    mutationFn: (ok: boolean) =>
      api.answerTruckCheck(booking.ref, ok, ok ? undefined : note.trim()),
    onSuccess: onAnswered,
    onError: (e) => setError(e.message),
  });

  const left = minutesLeft(check.due_at, now);
  const open = check.open && left > 0;

  return (
    <Card padding="lg" variant={open ? "raised" : "outline"}>
      <h2 className="text-lg font-bold">Your truck</h2>
      {booking.truck ? (
        <p>
          <strong>{booking.truck.vehicle_number}</strong>
          {booking.truck.driver ? `, driven by ${booking.truck.driver}` : ""}
        </p>
      ) : null}
      {check.answer === "confirmed" ? (
        <p>You confirmed this truck. Thank you.</p>
      ) : check.answer === "change_requested" ? (
        <p>You asked for a change. Your agent is on it and will call you.</p>
      ) : open ? (
        <>
          <p>
            Is this truck right for your load? You have <strong>{left} min</strong> to tell us.
            After that the truck stands as assigned.
          </p>
          {asking ? (
            <form
              noValidate
              className="grid gap-3"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (note.trim().length < 5) {
                  setError("Tell us what is wrong with the truck");
                  return;
                }
                answer.mutate(false);
              }}
            >
              <Field label="What should change?" error={error}>
                {(control) => (
                  <textarea
                    {...control}
                    className={`${fieldControlVariants()} min-h-16 py-2`}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={500}
                  />
                )}
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="primary" loading={answer.isPending}>
                  Send to my agent
                </Button>
                <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
                  Back
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button variant="cta" loading={answer.isPending} onClick={() => answer.mutate(true)}>
                This truck is fine
              </Button>
              <Button variant="secondary" onClick={() => setAsking(true)}>
                Ask for a change
              </Button>
              {error ? (
                <p role="alert" className="w-full text-sm font-medium text-danger">
                  {error}
                </p>
              ) : null}
            </div>
          )}
        </>
      ) : (
        <p className="text-muted-foreground">
          The time to check the truck has passed. Call us to change it.
        </p>
      )}
    </Card>
  );
}

function CancelBooking({
  booking,
  onCancelled,
}: {
  booking: Booking;
  onCancelled: (b: Booking) => void;
}) {
  const api = usePortalApi();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const cancel = useMutation({
    mutationFn: () => api.cancelBooking(booking.ref, reason.trim()),
    onSuccess: (b) => {
      setOpen(false);
      onCancelled(b);
    },
    onError: (e) => setError(e.message),
  });

  if (!open) {
    return (
      <div>
        <Button variant="link" onClick={() => setOpen(true)}>
          Cancel this request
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
          if (reason.trim().length < 3) {
            setError("Tell us why you are cancelling");
            return;
          }
          cancel.mutate();
        }}
      >
        <p>Cancelling now is free, because your agent has not confirmed the trip yet.</p>
        <Field label="Why are you cancelling?" error={error}>
          {(control) => (
            <textarea
              {...control}
              className={`${fieldControlVariants()} min-h-16 py-2`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={300}
            />
          )}
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="danger" loading={cancel.isPending}>
            Cancel booking
          </Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Keep it
          </Button>
        </div>
      </form>
    </Card>
  );
}
