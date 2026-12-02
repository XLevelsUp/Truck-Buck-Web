import type { StaffRole } from "@truckbuck/types/ops";

import type { Membership } from "@/auth/auth-provider";
import type { ConsoleApi, LeadDetail, LeadUpdate } from "@/data/console-api";

export const ACCOUNT_ID = "acc-1";

export function membership(role: StaffRole, overrides: Partial<Membership> = {}): Membership {
  return {
    staffId: `staff-${role}`,
    clientAccountId: ACCOUNT_ID,
    accountSlug: "truckbuck-sandbox",
    accountName: "TruckBuck Sandbox",
    isSandbox: true,
    role,
    fullName: "Asha Rao",
    email: "asha@truckbuck.test",
    teamId: null,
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
                id: current.id,
                ref: `LD-${current.ref}`,
                title: current.name,
                subtitle: `${current.phoneMasked} · quote · Pune`,
                status: current.status,
                createdAt: current.createdAt,
              },
            ]
          : [],
      ),
    auditFeed: () => Promise.resolve([]),
    listStaff: () => Promise.resolve([]),
    listTeams: () => Promise.resolve([]),
    saveStaff: () => Promise.resolve("staff-new"),
  };
  return { api, updates, reveals };
}
