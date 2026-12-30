import type { Json, TablesInsert } from "@truckbuck/types/database";

import { OpsError, toOpsError, unwrap, unwrapRequired, unwrapRows } from "@/lib/errors";
import { invokeFunction } from "@/lib/invoke";
import type { OpsSupabase } from "@/lib/supabase";

import type {
  BookingCard,
  DeskApi,
  EnquiryRow,
  EnquirySource,
  EnquiryStatus,
  FareApproval,
  FareQuote,
  LoadingBy,
  Place,
  PlaceSuggestion,
  ShipperContext,
  StopInput,
} from "./desk-api";

const ENQUIRY_SELECT =
  "id, ref, source, contact_name, phone_masked, pickup_text, drop_text, truck_type_slug, pickup_date, status, assigned_to, first_contact_due_at, created_at, shipper_id, assignee:staff!enquiries_assigned_to_fkey(full_name)";

interface EnquiryDbRow {
  id: string;
  ref: string;
  source: string;
  contact_name: string | null;
  phone_masked: string | null;
  pickup_text: string | null;
  drop_text: string | null;
  truck_type_slug: string | null;
  pickup_date: string | null;
  status: string;
  assigned_to: string | null;
  first_contact_due_at: string | null;
  created_at: string;
  shipper_id: string | null;
  assignee: { full_name: string } | null;
}

function toEnquiry(row: EnquiryDbRow): EnquiryRow {
  return {
    id: row.id,
    ref: row.ref,
    source: row.source as EnquirySource,
    contactName: row.contact_name,
    phoneMasked: row.phone_masked,
    pickupText: row.pickup_text,
    dropText: row.drop_text,
    truckTypeSlug: row.truck_type_slug,
    pickupDate: row.pickup_date,
    status: row.status as EnquiryStatus,
    assignedTo: row.assigned_to,
    assigneeName: row.assignee?.full_name ?? null,
    firstContactDueAt: row.first_contact_due_at,
    createdAt: row.created_at,
    shipperId: row.shipper_id,
  };
}

const APPROVAL_SELECT =
  "id, quote_id, requested_fare_paise, floor_paise, suggested_paise, reason, status, decision_note, created_at, requester:staff!approval_requests_requested_by_fkey(full_name), quote:quotes(ref, from_city, to_city)";

interface ApprovalDbRow {
  id: string;
  quote_id: string;
  requested_fare_paise: number;
  floor_paise: number;
  suggested_paise: number;
  reason: string;
  status: string;
  decision_note: string | null;
  created_at: string;
  requester: { full_name: string } | null;
  quote: { ref: string; from_city: string | null; to_city: string | null } | null;
}

function toApproval(row: ApprovalDbRow): FareApproval {
  return {
    id: row.id,
    quoteId: row.quote_id,
    quoteRef: row.quote?.ref ?? null,
    route:
      row.quote?.from_city && row.quote.to_city
        ? `${row.quote.from_city} to ${row.quote.to_city}`
        : null,
    requestedByName: row.requester?.full_name ?? null,
    requestedFarePaise: Number(row.requested_fare_paise),
    floorPaise: Number(row.floor_paise),
    suggestedPaise: Number(row.suggested_paise),
    reason: row.reason,
    status: row.status as FareApproval["status"],
    decisionNote: row.decision_note,
    createdAt: row.created_at,
  };
}

const stopJson = (stop: StopInput) => ({
  address_id: stop.addressId ?? null,
  address: stop.address,
  city: stop.city,
  lat: stop.lat ?? null,
  lng: stop.lng ?? null,
  contact_name: stop.contactName ?? null,
  contact_phone_e164: stop.contactPhoneE164 ?? null,
});

export function createSupabaseDeskApi(supabase: OpsSupabase): DeskApi {
  const invoke = <T>(name: string, body: Record<string, unknown>) =>
    invokeFunction<T>(supabase, name, body);

  return {
    async listCities() {
      const rows = unwrapRows(
        await supabase.from("service_areas").select("*").eq("active", true).order("name"),
      );
      return rows.map(({ slug, name, state, aliases }) => ({ slug, name, state, aliases }));
    },

    async listTruckTypes() {
      const rows = unwrapRows(
        await supabase
          .from("truck_types")
          .select("slug, name, payload_tonnes")
          .eq("active", true)
          .order("sort_order"),
      );
      return rows.map((r) => ({
        slug: r.slug,
        name: r.name,
        payloadTonnes: r.payload_tonnes === null ? null : Number(r.payload_tonnes),
      }));
    },
    async listEnquiryInbox(accountId, scope, staffId) {
      let query = supabase
        .from("enquiries")
        .select(ENQUIRY_SELECT)
        .eq("client_account_id", accountId)
        .in("status", ["new", "contacted", "quoted"])
        .order("first_contact_due_at", { ascending: true, nullsFirst: false })
        .limit(200);
      if (scope === "mine") query = query.eq("assigned_to", staffId);
      if (scope === "queue") query = query.is("assigned_to", null);
      const rows = unwrapRows(await query) as unknown as EnquiryDbRow[];
      return rows.map(toEnquiry);
    },

    async createEnquiry(input) {
      const row = unwrap(
        await supabase
          .from("enquiries")
          .insert({
            client_account_id: input.accountId,
            source: input.source,
            contact_name: input.contactName,
            phone_e164: input.phoneE164,
            pickup_text: input.pickupText,
            drop_text: input.dropText,
            truck_type_slug: input.truckTypeSlug,
            pickup_date: input.pickupDate,
            // ref is assigned by a trigger (and not insertable by staff).
          } as TablesInsert<"enquiries">)
          .select("id")
          .single(),
      );
      if (!row) throw new OpsError("unknown", "The enquiry was not saved.");
      return row.id;
    },

    async claimEnquiry(id, claim) {
      unwrap(await supabase.rpc("ops_claim_enquiry", { p_id: id, p_claim: claim }));
    },

    async setEnquiryStatus(id, status, lostReason) {
      unwrap(
        await supabase
          .from("enquiries")
          .update({ status, lost_reason: status === "lost" ? (lostReason ?? null) : null })
          .eq("id", id),
      );
    },

    async getEnquiry(accountId, id) {
      const row = unwrap<unknown>(
        await supabase
          .from("enquiries")
          .select(ENQUIRY_SELECT)
          .eq("client_account_id", accountId)
          .eq("id", id)
          .maybeSingle(),
      ) as EnquiryDbRow | null;
      return row ? toEnquiry(row) : null;
    },

    async placeSuggestions(accountId, query, session) {
      const data = await invoke<{
        suggestions: { place_id: string; primary: string; secondary: string }[];
      }>("fare-quote", { action: "autocomplete", client_account_id: accountId, query, session });
      return data.suggestions.map((s): PlaceSuggestion => ({
        placeId: s.place_id,
        primary: s.primary,
        secondary: s.secondary,
      }));
    },

    async placeDetails(accountId, placeId, session) {
      const data = await invoke<{
        place: { place_id: string | null; label: string; city: string; lat: number; lng: number };
      }>("fare-quote", {
        action: "place",
        client_account_id: accountId,
        place_id: placeId,
        session,
      });
      const p = data.place;
      return {
        placeId: p.place_id,
        label: p.label,
        city: p.city,
        lat: p.lat,
        lng: p.lng,
      } satisfies Place;
    },

    async priceTrip(request) {
      const place = (p: Place) => ({
        place_id: p.placeId,
        label: p.label,
        city: p.city,
        lat: p.lat,
        lng: p.lng,
      });
      const data = await invoke<{
        quote: {
          id: string;
          ref: string | null;
          valid_until: string | null;
          suggested_fare_paise: number;
          floor_paise: number;
          fare_limit_pct: number;
          target_cost_paise: number;
          gst_pct: number;
          distance_km: number;
          distance_source: "google" | "approximate";
          transit_hours: { min: number; max: number };
          contract: boolean;
          /** Missing until the updated fare-quote function is deployed. */
          basis?: "contract" | "market" | "estimate";
          website?: {
            rate_paise: number;
            low_paise: number;
            high_paise: number;
            basis: "market" | "estimate";
            trip_count: number;
            last_trip_date: string | null;
          } | null;
        };
      }>("fare-quote", {
        action: "quote",
        client_account_id: request.accountId,
        truck_type: request.truckType,
        pickup: place(request.pickup),
        drop: place(request.drop),
        pickup_at: request.pickupAt,
        shipper_id: request.shipperId ?? null,
        enquiry_id: request.enquiryId ?? null,
        weight_tonnes: request.weightTonnes ?? null,
      });
      const q = data.quote;
      return {
        id: q.id,
        ref: q.ref,
        validUntil: q.valid_until,
        suggestedFarePaise: q.suggested_fare_paise,
        floorPaise: q.floor_paise,
        fareLimitPct: q.fare_limit_pct,
        targetCostPaise: q.target_cost_paise,
        gstPct: Number(q.gst_pct),
        distanceKm: Number(q.distance_km),
        distanceSource: q.distance_source,
        transitHours: q.transit_hours,
        contract: q.contract,
        basis: q.basis ?? (q.contract ? "contract" : "estimate"),
        website: q.website
          ? {
              ratePaise: q.website.rate_paise,
              lowPaise: q.website.low_paise,
              highPaise: q.website.high_paise,
              basis: q.website.basis,
              tripCount: q.website.trip_count,
              lastTripDate: q.website.last_trip_date,
            }
          : null,
      } satisfies FareQuote;
    },

    async shipperContext(shipperId) {
      const raw = unwrapRequired(
        await supabase.rpc("ops_shipper_context", { p_shipper: shipperId }),
      ) as Record<string, unknown>;
      const recent = (raw.recent as Record<string, unknown>[]) ?? [];
      const addresses = (raw.addresses as Record<string, unknown>[]) ?? [];
      return {
        id: String(raw.id),
        ref: String(raw.ref),
        name: String(raw.name),
        status: String(raw.status),
        notes: (raw.notes as string | null) ?? null,
        creditEnabled: raw.credit_enabled === true,
        creditTermsDays: Number(raw.credit_terms_days ?? 0),
        creditLimitPaise: Number(raw.credit_limit_paise ?? 0),
        preferredLanguage:
          typeof raw.preferred_language === "string" ? raw.preferred_language : "en",
        duesPaise: Number(raw.dues_paise ?? 0),
        recent: recent.map((r) => ({
          id: String(r.id),
          ref: String(r.ref),
          status: String(r.status),
          pickup: String(r.pickup),
          truck: String(r.truck),
          farePaise: Number(r.fare),
          fromCity: (r.from_city as string | null) ?? null,
          toCity: (r.to_city as string | null) ?? null,
        })),
        preferredTransporters: (
          (raw.preferred_transporters as Record<string, unknown>[]) ?? []
        ).map((t) => ({ id: String(t.id), name: String(t.name), trips: Number(t.trips) })),
        addresses: addresses.map((a) => ({
          id: String(a.id),
          label: String(a.label),
          address: String(a.address),
          city: String(a.city),
          lat: (a.lat as number | null) ?? null,
          lng: (a.lng as number | null) ?? null,
          placeId: (a.place_id as string | null) ?? null,
        })),
      } satisfies ShipperContext;
    },

    async createBooking(draft) {
      const payload = {
        client_account_id: draft.accountId,
        quote_id: draft.quoteId,
        enquiry_id: draft.enquiryId ?? null,
        shipper_id: draft.shipperId,
        truck_type_slug: draft.truckTypeSlug,
        pickup_window_start: draft.pickupWindowStart,
        pickup_window_end: draft.pickupWindowEnd ?? null,
        material: draft.material ?? null,
        weight_tonnes: draft.weightTonnes ?? null,
        packages: draft.packages ?? null,
        loading_by: draft.loadingBy ?? null,
        unloading_by: draft.unloadingBy ?? null,
        instructions: draft.instructions ?? null,
        payment_terms_days: draft.paymentTermsDays ?? 0,
        shipper_fare_paise: draft.farePaise,
        quantity: draft.quantity,
        confirmed_via: draft.confirmedVia,
        confirmation_ref: draft.confirmationRef ?? null,
        credit_reason: draft.creditReason ?? null,
        pickup: stopJson(draft.pickup),
        drop: stopJson(draft.drop),
      };
      return unwrapRequired(await supabase.rpc("ops_create_booking", { p: payload as Json }));
    },

    async bookingTemplate(accountId, bookingId) {
      const row = unwrap(
        await supabase
          .from("bookings")
          .select(
            "shipper_id, truck_type_slug, material, weight_tonnes, packages, loading_by, unloading_by, instructions, payment_terms_days, shipper:shippers(name), booking_stops(seq, kind, address_id, address, city, lat, lng, contact_name)",
          )
          .eq("client_account_id", accountId)
          .eq("id", bookingId)
          .maybeSingle(),
      );
      if (row === null) return null;
      const stops = [...(row.booking_stops ?? [])].sort((a, b) => a.seq - b.seq);
      const stop = (kind: "pickup" | "drop"): StopInput | null => {
        const s =
          kind === "pickup"
            ? stops.find((x) => x.kind === kind)
            : stops.findLast((x) => x.kind === kind);
        return s
          ? {
              addressId: s.address_id,
              address: s.address,
              city: s.city,
              lat: s.lat,
              lng: s.lng,
              contactName: s.contact_name,
            }
          : null;
      };
      return {
        shipperId: row.shipper_id,
        shipperName: row.shipper?.name ?? null,
        truckTypeSlug: row.truck_type_slug,
        material: row.material,
        weightTonnes: row.weight_tonnes,
        packages: row.packages,
        loadingBy: row.loading_by as LoadingBy | null,
        unloadingBy: row.unloading_by as LoadingBy | null,
        instructions: row.instructions,
        paymentTermsDays: row.payment_terms_days,
        pickup: stop("pickup"),
        drop: stop("drop"),
      };
    },

    async requestFareApproval(quoteId, farePaise, reason) {
      return unwrapRequired(
        await supabase.rpc("ops_request_fare_approval", {
          p_quote: quoteId,
          p_fare: farePaise,
          p_reason: reason,
        }),
      );
    },

    async latestFareApproval(quoteId) {
      const row = unwrap<unknown>(
        await supabase
          .from("approval_requests")
          .select(APPROVAL_SELECT)
          .eq("quote_id", quoteId)
          .neq("status", "cancelled")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ) as ApprovalDbRow | null;
      return row ? toApproval(row) : null;
    },

    async listFareApprovals(accountId) {
      const rows = unwrapRows(
        await supabase
          .from("approval_requests")
          .select(APPROVAL_SELECT)
          .eq("client_account_id", accountId)
          .eq("kind", "fare_below_floor")
          .eq("status", "pending")
          .order("created_at", { ascending: true })
          .limit(100),
      ) as unknown as ApprovalDbRow[];
      return rows.map(toApproval);
    },

    async decideFareApproval(id, approve, note) {
      unwrap(
        await supabase.rpc("ops_decide_fare_approval", {
          p_id: id,
          p_approve: approve,
          ...(note ? { p_note: note } : {}),
        }),
      );
    },

    async sendQuote(quoteId, farePaise) {
      const data = await invoke<{ ref: string; url: string | null }>("quote-pdf", {
        quote_id: quoteId,
        fare_paise: farePaise,
      });
      return { ref: data.ref, url: data.url };
    },

    async bookingBoard({ accountId, truckType, pickupFrom, pickupTo, slaBreachedOnly }) {
      let query = supabase
        .from("bookings")
        .select(
          "id, ref, status, pickup_window_start, truck_type_slug, shipper_fare_paise, sla_due_at, shipper:shippers(name), booking_stops(seq, kind, city)",
        )
        .eq("client_account_id", accountId)
        .not("status", "in", "(closed,cancelled,settled)")
        .order("pickup_window_start", { ascending: true })
        .limit(300);
      if (truckType) query = query.eq("truck_type_slug", truckType);
      if (pickupFrom) query = query.gte("pickup_window_start", pickupFrom);
      if (pickupTo) query = query.lt("pickup_window_start", pickupTo);
      if (slaBreachedOnly) query = query.lt("sla_due_at", new Date().toISOString());
      const rows = unwrapRows(await query);
      return rows.map((r): BookingCard => {
        const stops = [...(r.booking_stops ?? [])].sort((a, b) => a.seq - b.seq);
        return {
          id: r.id,
          ref: r.ref,
          status: r.status,
          pickupWindowStart: r.pickup_window_start,
          truckTypeSlug: r.truck_type_slug,
          shipperName: r.shipper?.name ?? null,
          fromCity: stops.find((s) => s.kind === "pickup")?.city ?? null,
          toCity: stops.findLast((s) => s.kind === "drop")?.city ?? null,
          farePaise: Number(r.shipper_fare_paise),
          slaDueAt: r.sla_due_at,
        };
      });
    },

    async bookingTimeline(bookingId) {
      const rows = unwrapRows(await supabase.rpc("ops_booking_timeline", { p_id: bookingId }));
      return rows.map((r) => ({
        at: r.at,
        kind: r.kind,
        title: r.title,
        detail: r.detail,
        actor: r.actor,
      }));
    },

    async cancellationQuote(bookingId) {
      const data = unwrapRequired(
        await supabase.rpc("ops_cancellation_quote", { p_id: bookingId }),
      ) as unknown as {
        allowed: boolean;
        charge_paise: number | null;
        label: string | null;
        sample?: boolean | null;
      };
      return {
        allowed: data.allowed,
        chargePaise: data.charge_paise,
        label: data.label,
        sample: data.sample ?? true,
      };
    },

    async cancelBooking(bookingId, reason, chargePaise) {
      try {
        unwrap(
          await supabase.rpc("ops_cancel_booking", {
            p_id: bookingId,
            p_reason: reason,
            ...(chargePaise === null ? {} : { p_charge_paise: chargePaise }),
          }),
        );
      } catch (error) {
        throw toOpsError(error);
      }
    },
  };
}
