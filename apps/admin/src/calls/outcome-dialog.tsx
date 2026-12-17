import { type FormEvent, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@truckbuck/ui/dialog";

import { SelectField } from "@/components/select-field";
import type { MyCall } from "@/data/calls-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";
import { TextField } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { istLocalToIso } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";
import { CATEGORIES } from "@/tickets/ticket-utils";

import { callLength, callTitle, likelyOutcome } from "./call-utils";

/** What came of the call. It stays until it is saved: the next call needs it (the database insists too). */
export function OutcomeDialog({ call }: { call: MyCall }) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const queryClient = useQueryClient();
  const [outcome, setOutcome] = useState(() => likelyOutcome(call));
  const [note, setNote] = useState("");
  const [bookingId, setBookingId] = useState(call.bookingId ?? "");
  const [callbackAt, setCallbackAt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const canOwn = usePermission("tickets.edit");
  const canTicket = usePermission("tickets.create") && call.partyType !== "unknown" && call.partyId;
  const [ticket, setTicket] = useState(false);
  const [category, setCategory] = useState("");
  const [subject, setSubject] = useState("");
  // Opened once, even when saving the outcome has to be tried again.
  const opened = useRef(false);

  const save = useMutation({
    mutationFn: async (input: Parameters<typeof api.setCallOutcome>[0]) => {
      if (ticket && !opened.current && call.partyType !== "unknown") {
        await api.createTicket({
          accountId: clientAccountId,
          category,
          priority: "normal",
          side: call.partyType,
          partyId: call.partyId,
          bookingId: input.bookingId,
          callId: call.id,
          subject: subject.trim(),
          description: input.note,
          take: canOwn,
          notify: true,
        });
        opened.current = true;
      }
      await api.setCallOutcome(input);
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.ticketsAll(clientAccountId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.callsAll(clientAccountId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.inboxAll(clientAccountId) }),
      ]),
    onError: (e) => setError(errorMessage(e)),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!outcome) return setError("Choose an outcome");
    const at = outcome === "callback" ? istLocalToIso(callbackAt) : null;
    if (outcome === "callback" && !at) return setError("Choose when to call back");
    if (ticket && (!category || subject.trim().length < 3))
      return setError("Say what the ticket is about");
    setError(null);
    save.mutate({
      callId: call.id,
      disposition: outcome,
      note: note.trim() || null,
      bookingId: bookingId || null,
      callbackAt: at,
    });
  };

  const talked =
    call.answeredAt && call.endedAt
      ? `Talked for ${callLength((Date.parse(call.endedAt) - Date.parse(call.answeredAt)) / 1000)}.`
      : "Nobody answered.";
  return (
    <Dialog open onOpenChange={() => setError("Save the outcome to close this")}>
      <DialogContent className="max-w-md gap-3 p-5">
        <DialogHeader>
          <DialogTitle className="text-lg">What came of the call?</DialogTitle>
          <DialogDescription className="text-sm">
            {callTitle(call)}. {talked}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" noValidate onSubmit={submit}>
          <div className="grid gap-1">
            <label htmlFor="call-outcome" className="text-sm font-medium">
              Outcome
            </label>
            <SelectField
              id="call-outcome"
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              className="w-full"
            >
              <option value="">Choose…</option>
              {call.dispositions.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.label}
                </option>
              ))}
            </SelectField>
          </div>
          {outcome === "callback" ? (
            <TextField
              id="call-back-at"
              type="datetime-local"
              label="Call back at (IST)"
              value={callbackAt}
              onChange={(e) => setCallbackAt(e.target.value)}
            />
          ) : null}
          {call.bookings.length > 0 ? (
            <div className="grid gap-1">
              <label htmlFor="call-booking" className="text-sm font-medium">
                About booking
              </label>
              <SelectField
                id="call-booking"
                value={bookingId}
                onChange={(e) => setBookingId(e.target.value)}
                className="w-full"
              >
                <option value="">None</option>
                {call.bookings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.ref} · {b.from_city ?? "?"} → {b.to_city ?? "?"}
                  </option>
                ))}
              </SelectField>
            </div>
          ) : null}
          <TextField
            id="call-note"
            label="Note (optional)"
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          {canTicket ? (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={ticket}
                onChange={(e) => setTicket(e.target.checked)}
              />
              Open a ticket about this call
            </label>
          ) : null}
          {ticket ? (
            <div className="grid gap-2">
              <SelectField
                aria-label="Ticket about"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">What is it about?</option>
                {CATEGORIES.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </SelectField>
              <TextField
                id="call-ticket-subject"
                label="Ticket subject"
                hint="They get this with the ticket number on WhatsApp."
                maxLength={200}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="submit" size="sm" loading={save.isPending}>
              Save outcome
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
