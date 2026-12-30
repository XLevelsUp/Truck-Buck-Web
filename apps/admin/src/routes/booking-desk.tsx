import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";
import { useToast } from "@truckbuck/ui/toaster";

import { Kbd } from "@/components/kbd";
import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import type {
  BookingTemplate,
  ConfirmedVia,
  FareApproval,
  FareQuote,
  LoadingBy,
  ShipperContext,
  StopInput,
} from "@/data/desk-api";
import { queryKeys } from "@/data/query-keys";
import { PlaceField, type StopValue } from "@/desk/place-field";
import { CityTextField } from "@/directory/city-text-field";
import { errorMessage, normalisePhone } from "@/directory/directory-utils";
import { INPUT_CLASS, Panel, TextField } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { OpsError } from "@/lib/errors";
import { formatRupees, formatShortIST, humanize, isoToIstLocal, istLocalToIso } from "@/lib/format";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";

export function NewBookingRoute() {
  const [params] = useSearchParams();
  return (
    <RequirePermission anyOf={["bookings.create"]}>
      {/* A new prefill (Book again, an enquiry, a restored quote) starts a fresh desk. */}
      <BookingDesk key={params.toString()} />
    </RequirePermission>
  );
}

interface DeskForm {
  phone: string;
  shipperId: string | null;
  shipperName: string | null;
  newName: string;
  newCity: string;
  pickup: StopValue | null;
  drop: StopValue | null;
  pickupAt: string;
  truck: string;
  material: string;
  weight: string;
  packages: string;
  loadingBy: LoadingBy | "";
  unloadingBy: LoadingBy | "";
  instructions: string;
  paymentTerms: string;
  quantity: string;
  fare: string;
  confirmedVia: ConfirmedVia;
  confirmationRef: string;
}

/** Tomorrow 09:00 IST, as a datetime-local value. */
function defaultPickup(): string {
  const tomorrow = isoToIstLocal(new Date(Date.now() + 24 * 3600_000).toISOString());
  return `${tomorrow.slice(0, 10)}T09:00`;
}

const blankForm = (): DeskForm => ({
  phone: "",
  shipperId: null,
  shipperName: null,
  newName: "",
  newCity: "",
  pickup: null,
  drop: null,
  pickupAt: defaultPickup(),
  truck: "",
  material: "",
  weight: "",
  packages: "",
  loadingBy: "",
  unloadingBy: "",
  instructions: "",
  paymentTerms: "",
  quantity: "1",
  fare: "",
  confirmedVia: "call",
  confirmationRef: "",
});

const DRAFT_KEY = (quoteId: string) => `tb-desk-draft:${quoteId}`;

function stopFromTemplate(stop: StopInput | null): StopValue | null {
  if (!stop || stop.lat == null || stop.lng == null) return null;
  return {
    place: { placeId: null, label: stop.address, city: stop.city, lat: stop.lat, lng: stop.lng },
    addressId: stop.addressId ?? null,
    address: stop.address,
  };
}

function fromTemplate(t: BookingTemplate): Partial<DeskForm> {
  return {
    shipperId: t.shipperId,
    shipperName: t.shipperName,
    truck: t.truckTypeSlug,
    material: t.material ?? "",
    weight: t.weightTonnes?.toString() ?? "",
    packages: t.packages?.toString() ?? "",
    loadingBy: t.loadingBy ?? "",
    unloadingBy: t.unloadingBy ?? "",
    instructions: t.instructions ?? "",
    paymentTerms: String(t.paymentTermsDays),
    pickup: stopFromTemplate(t.pickup),
    drop: stopFromTemplate(t.drop),
  };
}

const toInt = (value: string) => (value.trim() === "" ? null : Number.parseInt(value, 10));
const rupeesToPaise = (value: string) => Math.round(Number(value || "0") * 100);

/**
 * The booking desk, in the order of a call: who is calling (phone lookup or
 * a quick new shipper), where from and to, when, which truck, what goods,
 * then the fare. The fare comes from the server (rate card, contract rate,
 * distance) and a fare under the agent's limit needs a team lead's approval.
 * Send the quote (PDF + WhatsApp, queued) or confirm the booking with how
 * the shipper agreed. Ctrl+Enter confirms.
 */
function BookingDesk() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [params] = useSearchParams();
  const enquiryId = params.get("enquiry");
  const fromBooking = params.get("from");
  const restoreQuote = params.get("quote");
  const canQuote = usePermission("quotes.edit");
  const canCreateShipper = usePermission("shippers.create");
  const phoneRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState<DeskForm>(() => {
    if (restoreQuote) {
      try {
        const saved = sessionStorage.getItem(DRAFT_KEY(restoreQuote));
        if (saved) return { ...blankForm(), ...(JSON.parse(saved) as Partial<DeskForm>) };
      } catch {
        /* a broken draft starts blank */
      }
    }
    // The call bar opens the desk with the caller already picked.
    return { ...blankForm(), shipperId: params.get("shipper") };
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [startedAt] = useState(() => Date.now());
  const set = <K extends keyof DeskForm>(key: K, value: DeskForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  // ---- Prefill: an enquiry, or Book again from a past booking. ----------------------------
  const enquiry = useQuery({
    queryKey: queryKeys.enquiry(membership.clientAccountId, enquiryId ?? ""),
    queryFn: () => api.getEnquiry(membership.clientAccountId, enquiryId ?? ""),
    enabled: !!enquiryId && !restoreQuote,
  });
  const template = useQuery({
    queryKey: queryKeys.bookingTemplate(membership.clientAccountId, fromBooking ?? ""),
    queryFn: () => api.bookingTemplate(membership.clientAccountId, fromBooking ?? ""),
    enabled: !!fromBooking && !restoreQuote,
  });
  const [prefilled, setPrefilled] = useState(false);
  if (!prefilled && template.data) {
    setPrefilled(true);
    setForm((f) => ({ ...f, ...fromTemplate(template.data!) }));
  }
  if (!prefilled && enquiry.data) {
    setPrefilled(true);
    const e = enquiry.data;
    setForm((f) => ({
      ...f,
      shipperId: e.shipperId ?? f.shipperId,
      newName: e.contactName ?? "",
      truck: e.truckTypeSlug ?? f.truck,
      pickupAt: e.pickupDate ? `${e.pickupDate}T09:00` : f.pickupAt,
    }));
  }

  useEffect(() => {
    phoneRef.current?.focus();
  }, []);

  // ---- Shipper lookup by phone. -----------------------------------------------------------
  const phoneDigits = normalisePhone(form.phone);
  const lookup = useQuery({
    queryKey: queryKeys.search(membership.clientAccountId, `shipper-phone:${phoneDigits ?? ""}`),
    queryFn: ({ signal }) => api.search(membership.clientAccountId, phoneDigits ?? "", signal),
    enabled: !!phoneDigits && !form.shipperId,
  });
  const lookupShippers = (lookup.data ?? []).filter((r) => r.kind === "shipper");
  const onlyMatch = lookupShippers.length === 1 ? lookupShippers[0] : undefined;
  if (onlyMatch && !form.shipperId) {
    set("shipperId", onlyMatch.targetPath.split("/").pop() ?? null);
    set("shipperName", onlyMatch.title);
  }

  const context = useQuery({
    queryKey: queryKeys.shipperContext(membership.clientAccountId, form.shipperId ?? ""),
    queryFn: () => api.shipperContext(form.shipperId ?? ""),
    enabled: !!form.shipperId,
  });
  const shipper = context.data;
  if (shipper?.creditEnabled && form.paymentTerms === "")
    set("paymentTerms", String(shipper.creditTermsDays));

  // A new caller: the shipper is created from the name (city defaults to the pickup city).
  const newShipperCity = form.newCity.trim() || form.pickup?.place.city?.trim() || "";
  const newShipperInput = () => ({
    name: form.newName.trim(),
    phone: phoneDigits ?? "",
    city: newShipperCity,
  });
  const createShipper = useMutation({
    mutationFn: () => api.quickCreateShipper(membership.clientAccountId, newShipperInput()),
    onSuccess: ({ shipperId, existing }) => {
      setForm((f) => ({ ...f, shipperId, shipperName: f.newName.trim() }));
      toast({ title: existing ? "Already on file: picked the shipper" : "Shipper created" });
    },
    onError: (e) => setErrors((x) => ({ ...x, shipper: errorMessage(e) })),
  });

  const truckTypes = useQuery({ queryKey: queryKeys.truckTypes(), queryFn: api.listTruckTypes });

  // ---- Fare from the server. --------------------------------------------------------------
  const pickupIso = istLocalToIso(form.pickupAt);
  const canPrice = !!(form.pickup && form.drop && form.truck && pickupIso);
  const priceKey = [
    membership.clientAccountId,
    "price",
    form.truck,
    form.pickup?.place.lat,
    form.pickup?.place.lng,
    form.drop?.place.lat,
    form.drop?.place.lng,
    pickupIso,
    form.shipperId,
  ];
  const quote = useQuery<FareQuote>({
    queryKey: priceKey,
    queryFn: () =>
      api.priceTrip({
        accountId: membership.clientAccountId,
        truckType: form.truck,
        pickup: form.pickup!.place,
        drop: form.drop!.place,
        pickupAt: pickupIso!,
        shipperId: form.shipperId,
        enquiryId,
        weightTonnes: form.weight ? Number(form.weight) : null,
      }),
    enabled: canPrice,
    staleTime: Infinity,
    retry: false,
  });
  const q = quote.data;
  // A new quote resets the fare to its suggestion, unless a restored draft already has one.
  const [fareFor, setFareFor] = useState<string | null>(restoreQuote);
  if (q && fareFor !== q.id) {
    setFareFor(q.id);
    set("fare", String(Math.round(q.suggestedFarePaise / 100)));
  }
  const farePaise = rupeesToPaise(form.fare);
  const belowFloor = !!q && farePaise > 0 && farePaise < q.floorPaise;

  // Keep a draft for this quote, so an approval link can bring the agent back to it.
  useEffect(() => {
    if (q) sessionStorage.setItem(DRAFT_KEY(q.id), JSON.stringify(form));
  }, [q, form]);

  const approval = useQuery<FareApproval | null>({
    queryKey: queryKeys.fareApproval(membership.clientAccountId, q?.id ?? ""),
    queryFn: () => api.latestFareApproval(q!.id),
    enabled: !!q && belowFloor,
    refetchInterval: (query) => (query.state.data?.status === "pending" ? 10_000 : false),
  });
  const approved =
    approval.data?.status === "approved" && approval.data.requestedFarePaise <= farePaise;
  const [approvalReason, setApprovalReason] = useState("");
  const requestApproval = useMutation({
    mutationFn: () => api.requestFareApproval(q!.id, farePaise, approvalReason.trim()),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.fareApproval(membership.clientAccountId, q!.id),
      });
      toast({ title: "Approval requested: team leads notified" });
    },
    onError: (e) => setErrors((x) => ({ ...x, approval: errorMessage(e) })),
  });

  // ---- Send quote / confirm. --------------------------------------------------------------
  const sendQuote = useMutation({
    mutationFn: () => api.sendQuote(q!.id, farePaise),
    onSuccess: ({ ref, url }) => {
      toast({
        title: `Quote ${ref} ready`,
        description: "The WhatsApp message is queued. The PDF opens in a new tab.",
        variant: "success",
      });
      if (url) window.open(url, "_blank", "noopener");
    },
    onError: (e) => setErrors((x) => ({ ...x, fare: errorMessage(e) })),
  });

  // A shipper on hold or over the limit: an approver may go on, with a reason.
  const [creditStop, setCreditStop] = useState<string | null>(null);
  const confirm = useMutation({
    mutationFn: async (creditReason?: string) => {
      // New caller: create the shipper in the same step (an existing number is picked, not duplicated).
      const shipperId =
        form.shipperId ??
        (await api.quickCreateShipper(membership.clientAccountId, newShipperInput())).shipperId;
      return api.createBooking({
        accountId: membership.clientAccountId,
        quoteId: q!.id,
        enquiryId,
        shipperId,
        truckTypeSlug: form.truck,
        pickupWindowStart: pickupIso!,
        material: form.material.trim() || null,
        weightTonnes: form.weight ? Number(form.weight) : null,
        packages: toInt(form.packages),
        loadingBy: form.loadingBy || null,
        unloadingBy: form.unloadingBy || null,
        instructions: form.instructions.trim() || null,
        paymentTermsDays: shipper?.creditEnabled ? (toInt(form.paymentTerms) ?? 0) : 0,
        farePaise,
        quantity: toInt(form.quantity) ?? 1,
        confirmedVia: form.confirmedVia,
        confirmationRef: form.confirmationRef.trim() || null,
        ...(creditReason ? { creditReason } : {}),
        pickup: toStop(form.pickup!),
        drop: toStop(form.drop!),
      });
    },
    onSuccess: async (ids) => {
      sessionStorage.removeItem(DRAFT_KEY(q!.id));
      const account = membership.clientAccountId;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.recordsAll(account, "bookings") }),
        queryClient.invalidateQueries({ queryKey: queryKeys.enquiryInboxAll(account) }),
        queryClient.invalidateQueries({ queryKey: [account, "booking-board"] }),
      ]);
      const seconds = Math.round((Date.now() - startedAt) / 1000);
      toast({
        title: ids.length > 1 ? `${ids.length} bookings confirmed` : "Booking confirmed",
        description: `Took ${seconds} s. Dispatch can start finding a truck.`,
        variant: "success",
      });
      void navigate(`/bookings/${ids[0]}`);
    },
    onError: (e) => {
      if (e instanceof OpsError && e.kind === "reason_required") setCreditStop(e.message);
      else setErrors((x) => ({ ...x, submit: errorMessage(e) }));
    },
  });

  function validate(forSend: boolean): boolean {
    const next: Record<string, string> = {};
    if (!form.shipperId && !forSend) {
      if (!phoneDigits) next.shipper = "Enter the caller's 10-digit mobile";
      else if (!canCreateShipper)
        next.shipper = "No shipper with this number; ask a team lead to add one";
      else if (form.newName.trim().length < 2) next.newName = "Enter the shipper's name";
      else if (newShipperCity.length < 2)
        next.newCity = "Enter the city (or pick the pickup first)";
    }
    if (!form.pickup) next.pickup = "Pick the pickup place";
    if (!form.drop) next.drop = "Pick the drop place";
    if (!pickupIso) next.pickupAt = "Enter the pickup date and time";
    if (!form.truck) next.truck = "Choose a truck";
    if (!q) next.fare = "Wait for the fare";
    if (farePaise <= 0) next.fare = "Enter the fare";
    if (belowFloor && !approved)
      next.fare = `Below your limit (${formatRupees(q.floorPaise)}). Request approval first.`;
    const qty = toInt(form.quantity) ?? 0;
    if (qty < 1 || qty > 20) next.quantity = "1 to 20 trucks";
    if (!forSend && form.confirmedVia === "call" && !form.confirmationRef.trim())
      next.confirmationRef = "Enter the call recording reference";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  useHotkeys({
    "mod+Enter": () => {
      if (creditStop === null && !confirm.isPending && validate(false)) confirm.mutate(undefined);
    },
  });

  const targetPct = q && q.suggestedFarePaise > 0 ? q.targetCostPaise / q.suggestedFarePaise : 0;
  const targetPaise = Math.round(farePaise * targetPct);
  const marginPaise = farePaise - targetPaise;
  const gstPaise = q ? Math.round((farePaise * q.gstPct) / 100) : 0;
  const qty = toInt(form.quantity) ?? 1;

  return (
    <>
      <PageHeader
        title="New booking"
        description={
          enquiry.data
            ? `From enquiry ${enquiry.data.ref}: ${enquiry.data.pickupText ?? "?"} to ${enquiry.data.dropText ?? "?"}`
            : template.data
              ? `Book again for ${template.data.shipperName ?? "this shipper"}: same goods and route, new date`
              : "Phone first. Tab moves to the next field; Ctrl+Enter confirms."
        }
        actions={
          <Link to="/enquiries" className="text-sm text-link underline">
            Back to enquiries
          </Link>
        }
      />
      <form
        noValidate
        onSubmit={(e) => e.preventDefault()}
        className="grid gap-3 xl:grid-cols-[1fr_20rem]"
        aria-label="Booking"
      >
        <div className="grid min-w-0 content-start gap-3">
          <Panel title="1. Shipper" id="desk-shipper">
            <div className="grid gap-3 md:grid-cols-[14rem_1fr]">
              <TextField
                ref={phoneRef}
                id="desk-phone"
                label="Caller's mobile"
                inputMode="tel"
                autoComplete="off"
                value={form.phone}
                onChange={(e) => {
                  const phone = e.target.value;
                  setForm((f) =>
                    f.shipperId && normalisePhone(phone) !== normalisePhone(f.phone)
                      ? { ...f, phone, shipperId: null, shipperName: null, paymentTerms: "" }
                      : { ...f, phone },
                  );
                }}
                error={
                  errors.shipper ??
                  (!phoneDigits && form.phone.replace(/\D/g, "").length >= 10
                    ? "Not an Indian mobile: it starts with 6, 7, 8 or 9"
                    : undefined)
                }
                hint={lookup.isFetching ? "Looking up…" : undefined}
              />
              <div className="grid content-end gap-2">
                {form.shipperId ? (
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium">{shipper?.name ?? form.shipperName}</span>
                    {shipper ? <StatusBadge status={shipper.status} /> : null}
                    <button
                      type="button"
                      className="text-xs text-link underline"
                      onClick={() =>
                        setForm((f) => ({ ...f, shipperId: null, shipperName: null, phone: "" }))
                      }
                    >
                      Change
                    </button>
                  </p>
                ) : lookupShippers.length > 1 ? (
                  <SelectField
                    aria-label="Pick the shipper"
                    defaultValue=""
                    onChange={(e) => {
                      const hit = lookupShippers.find((s) => s.targetPath === e.target.value);
                      if (hit) {
                        set("shipperId", hit.targetPath.split("/").pop() ?? null);
                        set("shipperName", hit.title);
                      }
                    }}
                  >
                    <option value="" disabled>
                      {lookupShippers.length} shippers use this number: pick one
                    </option>
                    {lookupShippers.map((s) => (
                      <option key={s.targetPath} value={s.targetPath}>
                        {s.title} {s.subtitle ? `· ${s.subtitle}` : ""}
                      </option>
                    ))}
                  </SelectField>
                ) : phoneDigits && lookup.isSuccess && canCreateShipper ? (
                  <div className="sm:grid-cols-[1fr_9rem_auto] sm:items-start grid gap-2">
                    <TextField
                      id="desk-new-name"
                      label="New shipper: name"
                      value={form.newName}
                      onChange={(e) => set("newName", e.target.value)}
                      error={errors.newName}
                      hint="New number: the shipper is created when you confirm"
                    />
                    <CityTextField
                      id="desk-new-city"
                      label="City"
                      value={form.newCity}
                      placeholder={form.pickup?.place.city ?? "Pickup city"}
                      onChange={(e) => set("newCity", e.target.value)}
                      error={errors.newCity}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      loading={createShipper.isPending}
                      className="sm:mt-6 min-h-8"
                      disabled={form.newName.trim().length < 2 || newShipperCity.length < 2}
                      onClick={() => createShipper.mutate()}
                    >
                      Create now
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Type the 10-digit mobile: a repeat shipper is picked automatically.
                  </p>
                )}
              </div>
            </div>
          </Panel>

          <Panel title="2. Route and time" id="desk-route">
            <div className="grid gap-3 md:grid-cols-2">
              <PlaceField
                id="desk-pickup"
                label="Pickup"
                value={form.pickup}
                onChange={(v) => set("pickup", v)}
                savedAddresses={shipper?.addresses ?? []}
                initialQuery={enquiry.data?.pickupText ?? ""}
                error={errors.pickup}
              />
              <PlaceField
                id="desk-drop"
                label="Drop"
                value={form.drop}
                onChange={(v) => set("drop", v)}
                savedAddresses={shipper?.addresses ?? []}
                initialQuery={enquiry.data?.dropText ?? ""}
                error={errors.drop}
              />
              {form.pickup ? (
                <TextField
                  id="desk-pickup-address"
                  label="Pickup address for the driver"
                  value={form.pickup.address}
                  onChange={(e) => set("pickup", { ...form.pickup!, address: e.target.value })}
                />
              ) : null}
              {form.drop ? (
                <TextField
                  id="desk-drop-address"
                  label="Drop address for the driver"
                  value={form.drop.address}
                  onChange={(e) => set("drop", { ...form.drop!, address: e.target.value })}
                />
              ) : null}
              <TextField
                id="desk-pickup-at"
                type="datetime-local"
                label="Pickup (IST)"
                value={form.pickupAt}
                onChange={(e) => set("pickupAt", e.target.value)}
                error={errors.pickupAt}
              />
              <label className="grid gap-1 text-sm font-medium" htmlFor="desk-truck">
                Truck
                <SelectField
                  id="desk-truck"
                  value={form.truck}
                  aria-invalid={errors.truck ? true : undefined}
                  onChange={(e) => set("truck", e.target.value)}
                >
                  <option value="">Choose…</option>
                  {(truckTypes.data ?? []).map((t) => (
                    <option key={t.slug} value={t.slug}>
                      {t.name}
                      {t.payloadTonnes ? ` (up to ${t.payloadTonnes} t)` : ""}
                    </option>
                  ))}
                </SelectField>
                {errors.truck ? (
                  <span role="alert" className="text-sm font-normal text-danger">
                    {errors.truck}
                  </span>
                ) : null}
              </label>
            </div>
          </Panel>

          <Panel title="3. Goods and handling" id="desk-goods">
            <div className="grid gap-3 md:grid-cols-4">
              <TextField
                id="desk-material"
                label="Material"
                className="md:col-span-2"
                value={form.material}
                onChange={(e) => set("material", e.target.value)}
              />
              <TextField
                id="desk-weight"
                label="Weight (t)"
                inputMode="decimal"
                value={form.weight}
                onChange={(e) => set("weight", e.target.value.replace(/[^\d.]/g, ""))}
              />
              <TextField
                id="desk-packages"
                label="Packages"
                inputMode="numeric"
                value={form.packages}
                onChange={(e) => set("packages", e.target.value.replace(/\D/g, ""))}
              />
              <HandlingSelect
                id="desk-loading"
                label="Loading by"
                value={form.loadingBy}
                onChange={(v) => set("loadingBy", v)}
              />
              <HandlingSelect
                id="desk-unloading"
                label="Unloading by"
                value={form.unloadingBy}
                onChange={(v) => set("unloadingBy", v)}
              />
              {shipper?.creditEnabled ? (
                <TextField
                  id="desk-terms"
                  label="Payment terms (days)"
                  inputMode="numeric"
                  value={form.paymentTerms}
                  onChange={(e) => set("paymentTerms", e.target.value.replace(/\D/g, ""))}
                />
              ) : null}
              <TextField
                id="desk-quantity"
                label="Trucks"
                inputMode="numeric"
                value={form.quantity}
                onChange={(e) => set("quantity", e.target.value.replace(/\D/g, ""))}
                error={errors.quantity}
              />
              <div className="grid gap-1 md:col-span-4">
                <label htmlFor="desk-instructions" className="text-sm font-medium">
                  Instructions for the transporter
                </label>
                <textarea
                  id="desk-instructions"
                  rows={2}
                  className={cn(INPUT_CLASS, "h-auto py-1")}
                  value={form.instructions}
                  onChange={(e) => set("instructions", e.target.value)}
                />
              </div>
            </div>
          </Panel>

          <Panel
            title="4. Fare"
            id="desk-fare"
            actions={
              q ? <span className="font-mono text-xs text-muted-foreground">{q.ref}</span> : null
            }
          >
            {!canPrice ? (
              <p className="text-sm text-muted-foreground">
                The fare appears once pickup, drop, date and truck are filled.
              </p>
            ) : quote.isPending ? (
              <p className="text-sm text-muted-foreground">Pricing…</p>
            ) : quote.isError ? (
              <p role="alert" className="text-sm text-danger">
                {quote.error.message}{" "}
                <button
                  type="button"
                  className="text-link underline"
                  onClick={() => void quote.refetch()}
                >
                  Try again
                </button>
              </p>
            ) : q ? (
              <FarePanel
                quote={q}
                fare={form.fare}
                onFare={(v) => set("fare", v)}
                error={errors.fare}
                belowFloor={belowFloor}
                approval={approval.data ?? null}
                approved={approved}
                reason={approvalReason}
                onReason={setApprovalReason}
                approvalError={errors.approval}
                requesting={requestApproval.isPending}
                onRequest={() => {
                  if (approvalReason.trim().length < 5)
                    return setErrors((x) => ({ ...x, approval: "Give a reason (5+ characters)" }));
                  setErrors((x) => ({ ...x, approval: "" }));
                  requestApproval.mutate();
                }}
                targetPaise={targetPaise}
                marginPaise={marginPaise}
                gstPaise={gstPaise}
                quantity={qty}
              />
            ) : null}
          </Panel>

          <Panel title="5. Confirmation" id="desk-confirm">
            <div className="grid gap-3 md:grid-cols-[12rem_1fr]">
              <label className="grid gap-1 text-sm font-medium" htmlFor="desk-confirmed-via">
                Shipper agreed by
                <SelectField
                  id="desk-confirmed-via"
                  value={form.confirmedVia}
                  onChange={(e) => set("confirmedVia", e.target.value as ConfirmedVia)}
                >
                  <option value="call">This call</option>
                  <option value="whatsapp">WhatsApp YES</option>
                  <option value="link">Confirmation link</option>
                </SelectField>
              </label>
              <TextField
                id="desk-confirmation-ref"
                label={
                  form.confirmedVia === "call"
                    ? "Call recording reference"
                    : "Message or link reference (optional)"
                }
                autoComplete="off"
                value={form.confirmationRef}
                onChange={(e) => set("confirmationRef", e.target.value)}
                error={errors.confirmationRef}
              />
            </div>
            <ReasonDialog
              open={creditStop !== null}
              onOpenChange={(open) => !open && setCreditStop(null)}
              title="Credit check"
              description={creditStop ?? ""}
              confirmLabel="Book anyway"
              onConfirm={async (reason) => {
                await confirm.mutateAsync(reason);
              }}
            />
            {errors.submit ? (
              <p role="alert" className="mt-2 text-sm text-danger">
                {errors.submit}
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                className="min-h-8"
                loading={confirm.isPending}
                onClick={() => {
                  if (validate(false)) confirm.mutate(undefined);
                }}
              >
                Confirm {qty > 1 ? `${qty} bookings` : "booking"}{" "}
                <Kbd keys="mod+Enter" className="ml-1" />
              </Button>
              {canQuote ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="min-h-8"
                  loading={sendQuote.isPending}
                  onClick={() => {
                    if (validate(true)) sendQuote.mutate();
                  }}
                >
                  Send quote (PDF + WhatsApp)
                </Button>
              ) : null}
            </div>
          </Panel>
        </div>

        <ShipperSidePanel
          loading={context.isFetching && !shipper}
          shipper={shipper ?? null}
          error={context.isError ? context.error.message : null}
        />
      </form>
    </>
  );
}

function toStop(stop: StopValue): StopInput {
  return {
    addressId: stop.addressId,
    address: stop.address.trim() || stop.place.label,
    city: stop.place.city,
    lat: stop.place.lat,
    lng: stop.place.lng,
  };
}

function HandlingSelect({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: LoadingBy | "";
  onChange: (value: LoadingBy | "") => void;
}) {
  return (
    <label className="grid gap-1 text-sm font-medium" htmlFor={id}>
      {label}
      <SelectField id={id} value={value} onChange={(e) => onChange(e.target.value as LoadingBy)}>
        <option value="">Not agreed</option>
        <option value="shipper">Shipper</option>
        <option value="transporter">Transporter</option>
        <option value="truckbuck">Truck Buck</option>
      </SelectField>
    </label>
  );
}

function FarePanel({
  quote,
  fare,
  onFare,
  error,
  belowFloor,
  approval,
  approved,
  reason,
  onReason,
  approvalError,
  requesting,
  onRequest,
  targetPaise,
  marginPaise,
  gstPaise,
  quantity,
}: {
  quote: FareQuote;
  fare: string;
  onFare: (value: string) => void;
  error: string | undefined;
  belowFloor: boolean;
  approval: FareApproval | null;
  approved: boolean;
  reason: string;
  onReason: (value: string) => void;
  approvalError: string | undefined;
  requesting: boolean;
  onRequest: () => void;
  targetPaise: number;
  marginPaise: number;
  gstPaise: number;
  quantity: number;
}) {
  const farePaise = rupeesToPaise(fare);
  const marginPct = farePaise > 0 ? Math.round((marginPaise / farePaise) * 1000) / 10 : 0;
  const pending = approval?.status === "pending";
  return (
    <div className="grid gap-3 md:grid-cols-[14rem_1fr]">
      <div className="grid content-start gap-2">
        <TextField
          id="desk-fare-input"
          label="Fare per truck (₹, before GST)"
          inputMode="numeric"
          value={fare}
          onChange={(e) => onFare(e.target.value.replace(/\D/g, ""))}
          error={error}
          hint={`Lowest without approval: ${formatRupees(quote.floorPaise)} (${quote.fareLimitPct}% below)`}
        />
      </div>
      <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-0.5 text-sm">
        <dt className="text-muted-foreground">Suggested</dt>
        <dd className="font-medium">
          {formatRupees(quote.suggestedFarePaise)}
          {quote.basis === "contract"
            ? " (contract rate)"
            : quote.basis === "market"
              ? ` (market rate, ${quote.website?.tripCount ?? 0} recent trips)`
              : " (rate card)"}
        </dd>
        {quote.website ? (
          <>
            <dt className="text-muted-foreground">Website shows</dt>
            <dd data-testid="website-rate">
              {formatRupees(quote.website.ratePaise)} with GST
              <span className="text-muted-foreground">
                {" "}
                ({formatRupees(quote.website.lowPaise)} – {formatRupees(quote.website.highPaise)}
                {quote.website.basis === "estimate" ? ", estimate" : ""})
              </span>
            </dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">Target truck cost</dt>
        <dd>{formatRupees(targetPaise)}</dd>
        <dt className="text-muted-foreground">Margin</dt>
        <dd className={cn(marginPaise < 0 && "text-danger")}>
          {formatRupees(marginPaise)} ({marginPct}%)
        </dd>
        <dt className="text-muted-foreground">GST ({quote.gstPct}%)</dt>
        <dd>{formatRupees(gstPaise)}</dd>
        <dt className="text-muted-foreground">Shipper pays</dt>
        <dd className="font-medium">
          {formatRupees(farePaise + gstPaise)}
          {quantity > 1
            ? ` × ${quantity} = ${formatRupees((farePaise + gstPaise) * quantity)}`
            : ""}
        </dd>
        <dt className="text-muted-foreground">Distance</dt>
        <dd>
          {quote.distanceKm} km
          {quote.distanceSource === "approximate" ? (
            <span className="text-warning"> (approximate: maps key not set)</span>
          ) : null}{" "}
          · {quote.transitHours.min}–{quote.transitHours.max} h
        </dd>
        {quote.validUntil ? (
          <>
            <dt className="text-muted-foreground">Valid until</dt>
            <dd>{formatShortIST(quote.validUntil)}</dd>
          </>
        ) : null}
      </dl>
      {belowFloor ? (
        <div
          className="grid gap-2 rounded-md border border-warning p-2 md:col-span-2"
          aria-live="polite"
        >
          {approved ? (
            <p className="text-sm text-success">
              Approved{approval?.decisionNote ? `: ${approval.decisionNote}` : ""}. You can confirm
              at {formatRupees(farePaise)}.
            </p>
          ) : pending ? (
            <p className="text-sm">
              Waiting for a team lead to approve {formatRupees(approval.requestedFarePaise)}. This
              updates by itself.
            </p>
          ) : (
            <>
              <p className="text-sm">
                {approval?.status === "rejected"
                  ? `Rejected: ${approval.decisionNote ?? "no note"}. Raise the fare or ask again.`
                  : "This fare is below your limit. A team lead must approve it."}
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <TextField
                  id="desk-approval-reason"
                  label="Why this fare?"
                  className="min-w-64 flex-1"
                  value={reason}
                  onChange={(e) => onReason(e.target.value)}
                  error={approvalError || undefined}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="min-h-8"
                  loading={requesting}
                  onClick={onRequest}
                >
                  Request approval
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ShipperSidePanel({
  loading,
  shipper,
  error,
}: {
  loading: boolean;
  shipper: ShipperContext | null;
  error: string | null;
}) {
  return (
    <aside className="grid content-start gap-3" aria-label="Shipper context">
      <Panel title="Shipper" id="desk-context">
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : loading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : !shipper ? (
          <p className="text-sm text-muted-foreground">
            History, dues and saved addresses show here once the shipper is known.
          </p>
        ) : (
          <div className="grid gap-2 text-sm">
            <p>
              <Link to={`/shippers/${shipper.id}`} className="font-medium underline">
                {shipper.name}
              </Link>{" "}
              <span className="font-mono text-xs text-muted-foreground">{shipper.ref}</span>
            </p>
            {shipper.status !== "active" ? (
              <p className="rounded bg-surface-muted px-2 py-1 text-danger">
                Status: {humanize(shipper.status)}
              </p>
            ) : null}
            <dl className="grid grid-cols-[7rem_1fr] gap-x-2 gap-y-0.5">
              <dt className="text-muted-foreground">Credit</dt>
              <dd>
                {shipper.creditEnabled
                  ? `${shipper.creditTermsDays} days · limit ${formatRupees(shipper.creditLimitPaise)}`
                  : "None: customers pay per trip"}
              </dd>
              <dt className="text-muted-foreground">Dues</dt>
              <dd className={cn(shipper.duesPaise > 0 && "text-warning")}>
                {formatRupees(shipper.duesPaise)}
              </dd>
              <dt className="text-muted-foreground">Language</dt>
              <dd>{shipper.preferredLanguage.toUpperCase()}</dd>
            </dl>
            {shipper.notes ? (
              <p className="rounded bg-surface-muted px-2 py-1">{shipper.notes}</p>
            ) : null}
          </div>
        )}
      </Panel>
      {shipper && shipper.recent.length > 0 ? (
        <Panel title="Recent bookings" id="desk-recent">
          <ul className="grid gap-1 text-sm">
            {shipper.recent.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  <Link to={`/bookings/${b.id}`} className="font-mono text-xs underline">
                    {b.ref}
                  </Link>{" "}
                  <span className="block truncate text-xs text-muted-foreground">
                    {b.fromCity ?? "?"} → {b.toCity ?? "?"} · {b.truck} ·{" "}
                    {formatRupees(b.farePaise)}
                  </span>
                </span>
                <Link to={`/bookings/new?from=${b.id}`} className="text-xs text-link underline">
                  Book again
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {shipper && shipper.preferredTransporters.length > 0 ? (
        <Panel title="Usual transporters" id="desk-transporters">
          <ul className="grid gap-0.5 text-sm">
            {shipper.preferredTransporters.map((t) => (
              <li key={t.id}>
                {t.name} <span className="text-muted-foreground">· {t.trips} trips</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </aside>
  );
}
