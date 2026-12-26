import { type FormEvent, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";

import { SelectField } from "@/components/select-field";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import type { Score, ScoreTarget } from "@/data/tickets-api";
import { errorMessage } from "@/directory/directory-utils";
import { Panel, TextField } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { formatShortIST } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

import { useTicketWrite } from "./ticket-utils";

const SCORES = ["1, bad", "2", "3", "4", "5, very good"];

/** The customer's score, or a form to type in what they said on a call. */
export function ScorePanel({
  title,
  target,
  score,
}: {
  title: string;
  target: ScoreTarget;
  score: Score | null;
}) {
  const api = useConsoleApi();
  const canRecord = usePermission("tickets.edit");
  const canReplace = usePermission("tickets.approve");
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = useTicketWrite(
    (a: { score: number; comment: string | null }) => api.recordScore(target, a.score, a.comment),
    () => "Score saved",
  );
  const allowed = canRecord && (score === null || canReplace);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!value) return setError("Choose 1 to 5");
    if (score && comment.trim().length < 5) return setError("Say why the score changes");
    setError(null);
    save.mutate(
      { score: Number(value), comment: comment.trim() || null },
      {
        onSuccess: () => {
          setEditing(false);
          setValue("");
          setComment("");
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );
  };
  return (
    <Panel
      title={title}
      id={`score-${target.ticketId ? "ticket" : "trip"}`}
      actions={
        allowed && !editing ? (
          <Button
            size="sm"
            variant="secondary"
            className="min-h-8"
            onClick={() => setEditing(true)}
          >
            {score ? "Change score" : "Type in score"}
          </Button>
        ) : null
      }
    >
      {score ? (
        <div className="text-sm">
          <p>
            <strong className={score.score <= 2 ? "text-danger" : undefined}>
              {score.score} of 5
            </strong>{" "}
            <span className="text-muted-foreground">
              {score.source === "whatsapp" ? "on WhatsApp" : "on a call"},{" "}
              {formatShortIST(score.at)}
            </span>
          </p>
          {score.comment ? <p className="break-words">{score.comment}</p> : null}
        </div>
      ) : editing ? null : (
        <p className="text-sm text-muted-foreground">No score yet.</p>
      )}
      {editing ? (
        <form aria-label={title} className="mt-2 grid gap-2" noValidate onSubmit={submit}>
          <label className="grid gap-1 text-sm font-medium">
            What they said
            <SelectField value={value} onChange={(e) => setValue(e.target.value)}>
              <option value="">Choose…</option>
              {SCORES.map((label, i) => (
                <option key={label} value={i + 1}>
                  {label}
                </option>
              ))}
            </SelectField>
          </label>
          <TextField
            id="score-comment"
            label={score ? "Why it changes" : "Their words (optional)"}
            maxLength={500}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" size="sm" className="min-h-8" loading={save.isPending}>
              Save score
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="min-h-8"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </Panel>
  );
}

/** How the shipper rated a delivered trip. It feeds the transporter's rating. */
export function TripScorePanel({ bookingId }: { bookingId: string }) {
  const api = useConsoleApi();
  const { clientAccountId: account } = useActiveMembership();
  const allowed = usePermission("tickets.view");
  const query = useQuery({
    queryKey: queryKeys.tripScore(account, bookingId),
    queryFn: () => api.getTripScore(bookingId),
    enabled: allowed,
  });
  if (!allowed || query.data === undefined) return null;
  return <ScorePanel title="Shipper's trip score" target={{ bookingId }} score={query.data} />;
}
