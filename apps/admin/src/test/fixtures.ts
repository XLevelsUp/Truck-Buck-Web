import { roleLabel, type StaffRole, systemRolePermissions } from "@truckbuck/types/ops";

import type { Membership } from "@/auth/auth-provider";
import type {
  AgentStatus,
  BookingDraft,
  ConsoleApi,
  DeskApi,
  EnquiryStatus,
  FareApproval,
  KycDocument,
  LeadDetail,
  LeadUpdate,
  OwnerAccess,
  Place,
  QuoteRequest,
  RecordRow,
} from "@/data/console-api";
import { OpsError } from "@/lib/errors";

import { createFakeCallsApi } from "./calls-fixtures";
import { createFakeCommsApi } from "./comms-fixtures";
import { createFakeDispatchApi } from "./dispatch-fixtures";
import { createFakeFinanceApi } from "./finance-fixtures";
import { createFakePilotApi } from "./pilot-fixtures";
import { createFakeTicketsApi } from "./tickets-fixtures";
import { createFakeTripsApi } from "./trips-fixtures";

export const ACCOUNT_ID = "acc-1";

export function membership(role: StaffRole, overrides: Partial<Membership> = {}): Membership {
  return {
    staffId: `staff-${role}`,
    clientAccountId: ACCOUNT_ID,
    accountSlug: "truckbuck-sandbox",
    accountName: "Truck Buck Sandbox",
    isSandbox: true,
    roleId: `role-${role}`,
    roleKey: role,
    roleName: roleLabel(role),
    permissions: systemRolePermissions(role),
    fullName: "Asha Rao",
    email: "asha@truckbuck.test",
    teamId: null,
    idleTimeoutMinutes: 30,
    ...overrides,
  };
}

export function leadDetail(overrides: Partial<LeadDetail> = {}): LeadDetail {
  return {
    id: "lead-1",
    ref: 1042,
    createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    updatedAt: new Date().toISOString(),
    type: "quote",
    name: "Ramesh Sharma",
    phoneMasked: "+91 •••••• 3210",
    emailMasked: null,
    company: "Om Steel Works",
    city: "Pune",
    status: "contacted",
    assignedTo: null,
    isTest: true,
    clientAccountId: ACCOUNT_ID,
    truckTypeSlug: "truck-22ft",
    pickupDate: null,
    weightTonnes: 4,
    material: "Steel coils",
    distanceKm: 148,
    fareMinPaise: 800_000,
    fareMaxPaise: 950_000,
    pickup: { label: "Chakan, Pune" },
    drop: { label: "Bhiwandi, Thane" },
    details: {},
    sourcePath: "/",
    locale: "en",
    consentContact: true,
    utm: {},
    ...overrides,
  };
}

/** In-memory ConsoleApi: records writes, enforces nothing (the database does that). */
export function createFakeApi(lead: LeadDetail = leadDetail()) {
  const updates: LeadUpdate[] = [];
  const reveals: { id: string; reason: string }[] = [];
  let current = lead;
  let booking: RecordRow = {
    id: "booking-1",
    ref: "TB-BK-000001",
    status: "in_transit",
    pickup_window_start: new Date().toISOString(),
    truck_type_slug: "truck-22ft",
    material: "Steel coils",
    shipper_fare_paise: 2_000_000,
    margin_paise: 300_000,
    updated_at: new Date().toISOString(),
    shipper: { id: "shipper-1", ref: "TB-SH-000001", name: "Om Steel Works" },
    transporter: { id: "tr-1", ref: "TB-TR-000001", name: "Transport Co 1" },
    booking_stops: [],
  };
  const transporter: RecordRow = {
    id: "tr-1",
    ref: "TB-TR-000001",
    name: "Transport Co 1",
    owner_name: "Murugan",
    home_city: "Chennai",
    status: "under_review",
    status_reason: null,
    fleet_size: 2,
    rating: null,
    service_lanes: [],
    preferred_truck_types: [],
    transporter_contacts: [
      {
        id: "contact-1",
        name: "Murugan",
        phone_masked: "98•••••210",
        preferred_language: "ta",
        is_primary: true,
      },
    ],
    trucks: [],
    drivers: [],
  };
  const shipper: RecordRow = {
    id: "shipper-1",
    ref: "TB-SH-000001",
    name: "Om Steel Works",
    status: "active",
    tags: [],
    usual_lanes: [],
    shipper_contacts: [],
    shipper_addresses: [],
  };
  const records: Record<string, RecordRow> = {
    bookings: booking,
    transporters: transporter,
    shippers: shipper,
  };
  let ownerAccess: OwnerAccess[] = [];
  let documents: KycDocument[] = [
    {
      id: "doc-1",
      ownerType: "transporter",
      ownerId: "tr-1",
      ownerLabel: "Transport Co 1",
      docType: "pan",
      number: "ABCPE1234F",
      expiresOn: null,
      status: "pending",
      fileName: "pan.pdf",
      mimeType: "application/pdf",
      uploadedVia: "agent",
      reviewDueAt: new Date(Date.now() + 3_600_000).toISOString(),
      reviewedAt: null,
      createdAt: new Date().toISOString(),
    },
  ];
  const reviews: { documentId: string; decision: string; reason?: string }[] = [];
  const quickCreates: { name: string; phone: string; city: string }[] = [];
  const statusChanges: { id: string; status: string; reason?: string }[] = [];
  const bankRequests: { transporterId: string; reason: string }[] = [];
  let status: AgentStatus = "offline";
  const exports: string[] = [];
  const transitions: { id: string; to: string; reason?: string }[] = [];
  // Booking desk (phase 4).
  const desk = {
    enquiries: [
      {
        id: "enq-1",
        ref: "TB-EN-000001",
        source: "website" as const,
        contactName: "Kaveri Mills",
        phoneMasked: "+91 •••••• 3210",
        pickupText: "Erode",
        dropText: "Chennai",
        truckTypeSlug: "truck-22ft",
        pickupDate: null,
        status: "new" as EnquiryStatus,
        assignedTo: null as string | null,
        assigneeName: null as string | null,
        firstContactDueAt: new Date(Date.now() - 60_000).toISOString(),
        createdAt: new Date(Date.now() - 20 * 60_000).toISOString(),
        shipperId: null,
      },
    ],
    claims: [] as { id: string; claim: boolean }[],
    priced: [] as QuoteRequest[],
    bookings: [] as BookingDraft[],
    approvals: [] as { quoteId: string; farePaise: number; reason: string }[],
    approvalStatus: null as FareApproval["status"] | null,
    sent: [] as { quoteId: string; farePaise: number }[],
    cancels: [] as { id: string; reason: string; chargePaise: number | null }[],
    /** The slab charge the quote returns (sample). */
    cancelQuotePaise: 0,
  };
  const SUGGESTED = 2_000_000;
  const FLOOR = 1_900_000;
  const places: Record<string, Place> = {
    "area:erode": {
      placeId: "area:erode",
      label: "Erode, Tamil Nadu",
      city: "Erode",
      lat: 11.34,
      lng: 77.72,
    },
    "area:chennai": {
      placeId: "area:chennai",
      label: "Chennai, Tamil Nadu",
      city: "Chennai",
      lat: 13.08,
      lng: 80.27,
    },
    "area:bengaluru": {
      placeId: "area:bengaluru",
      label: "Bengaluru, Karnataka",
      city: "Bengaluru",
      lat: 12.97,
      lng: 77.59,
    },
  };
  const approval = (): FareApproval | null =>
    desk.approvals.length && desk.approvalStatus
      ? {
          id: "appr-1",
          quoteId: "quote-1",
          quoteRef: "TB-QT-000001",
          route: "Erode to Chennai",
          requestedByName: "Shipper desk",
          requestedFarePaise: desk.approvals.at(-1)?.farePaise ?? 0,
          floorPaise: FLOOR,
          suggestedPaise: SUGGESTED,
          reason: desk.approvals.at(-1)?.reason ?? "",
          status: desk.approvalStatus,
          decisionNote: null,
          createdAt: new Date().toISOString(),
        }
      : null;
  const deskApi: DeskApi = {
    listCities: () =>
      Promise.resolve([
        { slug: "bengaluru", name: "Bengaluru", state: "Karnataka", aliases: ["Bangalore"] },
        { slug: "delhi", name: "Delhi", state: "Delhi", aliases: ["New Delhi"] },
      ]),
    listTruckTypes: () =>
      Promise.resolve([
        { slug: "truck-22ft", name: "Truck 22 ft", payloadTonnes: 9 },
        { slug: "mcv-20ft", name: "Truck 20 ft", payloadTonnes: 7 },
      ]),
    listEnquiryInbox: (_account, scope, staffId) =>
      Promise.resolve(
        desk.enquiries.filter((e) =>
          scope === "mine"
            ? e.assignedTo === staffId
            : scope === "queue"
              ? e.assignedTo === null
              : true,
        ),
      ),
    createEnquiry: () => Promise.resolve("enq-new"),
    claimEnquiry: (id, claim) => {
      desk.claims.push({ id, claim });
      const e = desk.enquiries.find((x) => x.id === id);
      if (e) {
        e.assignedTo = claim ? "staff-shipper_agent" : null;
        e.assigneeName = claim ? "Shipper desk" : null;
      }
      return Promise.resolve();
    },
    setEnquiryStatus: (id, status) => {
      const e = desk.enquiries.find((x) => x.id === id);
      if (e) e.status = status;
      return Promise.resolve();
    },
    getEnquiry: (_account, id) => Promise.resolve(desk.enquiries.find((e) => e.id === id) ?? null),
    placeSuggestions: (_account, query) =>
      Promise.resolve(
        Object.values(places)
          .filter((p) => p.city.toLowerCase().startsWith(query.trim().toLowerCase()))
          .map((p) => ({ placeId: p.placeId ?? "", primary: p.city, secondary: "Tamil Nadu" })),
      ),
    placeDetails: (_account, placeId) => {
      const place = places[placeId];
      return place
        ? Promise.resolve(place)
        : Promise.reject(new OpsError("unknown", "Place not found"));
    },
    priceTrip: (request) => {
      desk.priced.push(request);
      return Promise.resolve({
        id: "quote-1",
        ref: "TB-QT-000001",
        validUntil: null,
        suggestedFarePaise: SUGGESTED,
        floorPaise: FLOOR,
        fareLimitPct: 5,
        targetCostPaise: 1_760_000,
        gstPct: 5,
        distanceKm: 397,
        distanceSource: "approximate",
        transitHours: { min: 9, max: 12 },
        contract: false,
        basis: "market",
        website: {
          ratePaise: Math.round(SUGGESTED * 1.05),
          lowPaise: 1_890_000,
          highPaise: 2_310_000,
          basis: "market",
          tripCount: 7,
          lastTripDate: "2026-12-18",
        },
      });
    },
    shipperContext: () =>
      Promise.resolve({
        id: "shipper-1",
        ref: "TB-SH-000001",
        name: "Om Steel Works",
        status: "active",
        notes: "Gate closes at 6 pm",
        creditEnabled: false,
        creditTermsDays: 15,
        creditLimitPaise: 50_000_000,
        preferredLanguage: "ta",
        duesPaise: 1_250_000,
        recent: [],
        preferredTransporters: [{ id: "tr-1", name: "Transport Co 1", trips: 4 }],
        addresses: [
          {
            id: "addr-1",
            label: "Factory",
            address: "SIPCOT Gate 2, Erode",
            city: "Erode",
            lat: 11.34,
            lng: 77.72,
            placeId: null,
          },
        ],
      }),
    createBooking: (draft) => {
      if (draft.farePaise < FLOOR && desk.approvalStatus !== "approved") {
        return Promise.reject(
          new OpsError("unknown", "Fare is below your limit. Ask a team lead to approve it."),
        );
      }
      desk.bookings.push(draft);
      return Promise.resolve(
        Array.from({ length: draft.quantity }, (_, i) => `booking-new-${i + 1}`),
      );
    },
    bookingTemplate: () =>
      Promise.resolve({
        shipperId: "shipper-1",
        shipperName: "Om Steel Works",
        truckTypeSlug: "truck-22ft",
        material: "Steel coils",
        weightTonnes: 4,
        packages: null,
        loadingBy: "shipper",
        unloadingBy: null,
        instructions: null,
        paymentTermsDays: 15,
        pickup: { address: "SIPCOT Gate 2, Erode", city: "Erode", lat: 11.34, lng: 77.72 },
        drop: { address: "Ambattur, Chennai", city: "Chennai", lat: 13.08, lng: 80.27 },
      }),
    requestFareApproval: (quoteId, farePaise, reason) => {
      desk.approvals.push({ quoteId, farePaise, reason });
      desk.approvalStatus = "pending";
      return Promise.resolve("appr-1");
    },
    latestFareApproval: () => Promise.resolve(approval()),
    listFareApprovals: () =>
      Promise.resolve(desk.approvalStatus === "pending" ? [approval()!] : []),
    decideFareApproval: (_id, approve) => {
      desk.approvalStatus = approve ? "approved" : "rejected";
      return Promise.resolve();
    },
    sendQuote: (quoteId, farePaise) => {
      desk.sent.push({ quoteId, farePaise });
      return Promise.resolve({ ref: "TB-QT-000001", url: null });
    },
    bookingBoard: () =>
      Promise.resolve([
        {
          id: "booking-1",
          ref: "TB-BK-000001",
          status: "confirmed",
          pickupWindowStart: new Date().toISOString(),
          truckTypeSlug: "truck-22ft",
          shipperName: "Om Steel Works",
          fromCity: "Erode",
          toCity: "Chennai",
          farePaise: 2_000_000,
          slaDueAt: new Date(Date.now() - 60_000).toISOString(),
        },
      ]),
    bookingTimeline: () =>
      Promise.resolve([
        {
          at: new Date().toISOString(),
          kind: "status",
          title: "Booking created (confirmed)",
          detail: null,
          actor: "Shipper desk",
        },
      ]),
    cancellationQuote: () =>
      Promise.resolve({
        allowed: true,
        chargePaise: desk.cancelQuotePaise,
        label: desk.cancelQuotePaise ? "After the truck is assigned" : "Before a truck is assigned",
        sample: true,
      }),
    cancelBooking: (id, reason, chargePaise) => {
      desk.cancels.push({ id, reason, chargePaise });
      return Promise.resolve();
    },
  };
  const dispatch = createFakeDispatchApi();
  const trips = createFakeTripsApi();
  const comms = createFakeCommsApi();
  const calls = createFakeCallsApi();
  const finance = createFakeFinanceApi();
  const tickets = createFakeTicketsApi();
  const pilot = createFakePilotApi();
  const api: ConsoleApi = {
    ...deskApi,
    ...dispatch.api,
    ...trips.api,
    ...comms.api,
    ...calls.api,
    ...finance.api,
    ...tickets.api,
    ...pilot.api,
    decideFareApproval: (id, approve, note) => {
      if (id === "counter-appr-1") {
        for (const o of dispatch.state.offers) {
          if (o.approvalStatus === "pending") o.approvalStatus = approve ? "approved" : "rejected";
        }
        return Promise.resolve();
      }
      return deskApi.decideFareApproval(id, approve, note);
    },
    listLeads: () => Promise.resolve({ rows: [current], total: 1 }),
    getLead: (_account, id) => Promise.resolve(id === current.id ? current : null),
    leadStatusCounts: () =>
      Promise.resolve({ new: 3, contacted: 1, converted: 0, lost: 0, spam: 0 }),
    updateLead: (update) => {
      updates.push(update);
      current = {
        ...current,
        ...(update.status ? { status: update.status } : {}),
        ...(update.assignedTo !== undefined ? { assignedTo: update.assignedTo } : {}),
      };
      return Promise.resolve();
    },
    revealLeadContact: (id, reason) => {
      reveals.push({ id, reason });
      return Promise.resolve({ phone: "+919876543210", email: null });
    },
    search: (_account, query) =>
      Promise.resolve(
        query === "9876500001"
          ? [
              {
                kind: "shipper" as const,
                targetPath: "/shippers/shipper-1",
                ref: "TB-SH-000001",
                title: "Om Steel Works",
                subtitle: "Erode",
                status: "active",
                updatedAt: current.createdAt,
              },
            ]
          : query.includes("3210") || query.toLowerCase().includes("ramesh")
            ? [
                {
                  kind: "lead" as const,
                  targetPath: `/leads/${current.id}`,
                  ref: `LD-${current.ref}`,
                  title: current.name,
                  subtitle: `${current.phoneMasked} · quote · Pune`,
                  status: current.status,
                  updatedAt: current.createdAt,
                },
                {
                  kind: "booking" as const,
                  targetPath: "/bookings/booking-1",
                  ref: "TB-BK-000001",
                  title: "Om Steel Works",
                  subtitle: "In transit · 02 Dec",
                  status: "in_transit",
                  updatedAt: current.createdAt,
                },
              ].filter((result) => result.kind === "lead" || query.toLowerCase().includes("ramesh"))
            : [],
      ),
    auditFeed: () => Promise.resolve([]),
    listStaff: () => Promise.resolve([]),
    listTeams: () => Promise.resolve([]),
    listRoles: () => Promise.resolve([]),
    saveStaff: () => Promise.resolve("staff-new"),
    listRecords: (params) =>
      Promise.resolve({
        rows: params.screen === "bookings" ? [booking] : [],
        total: params.screen === "bookings" ? 1 : 0,
      }),
    getRecord: (_account, screen, id) => {
      const row = screen === "bookings" ? booking : records[screen];
      return Promise.resolve(row && row.id === id ? row : null);
    },
    exportRecords: (params) => {
      exports.push(params.screen);
      return Promise.resolve(params.screen === "bookings" ? [booking] : []);
    },
    transitionBooking: (id, to, reason) => {
      transitions.push({ id, to, ...(reason ? { reason } : {}) });
      booking = { ...booking, status: to };
      return Promise.resolve();
    },
    myStatus: () => Promise.resolve(status),
    setStatus: (next) => {
      status = next;
      return Promise.resolve();
    },
    listNotifications: () => Promise.resolve([]),
    markNotificationsRead: () => Promise.resolve(),
    subscribeNotifications: () => () => undefined,
    listSavedViews: () => Promise.resolve([]),
    saveView: () => Promise.resolve(),
    deleteView: () => Promise.resolve(),
    recordSession: () => Promise.resolve(),
    listSessions: () => Promise.resolve([]),
    forceLogout: () => Promise.resolve(),
    inviteStaff: () => Promise.resolve("invited"),
    saveRole: () => Promise.resolve("role-new"),
    listSettings: () => Promise.resolve([]),
    saveSetting: () => Promise.resolve(),
    listHolidays: () => Promise.resolve([]),
    addHoliday: () => Promise.resolve(),

    quickCreateShipper: (_account, input) => {
      quickCreates.push(input);
      return Promise.resolve({ shipperId: "shipper-1", existing: false });
    },
    listDocumentTypes: () =>
      Promise.resolve([
        {
          key: "pan",
          label: "PAN card",
          ownerTypes: ["transporter", "shipper"],
          expiryRequired: false,
          blocksDispatch: false,
          checklist: ["PAN format valid", "Name matches legal name"],
        },
        {
          key: "insurance",
          label: "Insurance",
          ownerTypes: ["truck"],
          expiryRequired: true,
          blocksDispatch: true,
          checklist: ["Vehicle number matches", "Not expired"],
        },
      ]),
    listDocuments: (_account, { ownerId }) =>
      Promise.resolve(documents.filter((d) => d.ownerId === ownerId)),
    verificationQueue: (_account, queueStatus) =>
      Promise.resolve(documents.filter((d) => d.status === queueStatus)),
    uploadDocument: () => Promise.resolve("doc-new"),
    openDocument: () => Promise.resolve({ url: "about:blank", mimeType: "application/pdf" }),
    reviewDocument: ({ documentId, decision, reason }) => {
      reviews.push({ documentId, decision, ...(reason ? { reason } : {}) });
      documents = documents.map((d) => (d.id === documentId ? { ...d, status: decision } : d));
      return Promise.resolve();
    },
    setTransporterStatus: (id, next, reason) => {
      statusChanges.push({ id, status: next, ...(reason ? { reason } : {}) });
      records.transporters = { ...transporter, status: next };
      return Promise.resolve();
    },
    transporterStats: () =>
      Promise.resolve({
        offers: 4,
        accepted: 3,
        acceptancePct: 75,
        trips: 2,
        onTimePct: 100,
        trucks: 2,
        dispatchableTrucks: 1,
      }),
    addTruck: () => Promise.resolve("truck-new"),
    addDriver: () => Promise.resolve("driver-new"),
    listBankAccounts: () => Promise.resolve([]),
    pendingBankChanges: () => Promise.resolve([]),
    requestBankChange: (input) => {
      bankRequests.push({ transporterId: input.transporterId, reason: input.reason });
      return Promise.resolve("bank-new");
    },
    decideBankChange: () => Promise.resolve(),
    runKycCheck: ({ kind }) =>
      Promise.resolve({
        id: "kyc-1",
        kind,
        provider: "mock",
        status: "verified",
        summary: {},
        createdAt: new Date().toISOString(),
      }),
    listKycChecks: () => Promise.resolve([]),
    findDuplicates: () => Promise.resolve([]),
    mergeRecords: () => Promise.resolve({}),
    relatedRows: () => Promise.resolve([]),
    ownerAccess: () => Promise.resolve(structuredClone(ownerAccess)),
    grantOwnerAccess: (_transporter, contactId) => {
      if (ownerAccess.some((a) => a.id === `access-${contactId}`))
        return Promise.reject(
          new OpsError("invalid", "This number already has portal access", "duplicate"),
        );
      ownerAccess.push({
        id: `access-${contactId}`,
        phoneMasked: "98•••••210",
        contact: "Murugan",
        joined: false,
        claimedAt: null,
        createdAt: new Date().toISOString(),
      });
      return Promise.resolve(structuredClone(ownerAccess));
    },
    revokeOwnerAccess: (id) => {
      ownerAccess = ownerAccess.filter((a) => a.id !== id);
      return Promise.resolve(structuredClone(ownerAccess));
    },
  };
  return {
    api,
    updates,
    reveals,
    exports,
    transitions,
    reviews,
    quickCreates,
    statusChanges,
    bankRequests,
    desk,
    get ownerAccess() {
      return ownerAccess;
    },
    dispatch: dispatch.state,
    trips: trips.state,
    comms: comms.state,
    calls: calls.state,
    finance: finance.state,
    tickets: tickets.state,
    pilot: pilot.state,
  };
}
