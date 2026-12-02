import { roleLabel, type StaffRole, systemRolePermissions } from "@truckbuck/types/ops";

import type { Membership } from "@/auth/auth-provider";
import type {
  AgentStatus,
  ConsoleApi,
  KycDocument,
  LeadDetail,
  LeadUpdate,
  RecordRow,
} from "@/data/console-api";

export const ACCOUNT_ID = "acc-1";

export function membership(role: StaffRole, overrides: Partial<Membership> = {}): Membership {
  return {
    staffId: `staff-${role}`,
    clientAccountId: ACCOUNT_ID,
    accountSlug: "truckbuck-sandbox",
    accountName: "TruckBuck Sandbox",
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
    truckTypeSlug: "lcv-14ft",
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
    truck_type_slug: "lcv-14ft",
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
    transporter_contacts: [],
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
  const api: ConsoleApi = {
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
        query.includes("3210") || query.toLowerCase().includes("ramesh")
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
  };
}
