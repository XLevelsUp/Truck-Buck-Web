/**
 * Keyboard shortcuts. One table drives both the handlers and the `?` help
 * dialog, so the help can never drift from what the keys do.
 *
 * Bindings: "mod+k" (Ctrl on Windows/Linux, Cmd on macOS), single keys ("?",
 * "/"), and two-key sequences ("g l": press g, then l within 1 s).
 * Plain keys are ignored while typing in an input, textarea, select or
 * contenteditable element; "mod+" combinations always fire.
 */
import { navItems } from "@/lib/nav";

export interface Shortcut {
  keys: string;
  label: string;
  group:
    | "Global"
    | "Go to"
    | "Lists"
    | "Lead"
    | "Enquiries"
    | "Booking desk"
    | "Dispatch"
    | "Trips"
    | "Inbox"
    | "Tickets";
}

export const SHORTCUTS = [
  { keys: "mod+k", label: "Search: phone, name, GSTIN, booking, vehicle, ticket", group: "Global" },
  { keys: "/", label: "Search", group: "Global" },
  { keys: "n", label: "New booking", group: "Global" },
  { keys: "?", label: "Show keyboard shortcuts", group: "Global" },
  ...navItems.map((item) => ({ keys: item.shortcut, label: item.label, group: "Go to" as const })),
  { keys: "j", label: "Next row", group: "Lists" },
  { keys: "k", label: "Previous row", group: "Lists" },
  { keys: "Enter", label: "Open the selected row", group: "Lists" },
  { keys: "f", label: "Focus the filter box", group: "Lists" },
  { keys: "c", label: "New shipper (shippers list)", group: "Lists" },
  { keys: "o", label: "Show the file (verification desk)", group: "Lists" },
  { keys: "m", label: "Assign to me", group: "Lead" },
  { keys: "s", label: "Change status", group: "Lead" },
  { keys: "r", label: "Reveal contact details", group: "Lead" },
  { keys: "Escape", label: "Back to the list", group: "Lead" },
  { keys: "Enter", label: "Book the selected enquiry", group: "Enquiries" },
  { keys: "m", label: "Take the enquiry", group: "Enquiries" },
  { keys: "u", label: "Release it to the team queue", group: "Enquiries" },
  { keys: "x", label: "Mark contacted", group: "Enquiries" },
  { keys: "l", label: "Mark lost", group: "Enquiries" },
  { keys: "i", label: "New enquiry", group: "Enquiries" },
  { keys: "mod+Enter", label: "Confirm the booking", group: "Booking desk" },
  { keys: "j", label: "Next booking in the queue", group: "Dispatch" },
  { keys: "k", label: "Previous booking in the queue", group: "Dispatch" },
  { keys: "o", label: "Offer to the ticked transporters", group: "Dispatch" },
  { keys: "j", label: "Next trip", group: "Trips" },
  { keys: "k", label: "Previous trip", group: "Trips" },
  { keys: "Enter", label: "Open the trip's booking", group: "Trips" },
  { keys: "c", label: "Log a check-call", group: "Trips" },
  { keys: "e", label: "Raise an exception", group: "Trips" },
  { keys: "p", label: "Add the POD (once unloaded)", group: "Trips" },
  { keys: "j", label: "Next conversation", group: "Inbox" },
  { keys: "k", label: "Previous conversation", group: "Inbox" },
  { keys: "Enter", label: "Open the conversation", group: "Inbox" },
  { keys: "r", label: "Reply", group: "Inbox" },
  { keys: "t", label: "Use a template", group: "Inbox" },
  { keys: "a", label: "Take or hand over", group: "Inbox" },
  { keys: "e", label: "Close the conversation", group: "Inbox" },
  { keys: "mod+Enter", label: "Send the reply", group: "Inbox" },
  { keys: "m", label: "Take the ticket", group: "Tickets" },
  { keys: "e", label: "Solve the ticket", group: "Tickets" },
  { keys: "mod+Enter", label: "Add the note", group: "Tickets" },
] satisfies readonly Shortcut[];

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** Does a keydown event match a single (non-sequence) binding such as "mod+k" or "?"? */
export function matchesKey(event: KeyboardEvent, binding: string): boolean {
  const parts = binding.split("+");
  const key = parts.pop() ?? "";
  const wantsMod = parts.includes("mod");
  const hasMod = event.ctrlKey || event.metaKey;
  if (wantsMod !== hasMod) return false;
  if (!wantsMod && event.altKey) return false;
  return event.key.toLowerCase() === key.toLowerCase() || event.key === key;
}

const SEQUENCE_TIMEOUT_MS = 1000;

/**
 * Tracks a pending sequence prefix ("g"). Returns the completed binding
 * ("g l") when the second key arrives in time, otherwise null.
 */
export function createSequenceTracker(now: () => number = () => Date.now()) {
  let pending: { key: string; at: number } | null = null;
  return (key: string, sequences: readonly string[]): string | null => {
    const lower = key.toLowerCase();
    if (pending && now() - pending.at <= SEQUENCE_TIMEOUT_MS) {
      const candidate = `${pending.key} ${lower}`;
      pending = null;
      if (sequences.includes(candidate)) return candidate;
    }
    pending = sequences.some((s) => s.startsWith(`${lower} `)) ? { key: lower, at: now() } : null;
    return null;
  };
}
