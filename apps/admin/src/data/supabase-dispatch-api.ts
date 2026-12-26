import { unwrap, unwrapRequired, unwrapRows } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";

import type {
  Assignable,
  BookingDispatchStatus,
  BookingOffer,
  CounterApproval,
  DispatchApi,
  DispatchCandidate,
  LoadBoardState,
  OfferStatus,
  ScorePart,
} from "./dispatch-api";

const num = (value: number | string | null | undefined): number | null =>
  value === null || value === undefined ? null : Number(value);

interface StopRow {
  seq: number;
  kind: string;
  city: string | null;
}

/** First pickup and last drop city of a booking. */
function route(stops: StopRow[] | null) {
  const sorted = [...(stops ?? [])].sort((a, b) => a.seq - b.seq);
  return {
    fromCity: sorted.find((s) => s.kind === "pickup")?.city ?? null,
    toCity: sorted.reverse().find((s) => s.kind === "drop")?.city ?? null,
  };
}

interface DispatchBookingRow {
  id: string;
  ref: string;
  status: string;
  pickup_window_start: string;
  truck_type_slug: string;
  shipper_fare_paise: number;
  transporter_cost_paise: number | null;
  transporter_id: string | null;
  truck_id: string | null;
  driver_id: string | null;
  shipper: { name: string } | null;
  transporter: { name: string } | null;
  truck: { vehicle_number: string } | null;
  driver: { name: string } | null;
  booking_stops: StopRow[] | null;
}

interface CounterApprovalRow {
  id: string;
  offer_id: string;
  requested_fare_paise: number;
  floor_paise: number;
  suggested_paise: number;
  reason: string;
  created_at: string;
  requester: { full_name: string } | null;
  offer: {
    booking_id: string;
    transporter: { name: string } | null;
    booking: { ref: string } | null;
  } | null;
}

export function createSupabaseDispatchApi(supabase: OpsSupabase): DispatchApi {
  return {
    async dispatchQueue(accountId) {
      const rows = unwrapRows(await supabase.rpc("ops_dispatch_queue", { p_account: accountId }));
      return rows.map((r) => ({
        id: r.id,
        ref: r.ref,
        status: r.status as BookingDispatchStatus,
        pickupWindowStart: r.pickup_window_start,
        pickupWindowEnd: r.pickup_window_end,
        truckTypeSlug: r.truck_type_slug,
        shipperName: r.shipper_name,
        fromCity: r.from_city,
        toCity: r.to_city,
        farePaise: Number(r.fare_paise),
        targetPaise: num(r.target_paise),
        slaDueAt: r.sla_due_at,
        offersPending: r.offers_pending,
        offersTotal: r.offers_total,
        transporterName: r.transporter_name,
        transporterCostPaise: num(r.transporter_cost_paise),
        autoCascade: r.auto_cascade,
        escalatedAt: r.escalated_at,
        material: r.material,
        weightTonnes: num(r.weight_tonnes),
      }));
    },

    async dispatchBooking(accountId, bookingId) {
      const row = unwrap<unknown>(
        await supabase
          .from("bookings")
          .select(
            "id, ref, status, pickup_window_start, truck_type_slug, shipper_fare_paise, transporter_cost_paise, transporter_id, truck_id, driver_id, shipper:shippers(name), transporter:transporters(name), truck:trucks(vehicle_number), driver:drivers(name), booking_stops(seq, kind, city)",
          )
          .eq("client_account_id", accountId)
          .eq("id", bookingId)
          .maybeSingle(),
      ) as DispatchBookingRow | null;
      if (!row) return null;
      return {
        id: row.id,
        ref: row.ref,
        status: row.status,
        pickupWindowStart: row.pickup_window_start,
        truckTypeSlug: row.truck_type_slug,
        shipperName: row.shipper?.name ?? null,
        ...route(row.booking_stops),
        farePaise: Number(row.shipper_fare_paise),
        transporterCostPaise: num(row.transporter_cost_paise),
        transporterId: row.transporter_id,
        transporterName: row.transporter?.name ?? null,
        truckId: row.truck_id,
        vehicleNumber: row.truck?.vehicle_number ?? null,
        driverId: row.driver_id,
        driverName: row.driver?.name ?? null,
      };
    },

    async dispatchCandidates(bookingId) {
      const rows = unwrapRows(
        await supabase.rpc("ops_dispatch_candidates", { p_booking: bookingId, p_limit: 25 }),
      );
      return rows.map((r): DispatchCandidate => ({
        transporterId: r.transporter_id,
        ref: r.ref,
        name: r.name,
        homeCity: r.home_city,
        score: Number(r.score),
        breakdown: ((r.breakdown as unknown as ScorePart[] | null) ?? []).map((p) => ({
          ...p,
          points: Number(p.points),
          max: Number(p.max),
        })),
        trucksReady: r.trucks_ready,
        laneTrips: r.lane_trips,
        declaredLane: r.declared_lane,
        acceptancePct: num(r.acceptance_pct),
        onTimePct: num(r.on_time_pct),
        rating: num(r.rating),
        lastTripAt: r.last_trip_at,
        activeTrips: r.active_trips,
        preferred: r.preferred,
        avgCostPaise: num(r.avg_cost_paise),
        homeKm: num(r.home_km),
        offerStatus: r.offer_status,
        phoneMasked: r.phone_masked,
      }));
    },

    async bookingOffers(bookingId) {
      const rows = unwrapRows(await supabase.rpc("ops_booking_offers", { p_booking: bookingId }));
      return rows.map((r): BookingOffer => ({
        id: r.id,
        transporterId: r.transporter_id,
        transporterName: r.transporter_name,
        transporterRef: r.transporter_ref,
        phoneMasked: r.phone_masked,
        offeredRatePaise: Number(r.offered_rate_paise),
        counterRatePaise: num(r.counter_rate_paise),
        acceptedRatePaise: num(r.accepted_rate_paise),
        channel: r.channel,
        status: r.status as OfferStatus,
        declineReason: r.decline_reason,
        callOutcome: r.call_outcome as BookingOffer["callOutcome"],
        callBackAt: r.call_back_at,
        expiresAt: r.expires_at,
        respondedAt: r.responded_at,
        createdAt: r.created_at,
        score: num(r.score),
        batch: r.batch,
        approvalStatus: r.approval_status as BookingOffer["approvalStatus"],
      }));
    },

    async offerBooking({ bookingId, transporterIds, ratePaise, channel, autoCascade }) {
      return unwrapRequired(
        await supabase.rpc("ops_offer_booking", {
          p_booking: bookingId,
          p_transporters: transporterIds,
          p_rate_paise: ratePaise,
          p_channel: channel,
          p_auto_cascade: autoCascade,
        }),
      );
    },

    async recordOfferResponse({ offerId, outcome, reason, counterPaise, callBackAt }) {
      unwrap(
        await supabase.rpc("ops_record_offer_response", {
          p_offer: offerId,
          p_outcome: outcome,
          ...(reason ? { p_reason: reason } : {}),
          ...(counterPaise ? { p_counter_paise: counterPaise } : {}),
          ...(callBackAt ? { p_call_back_at: callBackAt } : {}),
          p_via: "call",
        }),
      );
    },

    async acceptCounter(offerId) {
      unwrap(await supabase.rpc("ops_accept_counter", { p_offer: offerId }));
    },

    async requestCounterApproval(offerId, reason) {
      return unwrapRequired(
        await supabase.rpc("ops_request_counter_approval", { p_offer: offerId, p_reason: reason }),
      );
    },

    async withdrawOffer(offerId, reason) {
      unwrap(await supabase.rpc("ops_withdraw_offer", { p_offer: offerId, p_reason: reason }));
    },

    async assignable(bookingId) {
      const data = unwrapRequired(
        await supabase.rpc("ops_assignable", { p_booking: bookingId }),
      ) as unknown as {
        trucks: {
          id: string;
          vehicle_number: string;
          truck_type_slug: string;
          status: string;
          ok: boolean;
          reason: string | null;
        }[];
        drivers: {
          id: string;
          name: string;
          phone_masked: string | null;
          languages: string[] | null;
          licence_expiry: string | null;
          ok: boolean;
          reason: string | null;
        }[];
      };
      const result: Assignable = {
        trucks: data.trucks.map((t) => ({
          id: t.id,
          vehicleNumber: t.vehicle_number,
          truckTypeSlug: t.truck_type_slug,
          status: t.status,
          ok: t.ok,
          reason: t.reason,
        })),
        drivers: data.drivers.map((d) => ({
          id: d.id,
          name: d.name,
          phoneMasked: d.phone_masked,
          languages: d.languages ?? [],
          licenceExpiry: d.licence_expiry,
          ok: d.ok,
          reason: d.reason,
        })),
      };
      return result;
    },

    async assignTruck(bookingId, truckId, driverId, eta) {
      unwrap(
        await supabase.rpc("ops_assign_truck", {
          p_booking: bookingId,
          p_truck: truckId,
          p_driver: driverId,
          ...(eta ? { p_eta: eta } : {}),
        }),
      );
    },

    async changeAssignment(bookingId, truckId, driverId, reason) {
      unwrap(
        await supabase.rpc("ops_change_assignment", {
          p_booking: bookingId,
          p_truck: truckId,
          p_driver: driverId,
          p_reason: reason,
        }),
      );
    },

    async listCounterApprovals(accountId) {
      const rows = unwrapRows(
        await supabase
          .from("approval_requests")
          .select(
            "id, offer_id, requested_fare_paise, floor_paise, suggested_paise, reason, created_at, requester:staff!approval_requests_requested_by_fkey(full_name), offer:booking_offers(booking_id, transporter:transporters(name), booking:bookings(ref))",
          )
          .eq("client_account_id", accountId)
          .eq("kind", "counter_above_margin")
          .eq("status", "pending")
          .order("created_at", { ascending: true })
          .limit(100),
      ) as unknown as CounterApprovalRow[];
      return rows.map((r): CounterApproval => ({
        id: r.id,
        offerId: r.offer_id,
        bookingId: r.offer?.booking_id ?? null,
        bookingRef: r.offer?.booking?.ref ?? null,
        transporterName: r.offer?.transporter?.name ?? null,
        requestedByName: r.requester?.full_name ?? null,
        counterPaise: Number(r.requested_fare_paise),
        maxPaise: Number(r.floor_paise),
        targetPaise: Number(r.suggested_paise),
        reason: r.reason,
        createdAt: r.created_at,
      }));
    },

    async dispatchMetrics(accountId, from, to) {
      const rows = unwrapRows(
        await supabase.rpc("ops_dispatch_metrics", {
          p_account: accountId,
          p_from: from,
          p_to: to,
        }),
      );
      return rows.map((r) => ({
        day: r.day,
        assigned: r.assigned,
        avgMinutesToAssign: num(r.avg_minutes_to_assign),
        avgOffersPerAssignment: num(r.avg_offers_per_assignment),
        avgMarginPct: num(r.avg_margin_pct),
      }));
    },

    async loadBoard(bookingId) {
      return loadBoardState(
        unwrapRequired(await supabase.rpc("ops_load_board", { p_booking: bookingId })),
      );
    },

    async setLoadBoard(bookingId, open, ratePaise) {
      return loadBoardState(
        unwrapRequired(
          await supabase.rpc("ops_set_load_board", {
            p_booking: bookingId,
            p_open: open,
            ...(ratePaise === null ? {} : { p_rate_paise: ratePaise }),
          }),
        ),
      );
    },
  };
}

function loadBoardState(data: unknown): LoadBoardState {
  const d = data as {
    open: boolean;
    setting: boolean | null;
    auto_open: boolean;
    rate_paise: number | string | null;
    rate_set: boolean;
    target_paise: number | string | null;
    accepted_on_portal: boolean;
  };
  return {
    open: d.open,
    setting: d.setting,
    autoOpen: d.auto_open,
    ratePaise: num(d.rate_paise),
    rateSet: d.rate_set,
    targetPaise: num(d.target_paise),
    acceptedOnPortal: d.accepted_on_portal,
  };
}
