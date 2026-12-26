import type { Pilot, PilotApi } from "@/data/pilot-api";

/** A pilot that is off, with one unsorted report. */
export function createFakePilotApi() {
  const state = {
    reasons: [] as string[],
    pilot: {
      enabled: false,
      lanes: [],
      cities: [
        { slug: "chennai", name: "Chennai" },
        { slug: "coimbatore", name: "Coimbatore" },
      ],
      numbers: [],
      counts: { open: 1, critical: 0, unsorted: 1, today: 1 },
      reports: [
        {
          id: "report-1",
          reporterName: "Asha Textiles",
          side: "shipper",
          page: "/book",
          device: "Android phone",
          message: "The booking button does nothing",
          severity: null,
          status: "open",
          staffNote: null,
          createdAt: "2026-12-23T05:00:00Z",
        },
      ],
    } as Pilot,
  };
  const set = (next: Partial<Pilot>) => {
    state.pilot = { ...state.pilot, ...next };
    return Promise.resolve(state.pilot);
  };
  const api: PilotApi = {
    pilot: () => Promise.resolve(state.pilot),
    savePilot: (_account, input, reason) => {
      state.reasons.push(reason);
      return set(input);
    },
    addPilotNumber: (_account, { side, name, phone }) =>
      set({
        numbers: [
          ...state.pilot.numbers,
          {
            id: `number-${state.pilot.numbers.length + 1}`,
            side,
            name,
            phoneMasked: `******${phone.slice(-4)}`,
            joined: false,
          },
        ],
      }),
    removePilotNumber: (id, reason) => {
      state.reasons.push(reason);
      return set({ numbers: state.pilot.numbers.filter((n) => n.id !== id) });
    },
    updateProblemReport: (id, { severity, status, note }) => {
      const reports = state.pilot.reports.map((r) =>
        r.id === id ? { ...r, severity, status, staffNote: note || r.staffNote } : r,
      );
      const open = reports.filter((r) => r.status === "open");
      return set({
        reports,
        counts: {
          open: open.length,
          critical: open.filter((r) => r.severity === "critical").length,
          unsorted: open.filter((r) => r.severity === null).length,
          today: state.pilot.counts.today,
        },
      });
    },
  };
  return { api, state };
}
