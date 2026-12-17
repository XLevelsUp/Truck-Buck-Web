import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@truckbuck/ui/toaster";
import { formatINR } from "@truckbuck/utils";

import { queryKeys } from "@/data/query-keys";
import type {
  AdjustmentKind,
  TicketPriority,
  TicketRow,
  TicketTimelineEntry,
} from "@/data/tickets-api";
import { errorMessage } from "@/directory/directory-utils";
import { formatDue, humanize } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

export const CATEGORIES: [string, string][] = [
  ["delay", "Delay"],
  ["damage_shortage", "Damage or shortage"],
  ["payment", "Payment"],
  ["invoice_correction", "Invoice correction"],
  ["booking_change", "Booking change"],
  ["document_issue", "Document issue"],
  ["driver_behaviour", "Driver behaviour"],
  ["dispute", "Dispute"],
  ["app_help", "App help"],
  ["other", "Other"],
];
export const categoryLabel = (key: string) =>
  CATEGORIES.find(([k]) => k === key)?.[1] ?? humanize(key);

export const PRIORITIES: TicketPriority[] = ["urgent", "high", "normal", "low"];

/** Who has been alerted, from the second level up (the first only warns the owner). */
const LEVELS: Record<number, string> = { 2: "team leads", 3: "ops managers", 4: "super admins" };
export const levelLabel = (level: number): string | null => LEVELS[level] ?? null;

export const moneyLabel = (kind: AdjustmentKind): string =>
  kind === "credit_shipper" ? "Credit the shipper" : "Deduct from the transporter";

const MONEY_STEPS: Record<string, string> = {
  proposed: "Proposed",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  applied: "Applied by finance",
  credit_note_requested: "Credit note prepared",
  credit_note_rejected: "Credit note rejected",
};

type Deadlines = Pick<TicketRow, "status" | "dueAt" | "replyDueAt" | "firstRepliedAt">;

/** The deadline that matters now: the first reply until it is given, then the solution. */
export function ticketDue(t: Deadlines, now: Date): { text: string; overdue: boolean } {
  if (t.status === "resolved" || t.status === "closed") return { text: "—", overdue: false };
  if (
    !t.firstRepliedAt &&
    t.replyDueAt &&
    (!t.dueAt || Date.parse(t.replyDueAt) <= Date.parse(t.dueAt))
  ) {
    const reply = formatDue(t.replyDueAt, now);
    const solve = t.dueAt ? formatDue(t.dueAt, now) : null;
    // Both missed: the solution is the worse news.
    if (solve?.overdue) return { text: `Solve: ${solve.text}`, overdue: true };
    return { text: `Reply: ${reply.text}`, overdue: reply.overdue };
  }
  if (!t.dueAt) return { text: "Clock stopped", overdue: false };
  const due = formatDue(t.dueAt, now);
  return { text: `Solve: ${due.text}`, overdue: due.overdue };
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

/** One timeline line in plain words, without its free text. */
export function timelineTitle(e: TicketTimelineEntry): string {
  const p = e.payload;
  switch (e.kind) {
    case "note":
      if (typeof p.score === "number") return `They gave ${p.score} of 5`;
      return e.internal ? "Note" : "Told the customer";
    case "assignment":
      return text(p.toName) ? `Given to ${text(p.toName)}` : "Put back to unassigned";
    case "status":
      return text(p.to) && text(p.from)
        ? `${humanize(String(p.from))} → ${humanize(String(p.to)).toLowerCase()}`
        : text(p.to)
          ? "Opened"
          : "Changed";
    case "escalation": {
      if (p.step === "reply") return "No first reply in time";
      const who = typeof p.level === "number" ? levelLabel(p.level) : null;
      if (p.step === "asked") return `Asked ${who ?? "the next level"} for help`;
      return who ? `Late: ${who} alerted` : "Soon late: owner warned";
    }
    case "decision": {
      const step = MONEY_STEPS[String(p.step)] ?? "Money";
      if (typeof p.amountPaise !== "number") return step;
      const what = p.money === "deduct_transporter" ? "deduction" : "credit";
      return `${step}: ${what} of ${formatINR(p.amountPaise)}`;
    }
    case "call":
      return `${p.direction === "inbound" ? "Call from them" : "Call to them"}${
        text(p.outcome) ? `: ${humanize(String(p.outcome)).toLowerCase()}` : ""
      }`;
    case "whatsapp":
    case "sms":
    case "email": {
      const channel = e.kind === "whatsapp" ? "WhatsApp" : e.kind === "sms" ? "SMS" : "Email";
      return p.direction === "inbound"
        ? `${channel} from them`
        : `${channel} to them${text(p.status) ? ` (${humanize(String(p.status)).toLowerCase()})` : ""}`;
    }
    case "trip":
      return p.event === "exception"
        ? `Trip exception: ${humanize(text(p.exception) ?? "other").toLowerCase()}`
        : `Trip: ${humanize(String(p.state ?? p.event)).toLowerCase()}`;
    case "pod":
      return `POD ${humanize(String(p.status)).toLowerCase()}`;
    default:
      return humanize(e.kind);
  }
}

/** A ticket write: refreshes the lists, the ticket and its records, and says what happened. */
export function useTicketWrite<A, R = void>(run: (args: A) => Promise<R>, done: (r: R) => string) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const account = useActiveMembership().clientAccountId;
  return useMutation({
    mutationFn: run,
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.ticketsAll(account) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.recordsAll(account, "tickets") }),
      ]);
      toast({ title: done(result), variant: "success" });
    },
    onError: (e) => toast({ title: "Not saved", description: errorMessage(e), variant: "danger" }),
  });
}
