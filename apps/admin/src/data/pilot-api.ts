export type PilotSide = "shipper" | "owner";
export type ProblemSeverity = "critical" | "major" | "minor";
export type ProblemStatus = "open" | "fixed" | "closed";

export interface PilotLane {
  from: string;
  to: string;
}

export interface ProblemReport {
  id: string;
  reporterName: string | null;
  side: PilotSide;
  page: string | null;
  device: string | null;
  message: string;
  severity: ProblemSeverity | null;
  status: ProblemStatus;
  staffNote: string | null;
  createdAt: string;
}

export interface Pilot {
  enabled: boolean;
  lanes: PilotLane[];
  cities: { slug: string; name: string }[];
  numbers: { id: string; side: PilotSide; name: string; phoneMasked: string; joined: boolean }[];
  counts: { open: number; critical: number; unsorted: number; today: number };
  /** Open first, critical at the top. */
  reports: ProblemReport[];
}

/** Every change returns the page's new state. */
export interface PilotApi {
  pilot: (accountId: string) => Promise<Pilot>;
  savePilot: (
    accountId: string,
    input: { enabled: boolean; lanes: PilotLane[] },
    reason: string,
  ) => Promise<Pilot>;
  addPilotNumber: (
    accountId: string,
    input: { side: PilotSide; name: string; phone: string },
  ) => Promise<Pilot>;
  removePilotNumber: (id: string, reason: string) => Promise<Pilot>;
  updateProblemReport: (
    id: string,
    input: { severity: ProblemSeverity; status: ProblemStatus; note: string },
  ) => Promise<Pilot>;
}
