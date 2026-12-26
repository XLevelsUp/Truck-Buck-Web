import type {
  BookingOffer,
  DispatchApi,
  DispatchCandidate,
  DispatchQueueItem,
  LoadBoardState,
  OfferResponseInput,
} from "@/data/dispatch-api";
import { OpsError } from "@/lib/errors";

const FARE = 2_000_000;
/** Fare minus the 8 % minimum margin. */
const MAX_COST = 1_840_000;

function candidate(id: string, name: string, score: number): DispatchCandidate {
  return {
    transporterId: id,
    ref: `TB-TR-00000${id.slice(-1)}`,
    name,
    homeCity: "Erode",
    score,
    breakdown: [
      { key: "lane", label: "Lane history", points: 15, max: 25, detail: "3 trips on this lane" },
      {
        key: "acceptance",
        label: "Acceptance",
        points: 7.5,
        max: 15,
        detail: "No offers yet (neutral)",
      },
      {
        key: "on_time",
        label: "On time",
        points: 12,
        max: 15,
        detail: "No finished trips (neutral)",
      },
      { key: "rating", label: "Rating", points: 7, max: 10, detail: "Not rated (neutral)" },
      { key: "recency", label: "Recent work", points: 0, max: 10, detail: "Never assigned" },
      {
        key: "load",
        label: "Free capacity",
        points: 10,
        max: 10,
        detail: "0 trips running, 1 trucks",
      },
      { key: "preferred", label: "Shipper's preferred", points: 0, max: 10, detail: "No" },
      {
        key: "cost",
        label: "Cost history",
        points: 2.5,
        max: 5,
        detail: "No accepted rates yet (neutral)",
      },
    ],
    trucksReady: 1,
    laneTrips: 3,
    declaredLane: false,
    acceptancePct: null,
    onTimePct: null,
    rating: null,
    lastTripAt: null,
    activeTrips: 0,
    preferred: false,
    avgCostPaise: null,
    homeKm: 0,
    offerStatus: null,
    phoneMasked: "98XXXXXX01",
  };
}

/** In-memory dispatch desk: one confirmed booking, two candidates. */
export function createFakeDispatchApi() {
  const state = {
    booking: {
      id: "booking-d1",
      ref: "TB-BK-000101",
      status: "confirmed",
      pickupWindowStart: new Date(Date.now() + 20 * 3_600_000).toISOString(),
      pickupWindowEnd: null,
      truckTypeSlug: "truck-22ft",
      shipperName: "Om Steel Works",
      fromCity: "Erode",
      toCity: "Chennai",
      farePaise: FARE,
      targetPaise: 1_760_000,
      slaDueAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      offersPending: 0,
      offersTotal: 0,
      transporterName: null,
      transporterCostPaise: null,
      autoCascade: false,
      escalatedAt: null,
      material: "Steel coils",
      weightTonnes: 4,
    } as Omit<DispatchQueueItem, "status"> & { status: string },
    transporterId: null as string | null,
    truckId: null as string | null,
    driverId: null as string | null,
    candidates: [candidate("tr-1", "Erode Roadways", 54), candidate("tr-2", "Lane Carriers", 41)],
    offers: [] as BookingOffer[],
    offered: [] as { transporterIds: string[]; ratePaise: number; channel: string }[],
    responses: [] as OfferResponseInput[],
    approvals: [] as { offerId: string; reason: string }[],
    assigned: [] as { truckId: string; driverId: string }[],
    changes: [] as { truckId: string; driverId: string; reason: string }[],
    board: {
      open: true,
      setting: null,
      autoOpen: true,
      ratePaise: 1_760_000,
      rateSet: false,
      targetPaise: 1_760_000,
      acceptedOnPortal: false,
    } as LoadBoardState,
  };

  const accept = (offer: BookingOffer, rate: number) => {
    if (state.booking.status !== "offered") {
      throw new OpsError("unknown", "This load is already assigned to another transporter");
    }
    offer.status = "accepted";
    offer.acceptedRatePaise = rate;
    for (const other of state.offers) {
      if (other !== offer && (other.status === "pending" || other.status === "countered")) {
        other.status = "withdrawn";
        other.declineReason = "Already assigned";
      }
    }
    state.booking.status = "accepted";
    state.booking.transporterName = offer.transporterName;
    state.booking.transporterCostPaise = rate;
    state.transporterId = offer.transporterId;
  };
  const find = (id: string) => {
    const offer = state.offers.find((o) => o.id === id);
    if (!offer) throw new OpsError("not_found", "Offer not found");
    return offer;
  };

  const api: DispatchApi = {
    dispatchQueue: () =>
      Promise.resolve(
        state.booking.status === "assigned"
          ? []
          : [
              {
                ...state.booking,
                status: state.booking.status as DispatchQueueItem["status"],
                offersPending: state.offers.filter((o) => o.status === "pending").length,
                offersTotal: state.offers.length,
              },
            ],
      ),
    dispatchBooking: (_account, id) =>
      Promise.resolve(
        id === state.booking.id
          ? {
              id,
              ref: state.booking.ref,
              status: state.booking.status,
              pickupWindowStart: state.booking.pickupWindowStart,
              truckTypeSlug: state.booking.truckTypeSlug,
              shipperName: state.booking.shipperName,
              fromCity: state.booking.fromCity,
              toCity: state.booking.toCity,
              farePaise: FARE,
              transporterCostPaise: state.booking.transporterCostPaise,
              transporterId: state.transporterId,
              transporterName: state.booking.transporterName,
              truckId: state.truckId,
              vehicleNumber: state.truckId ? "TN33AB5011" : null,
              driverId: state.driverId,
              driverName: state.driverId ? "Murugan" : null,
            }
          : null,
      ),
    dispatchCandidates: () =>
      Promise.resolve(
        state.candidates.map((c) => ({
          ...c,
          offerStatus:
            state.offers.find((o) => o.transporterId === c.transporterId)?.status ?? null,
        })),
      ),
    bookingOffers: () => Promise.resolve([...state.offers]),
    offerBooking: ({ transporterIds, ratePaise, channel }) => {
      state.offered.push({ transporterIds, ratePaise, channel });
      for (const id of transporterIds) {
        const c = state.candidates.find((x) => x.transporterId === id);
        state.offers.unshift({
          id: `offer-${id}`,
          transporterId: id,
          transporterName: c?.name ?? id,
          transporterRef: c?.ref ?? "",
          phoneMasked: c?.phoneMasked ?? null,
          offeredRatePaise: ratePaise,
          counterRatePaise: null,
          acceptedRatePaise: null,
          channel,
          status: "pending",
          declineReason: null,
          callOutcome: null,
          callBackAt: null,
          expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
          respondedAt: null,
          createdAt: new Date().toISOString(),
          score: c?.score ?? null,
          batch: 1,
          approvalStatus: null,
        });
      }
      state.booking.status = "offered";
      return Promise.resolve(transporterIds.length);
    },
    recordOfferResponse: (input) =>
      new Promise<void>((resolve) => {
        state.responses.push(input);
        const offer = find(input.offerId);
        if (input.outcome === "accepted") accept(offer, offer.offeredRatePaise);
        else if (input.outcome === "declined") {
          offer.status = "declined";
          offer.declineReason = input.reason ?? null;
        } else if (input.outcome === "countered") {
          offer.status = "countered";
          offer.counterRatePaise = input.counterPaise ?? null;
        } else {
          offer.callOutcome = input.outcome;
          offer.callBackAt = input.callBackAt ?? null;
        }
        resolve();
      }),
    acceptCounter: (offerId) =>
      new Promise<void>((resolve) => {
        const offer = find(offerId);
        const counter = offer.counterRatePaise ?? 0;
        if (counter > MAX_COST && offer.approvalStatus !== "approved") {
          throw new OpsError(
            "unknown",
            "The counter leaves less than the minimum margin. Ask a team lead to approve it.",
          );
        }
        accept(offer, counter);
        resolve();
      }),
    requestCounterApproval: (offerId, reason) => {
      state.approvals.push({ offerId, reason });
      find(offerId).approvalStatus = "pending";
      return Promise.resolve("counter-appr-1");
    },
    withdrawOffer: (offerId, reason) => {
      const offer = find(offerId);
      offer.status = "withdrawn";
      offer.declineReason = reason;
      return Promise.resolve();
    },
    assignable: () =>
      Promise.resolve({
        trucks: [
          {
            id: "truck-1",
            vehicleNumber: "TN33AB5011",
            truckTypeSlug: "truck-22ft",
            status: "available",
            ok: true,
            reason: null,
          },
          {
            id: "truck-2",
            vehicleNumber: "TN33AB5012",
            truckTypeSlug: "truck-22ft",
            status: "available",
            ok: false,
            reason: "Documents not valid on the pickup date",
          },
        ],
        drivers: [
          {
            id: "driver-1",
            name: "Murugan",
            phoneMasked: "90XXXXXX11",
            languages: ["ta"],
            licenceExpiry: "2027-12-01",
            ok: true,
            reason: null,
          },
          {
            id: "driver-2",
            name: "Selvam",
            phoneMasked: "90XXXXXX13",
            languages: ["hi"],
            licenceExpiry: "2026-01-01",
            ok: false,
            reason: "Licence not valid on the pickup date",
          },
        ],
      }),
    assignTruck: (_booking, truckId, driverId) => {
      state.assigned.push({ truckId, driverId });
      state.booking.status = "assigned";
      state.truckId = truckId;
      state.driverId = driverId;
      return Promise.resolve();
    },
    changeAssignment: (_booking, truckId, driverId, reason) => {
      state.changes.push({ truckId, driverId, reason });
      state.truckId = truckId;
      state.driverId = driverId;
      return Promise.resolve();
    },
    listCounterApprovals: () =>
      Promise.resolve(
        state.offers
          .filter((o) => o.approvalStatus === "pending")
          .map((o) => ({
            id: "counter-appr-1",
            offerId: o.id,
            bookingId: state.booking.id,
            bookingRef: state.booking.ref,
            transporterName: o.transporterName,
            requestedByName: "Dispatch desk",
            counterPaise: o.counterRatePaise ?? 0,
            maxPaise: MAX_COST,
            targetPaise: 1_760_000,
            reason: state.approvals.at(-1)?.reason ?? "",
            createdAt: new Date().toISOString(),
          })),
      ),
    dispatchMetrics: () => Promise.resolve([]),
    loadBoard: () => Promise.resolve({ ...state.board }),
    setLoadBoard: (_id, open, ratePaise) => {
      if (ratePaise !== null && ratePaise >= MAX_COST)
        return Promise.reject(
          new OpsError("unknown", "The board rate must leave the minimum margin"),
        );
      state.board = {
        ...state.board,
        open,
        setting: open,
        ratePaise: ratePaise ?? state.board.targetPaise,
        rateSet: ratePaise !== null,
      };
      return Promise.resolve({ ...state.board });
    },
  };
  return { api, state };
}
