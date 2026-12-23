import type {
  ExceptionPlaybook,
  PodInput,
  TripBoardItem,
  TripDetail,
  TripPaperKind,
  TripPapers,
  TripsApi,
  TripState,
  TripUpdateInput,
} from "@/data/trips-api";
import { OpsError } from "@/lib/errors";

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const ahead = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

/** The forward path a trip follows; the fake allows only the next step. */
export const TRIP_PATH: TripState[] = [
  "assigned",
  "reached_pickup",
  "loaded",
  "in_transit",
  "reached_drop",
  "unloaded",
  "pod_collected",
];

const BREAKDOWN: ExceptionPlaybook = {
  exceptionType: "breakdown",
  label: "Breakdown",
  defaultSeverity: "high",
  slaMinutes: 60,
  blocksTrip: true,
  checklist: ["Driver and load safe", "Location and what is broken", "Tell the shipper"],
};

const PLAYBOOKS: ExceptionPlaybook[] = [
  BREAKDOWN,
  {
    exceptionType: "delay",
    label: "Delay",
    defaultSeverity: "medium",
    slaMinutes: 120,
    blocksTrip: false,
    checklist: ["Confirm the reason with the driver", "Get a new ETA"],
  },
];

function boardItem(
  bookingId: string,
  ref: string,
  status: TripState,
  extra: Partial<TripBoardItem>,
): TripBoardItem {
  return {
    bookingId,
    tripId: `trip-${bookingId}`,
    ref,
    status,
    exceptionFromState: null,
    shipperName: "Kaveri Textiles",
    fromCity: "Erode",
    toCity: "Chennai",
    pickupWindowStart: ahead(2),
    vehicleNumber: "TN33AB1234",
    driverName: "Murugan Selvam",
    driverPhoneMasked: "+91 ••••••0011",
    transporterName: "Erode Roadways",
    ownerId: null,
    ownerName: null,
    eta: null,
    delayRisk: "none",
    lastEventAt: null,
    lastSource: null,
    lastLocationText: null,
    lastLat: null,
    lastLng: null,
    nextCheckId: `cc-${bookingId}`,
    nextCheckDueAt: ahead(1),
    nextCheckRule: "before_pickup",
    overdue: false,
    openExceptions: 0,
    driverUpdatesToReview: 0,
    detentionMinutes: 0,
    podStatus: null,
    ...extra,
  };
}

/** In-memory trip tower: one trip waiting for pickup, one in transit and overdue. */
export function createFakeTripsApi() {
  const state = {
    trips: [
      boardItem("booking-t1", "TB-BK-000201", "assigned", {}),
      boardItem("booking-t2", "TB-BK-000202", "in_transit", {
        vehicleNumber: "KA01CD5678",
        driverName: "Ravi Kumar",
        driverPhoneMasked: "+91 ••••••0012",
        toCity: "Bengaluru",
        eta: ahead(6),
        delayRisk: "medium",
        lastEventAt: ago(5),
        lastSource: "call",
        lastLocationText: "Hosur",
        lastLat: 12.74,
        lastLng: 77.83,
        nextCheckDueAt: ago(1),
        nextCheckRule: "transit",
        overdue: true,
      }),
    ],
    updates: [] as TripUpdateInput[],
    exceptions: [] as {
      id: string;
      bookingId: string;
      type: string;
      notes: string;
      open: boolean;
    }[],
    pods: [] as {
      id: string;
      bookingId: string;
      input: PodInput;
      status: "pending" | "verified" | "rejected";
    }[],
    links: [] as { id: string; bookingId: string; revoked: boolean }[],
    /** Papers per booking; booking-t2 is on the road with its LR issued. */
    papers: {
      "booking-t2": {
        lr: { number: "TB-LR-000041", issuedAt: ago(30), signed: false, signedAt: null },
        canIssueLr: false,
        ewayBill: { number: null, validUntil: null, hasFile: false, at: null },
      },
    } as Record<string, TripPapers>,
    uploads: [] as { bookingId: string; folder: string; name: string }[],
    ewayRequests: [] as { bookingId: string; action: string; details: Record<string, string> }[],
    paperOpens: [] as { bookingId: string; kind: TripPaperKind }[],
    claims: [] as { bookingId: string; claim: boolean }[],
    canApprove: true,
  };

  const find = (bookingId: string) => {
    const trip = state.trips.find((t) => t.bookingId === bookingId);
    if (!trip) throw new OpsError("forbidden", "Booking not found");
    return trip;
  };

  const nextOf = (status: string) => {
    const i = TRIP_PATH.indexOf(status as TripState);
    return i >= 0 && i < TRIP_PATH.length - 2 ? TRIP_PATH[i + 1] : null;
  };

  const detail = (bookingId: string): TripDetail => {
    const t = find(bookingId);
    const next = t.status === "exception" ? t.exceptionFromState : nextOf(t.status);
    return {
      booking: {
        id: t.bookingId,
        ref: t.ref,
        status: t.status,
        exceptionFromState: t.exceptionFromState,
        statusChangedAt: ago(1),
        pickupWindowStart: t.pickupWindowStart,
        pickupWindowEnd: null,
        truckTypeSlug: "truck-22ft",
        material: "Cotton yarn",
        packages: 40,
        weightTonnes: 6,
        instructions: null,
        shipperName: t.shipperName,
        transporterName: t.transporterName,
        fromCity: t.fromCity,
        toCity: t.toCity,
        pickupAddress: "Gate 2, SIPCOT",
        dropAddress: "Ambattur Estate",
      },
      trip: {
        id: t.tripId,
        ownerId: t.ownerId,
        ownerName: t.ownerName,
        vehicleNumber: t.vehicleNumber,
        driverName: t.driverName,
        driverPhoneMasked: t.driverPhoneMasked,
        driverLanguages: ["ta"],
        eta: t.eta,
        delayRisk: t.delayRisk,
        lastEventAt: t.lastEventAt,
        lastSource: t.lastSource,
        lastLocationText: t.lastLocationText,
        lastLat: t.lastLat,
        lastLng: t.lastLng,
        startedAt: ago(3),
        reachedPickupAt: t.status === "assigned" ? null : ago(3),
        loadedAt: null,
        reachedDropAt: null,
        unloadedAt: t.status === "unloaded" || t.status === "pod_collected" ? ago(0.5) : null,
        detentionFreeHours: { pickup: 3, drop: 3 },
        detentionPickupMinutes: t.detentionMinutes,
        detentionDropMinutes: 0,
        detentionRatePaisePerHour: 0,
      },
      events: state.updates
        .filter((u) => u.bookingId === bookingId)
        .map((u, i) => ({
          id: `ev-${bookingId}-${i}`,
          kind: u.stateTo ? "status" : "note",
          state: u.stateTo ?? null,
          locationText: u.locationText ?? null,
          lat: null,
          lng: null,
          eta: u.eta ?? null,
          exceptionType: null,
          severity: null,
          source: u.source ?? "call",
          confidence: null,
          payload: u.note ? { text: u.note } : {},
          occurredAt: new Date().toISOString(),
          reviewedAt: null,
          by: "Trip agent",
        }))
        .reverse(),
      checkCalls: t.nextCheckId
        ? [
            {
              id: t.nextCheckId,
              dueAt: t.nextCheckDueAt ?? ahead(1),
              rule: t.nextCheckRule ?? "transit",
              doneAt: null,
              outcome: null,
              notes: null,
              assignedTo: t.ownerId,
              escalatedAt: null,
            },
          ]
        : [],
      exceptions: state.exceptions
        .filter((x) => x.bookingId === bookingId)
        .map((x) => {
          const pb = PLAYBOOKS.find((p) => p.exceptionType === x.type) ?? BREAKDOWN;
          return {
            id: x.id,
            exceptionType: x.type,
            label: pb.label,
            severity: pb.defaultSeverity,
            blocksTrip: pb.blocksTrip,
            ownerId: null,
            ownerName: null,
            dueAt: ahead(1),
            checklist: pb.checklist.map((item) => ({ item, done: false })),
            notes: x.notes,
            status: x.open ? ("open" as const) : ("resolved" as const),
            resolution: null,
            resolvedAt: null,
            raisedBySystem: false,
            ticketId: null,
            ticketRef: null,
            createdAt: new Date().toISOString(),
          };
        }),
      pods: state.pods
        .filter((p) => p.bookingId === bookingId)
        .map((p) => ({
          id: p.id,
          status: p.status,
          source: "agent",
          receivedBy: p.input.receivedBy,
          receivedAt: null,
          packagesReceived: p.input.packagesReceived ?? null,
          shortageNotes: p.input.shortageNotes ?? null,
          damageNotes: null,
          rejectionReason: null,
          verifiedAt: null,
          createdAt: new Date().toISOString(),
          submittedByMe: true,
          files: p.input.files.map((f, i) => ({
            id: `${p.id}-f${i}`,
            fileName: f.name,
            mimeType: f.type,
          })),
        })),
      trackingLinks: state.links
        .filter((l) => l.bookingId === bookingId)
        .map((l) => ({
          id: l.id,
          expiresAt: ahead(24 * 7),
          revokedAt: l.revoked ? new Date().toISOString() : null,
          createdAt: new Date().toISOString(),
          views: 0,
          lastViewedAt: null,
        })),
      moves: next ? [{ to: next, requiresReason: false, allowed: true }] : [],
      canApprove: state.canApprove,
      canEdit: true,
    };
  };

  const api: TripsApi = {
    tripBoard: () => Promise.resolve(state.trips.map((t) => ({ ...t }))),
    tripDetail: (bookingId) => Promise.resolve(detail(bookingId)),
    updateTrip: (input) => {
      const t = find(input.bookingId);
      if (input.stateTo) {
        if (input.stateTo !== nextOf(t.status)) {
          return Promise.reject(new OpsError("invalid", "That move is not allowed"));
        }
        t.status = input.stateTo;
      }
      state.updates.push(input);
      t.lastEventAt = new Date().toISOString();
      t.lastSource = input.source ?? "call";
      if (input.locationText) t.lastLocationText = input.locationText;
      if (input.eta) t.eta = input.eta;
      t.overdue = false;
      t.nextCheckDueAt = ahead(4);
      let exceptionId: string | null = null;
      if (input.issue) {
        exceptionId = `exc-${state.exceptions.length + 1}`;
        state.exceptions.push({
          id: exceptionId,
          bookingId: input.bookingId,
          type: input.issue.type,
          notes: input.issue.notes ?? input.note ?? "",
          open: true,
        });
        t.openExceptions += 1;
      }
      return Promise.resolve({ status: t.status, exceptionId });
    },
    claimTrip: (bookingId, claim) => {
      state.claims.push({ bookingId, claim });
      const t = find(bookingId);
      t.ownerId = claim ? "staff-1" : null;
      t.ownerName = claim ? "Test Agent" : null;
      return Promise.resolve();
    },
    rescheduleCheckCall: () => Promise.resolve(),
    exceptionPlaybooks: () => Promise.resolve(PLAYBOOKS),
    raiseException: (bookingId, type, _severity, notes) => {
      const t = find(bookingId);
      const id = `exc-${state.exceptions.length + 1}`;
      state.exceptions.push({ id, bookingId, type, notes, open: true });
      t.openExceptions += 1;
      if (PLAYBOOKS.find((p) => p.exceptionType === type)?.blocksTrip) {
        t.exceptionFromState = t.status;
        t.status = "exception";
      }
      return Promise.resolve(id);
    },
    updateException: () => Promise.resolve(),
    resolveException: (id) => {
      const x = state.exceptions.find((e) => e.id === id);
      if (x) {
        x.open = false;
        const t = find(x.bookingId);
        t.openExceptions -= 1;
        if (t.status === "exception" && t.exceptionFromState) {
          t.status = t.exceptionFromState as TripState;
          t.exceptionFromState = null;
        }
      }
      return Promise.resolve();
    },
    submitPod: (input) => {
      const t = find(input.bookingId);
      if (t.status !== "unloaded") {
        return Promise.reject(new OpsError("invalid", "A POD is added once the load is unloaded"));
      }
      const id = `pod-${state.pods.length + 1}`;
      state.pods.push({ id, bookingId: input.bookingId, input, status: "pending" });
      t.status = "pod_collected";
      t.podStatus = "pending";
      return Promise.resolve(id);
    },
    verifyPod: (podId, approve) => {
      const pod = state.pods.find((p) => p.id === podId);
      if (pod) {
        pod.status = approve ? "verified" : "rejected";
        if (approve) state.trips = state.trips.filter((t) => t.bookingId !== pod.bookingId);
      }
      return Promise.resolve();
    },
    podsToVerify: () =>
      Promise.resolve(
        state.pods
          .filter((p) => p.status === "pending")
          .map((p) => ({
            podId: p.id,
            bookingId: p.bookingId,
            ref: find(p.bookingId).ref,
            shipperName: "Kaveri Textiles",
            receivedBy: p.input.receivedBy,
            receivedAt: null,
            packagesReceived: p.input.packagesReceived ?? null,
            bookedPackages: 40,
            shortageNotes: p.input.shortageNotes ?? null,
            damageNotes: null,
            files: p.input.files.length,
            submittedBy: "Test Agent",
            submittedAt: new Date().toISOString(),
            submittedByMe: false,
          })),
      ),
    tripPapers: (bookingId) =>
      Promise.resolve(
        structuredClone(
          state.papers[bookingId] ?? {
            lr: null,
            canIssueLr: false,
            ewayBill: { number: null, validUntil: null, hasFile: false, at: null },
          },
        ),
      ),
    issueLr: (bookingId) => {
      const papers = state.papers[bookingId];
      if (!papers?.canIssueLr)
        return Promise.reject(new Error("The LR is issued once the truck is loaded"));
      papers.lr = {
        number: "TB-LR-000042",
        issuedAt: new Date().toISOString(),
        signed: false,
        signedAt: null,
      };
      papers.canIssueLr = false;
      return Promise.resolve("TB-LR-000042");
    },
    saveSignedLr: ({ bookingId, file }) => {
      const lr = state.papers[bookingId]?.lr;
      if (!lr) return Promise.reject(new Error("Issue the LR first"));
      state.uploads.push({ bookingId, folder: "lr-signed", name: file.name });
      Object.assign(lr, { signed: true, signedAt: new Date().toISOString() });
      return Promise.resolve();
    },
    saveEwayBill: ({ bookingId, number, validUntil, file }) => {
      const digits = number.replace(/\s/g, "");
      if (!/^\d{12}$/.test(digits))
        return Promise.reject(new Error("Enter the 12-digit e-way bill number"));
      const papers = (state.papers[bookingId] ??= {
        lr: null,
        canIssueLr: false,
        ewayBill: { number: null, validUntil: null, hasFile: false, at: null },
      });
      if (file) state.uploads.push({ bookingId, folder: "ewb", name: file.name });
      papers.ewayBill = {
        number: digits,
        validUntil: validUntil ?? null,
        hasFile: papers.ewayBill.hasFile || Boolean(file),
        at: new Date().toISOString(),
      };
      return Promise.resolve();
    },
    ewayDraft: (bookingId) => {
      const number = state.papers[bookingId]?.ewayBill.number ?? null;
      const sample = Boolean(number?.startsWith("9999"));
      return Promise.resolve({
        sample,
        canCreate: !number,
        canCancel: sample,
        canChangeVehicle: false,
        lastError: null,
        draft: {
          fromGstin: "27AAPFU0939F1ZV",
          goods: "Cotton bales",
          vehicleNumber: "TN38AB1234",
          fromPlace: "Coimbatore",
          toPlace: "Salem",
          fromPincode: "641001",
          toPincode: null,
        },
      });
    },
    requestEwayBill: (bookingId, action, details) => {
      state.ewayRequests.push({ bookingId, action, details: details ?? {} });
      const papers = state.papers[bookingId];
      if (!papers) return Promise.reject(new Error("Booking not found"));
      papers.ewayBill = {
        number: action === "cancel" ? null : "999900000001",
        validUntil: action === "cancel" ? null : "2099-01-01",
        hasFile: false,
        at: new Date().toISOString(),
      };
      return Promise.resolve();
    },
    tripPaperUrl: (bookingId, kind) => {
      state.paperOpens.push({ bookingId, kind });
      return Promise.resolve(`https://files.test/${kind}.pdf`);
    },
    podFileUrl: () =>
      Promise.resolve({ url: "https://files.test/pod.jpg", mimeType: "image/jpeg" }),
    createTrackingLink: (bookingId) => {
      const id = `link-${state.links.length + 1}`;
      state.links.push({ id, bookingId, revoked: false });
      return Promise.resolve({
        id,
        token: "tok123",
        url: "https://truckbuck.in/track/tok123",
        expiresAt: ahead(24 * 7),
      });
    },
    revokeTrackingLink: (id) => {
      const link = state.links.find((l) => l.id === id);
      if (link) link.revoked = true;
      return Promise.resolve();
    },
    subscribeTrips: () => () => undefined,
  };

  return { api, state };
}
