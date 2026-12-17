import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import type { CheckCallOutcome, Severity, TripDetail, TripUpdateInput } from "@/data/trips-api";
import { errorMessage } from "@/directory/directory-utils";
import { INPUT_CLASS, TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { istLocalToIso } from "@/lib/format";

import { allowedMoves, OUTCOMES, ruleLabel, stateLabel } from "./trip-utils";

const SEVERITIES: Severity[] = ["low", "medium", "high", "critical"];

/**
 * One form for a check-call or any trip update: what the driver said, where
 * the truck is, the next state, a new ETA, and an issue that raises an
 * exception with its playbook. Only the moves this person may make are offered.
 */
export function CheckCallDialog({
  detail,
  onClose,
  onSaved,
}: {
  detail: TripDetail;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const api = useConsoleApi();
  const openCall = detail.checkCalls.find((c) => !c.doneAt) ?? null;
  const moves = allowedMoves(detail.moves);
  const [source, setSource] = useState<"call" | "whatsapp" | "agent">("call");
  const [outcome, setOutcome] = useState<CheckCallOutcome>("on_the_way");
  const [stateTo, setStateTo] = useState("");
  const [location, setLocation] = useState("");
  const [eta, setEta] = useState("");
  const [note, setNote] = useState("");
  const [notify, setNotify] = useState(true);
  const [issueType, setIssueType] = useState("");
  const [severity, setSeverity] = useState<Severity | "">("");
  const [error, setError] = useState<string | null>(null);

  const playbooks = useQuery({
    queryKey: queryKeys.exceptionPlaybooks(),
    queryFn: () => api.exceptionPlaybooks(),
    staleTime: 10 * 60_000,
  });

  const save = useMutation({
    mutationFn: (input: TripUpdateInput) => api.updateTrip(input),
    onSuccess: (result) =>
      onSaved(
        outcome === "not_reachable"
          ? result.exceptionId
            ? "No answer three times: exception raised"
            : "No answer: retry in 30 min"
          : result.exceptionId
            ? "Saved, exception raised"
            : stateTo
              ? `Moved to ${stateLabel(stateTo)}`
              : "Update saved",
      ),
    onError: (e) => setError(errorMessage(e)),
  });

  function submit() {
    const unreachable = outcome === "not_reachable";
    const etaIso = eta ? istLocalToIso(eta) : null;
    if (eta && !etaIso) return setError("Enter the ETA as a date and time");
    if (outcome === "issue" && !issueType) return setError("Pick what went wrong");
    if (outcome === "issue" && note.trim().length < 5) {
      return setError("Say what happened (a few words)");
    }
    setError(null);
    save.mutate({
      bookingId: detail.booking.id,
      ...(openCall ? { checkCallId: openCall.id } : {}),
      outcome,
      source,
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(unreachable
        ? {}
        : {
            ...(location.trim() ? { locationText: location.trim() } : {}),
            ...(etaIso ? { eta: etaIso } : {}),
            ...(stateTo ? { stateTo, notifyShipper: notify } : {}),
            ...(outcome === "issue"
              ? {
                  issue: {
                    type: issueType,
                    ...(severity ? { severity } : {}),
                    notes: note.trim(),
                  },
                }
              : {}),
          }),
    });
  }

  const unreachable = outcome === "not_reachable";
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={`Check-call: ${detail.booking.ref}`}
      description={
        openCall
          ? `${ruleLabel(openCall.rule)}. Driver: ${detail.trip.driverName ?? "—"} (${detail.trip.driverPhoneMasked ?? "no number"}).`
          : `No check-call is due; this logs an update. Driver: ${detail.trip.driverName ?? "—"}.`
      }
      submitLabel="Save"
      pending={save.isPending}
      error={error}
      onSubmit={submit}
    >
      <div className="grid grid-cols-2 gap-3">
        <div className="grid gap-1">
          <label htmlFor="cc-outcome" className="text-sm font-medium">
            Outcome
          </label>
          <select
            id="cc-outcome"
            className={INPUT_CLASS}
            value={outcome}
            onChange={(e) => setOutcome(e.target.value as CheckCallOutcome)}
          >
            {OUTCOMES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1">
          <label htmlFor="cc-source" className="text-sm font-medium">
            Heard by
          </label>
          <select
            id="cc-source"
            className={INPUT_CLASS}
            value={source}
            onChange={(e) => setSource(e.target.value as typeof source)}
          >
            <option value="call">Call</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="agent">Other (agent note)</option>
          </select>
        </div>
      </div>

      {unreachable ? (
        <p className="text-sm text-muted-foreground">
          A retry is scheduled in 30 minutes. Three misses in a row raise a “driver unreachable”
          exception.
        </p>
      ) : (
        <>
          <div className="grid gap-1">
            <label htmlFor="cc-move" className="text-sm font-medium">
              Move the trip to
            </label>
            <select
              id="cc-move"
              className={INPUT_CLASS}
              value={stateTo}
              onChange={(e) => setStateTo(e.target.value)}
            >
              <option value="">No change ({stateLabel(detail.booking.status)})</option>
              {moves.map((m) => (
                <option key={m.to} value={m.to}>
                  {stateLabel(m.to)}
                </option>
              ))}
            </select>
          </div>
          <TextField
            id="cc-location"
            label="Location"
            placeholder="Town, landmark or highway"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
          <TextField
            id="cc-eta"
            label="New ETA (IST)"
            type="datetime-local"
            value={eta}
            onChange={(e) => setEta(e.target.value)}
          />
          {stateTo ? (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={notify}
                onChange={(e) => setNotify(e.target.checked)}
              />
              Tell the shipper (WhatsApp, queued in their language)
            </label>
          ) : null}
          {outcome === "issue" ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1">
                <label htmlFor="cc-issue" className="text-sm font-medium">
                  What went wrong
                </label>
                <select
                  id="cc-issue"
                  className={INPUT_CLASS}
                  value={issueType}
                  onChange={(e) => setIssueType(e.target.value)}
                >
                  <option value="">Pick…</option>
                  {(playbooks.data ?? []).map((p) => (
                    <option key={p.exceptionType} value={p.exceptionType}>
                      {p.label}
                      {p.blocksTrip ? " (stops the trip)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-1">
                <label htmlFor="cc-severity" className="text-sm font-medium">
                  Severity
                </label>
                <select
                  id="cc-severity"
                  className={INPUT_CLASS}
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as Severity | "")}
                >
                  <option value="">Playbook default</option>
                  {SEVERITIES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : null}
        </>
      )}
      <div className="grid gap-1">
        <label htmlFor="cc-note" className="text-sm font-medium">
          Note{outcome === "issue" ? " (what happened)" : ""}
        </label>
        <textarea
          id="cc-note"
          rows={2}
          className={`${INPUT_CLASS} h-auto py-1`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </FormDialog>
  );
}
