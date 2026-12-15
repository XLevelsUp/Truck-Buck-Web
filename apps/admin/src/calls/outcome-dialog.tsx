import { type FormEvent, useState } from "react";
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
import { istLocalToIso } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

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

  const save = useMutation({
    mutationFn: (input: Parameters<typeof api.setCallOutcome>[0]) => api.setCallOutcome(input),
    onSuccess: () =>
      Promise.all([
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
