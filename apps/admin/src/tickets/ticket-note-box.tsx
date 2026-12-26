import { type FormEvent, useState } from "react";

import { Button } from "@truckbuck/ui/button";

import { SelectField } from "@/components/select-field";
import { useConsoleApi } from "@/data/console-api-context";
import type { Ticket } from "@/data/tickets-api";
import { INPUT_CLASS } from "@/directory/form-bits";
import { useActiveMembership } from "@/tenant/tenant-context";

import { useTicketWrite } from "./ticket-utils";

/** A note, the people who should see it, and whether the customer was told. */
export function TicketNoteBox({ ticket }: { ticket: Ticket }) {
  const api = useConsoleApi();
  const { staffId } = useActiveMembership();
  const [body, setBody] = useState("");
  const [told, setTold] = useState(false);
  const [mentions, setMentions] = useState<string[]>([]);
  const save = useTicketWrite(
    () => api.addTicketNote(ticket.id, { body: body.trim(), told, mentions }),
    () => "Note added",
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (body.trim().length < 2 || save.isPending) return;
    save.mutate(undefined, {
      onSuccess: () => {
        setBody("");
        setTold(false);
        setMentions([]);
      },
    });
  };
  return (
    <form
      aria-label="Add a note"
      className="grid gap-2 rounded-lg border bg-surface p-3"
      onSubmit={submit}
    >
      <label htmlFor="ticket-note" className="text-sm font-semibold">
        Add a note
      </label>
      <textarea
        id="ticket-note"
        rows={2}
        maxLength={4000}
        className={`${INPUT_CLASS} h-auto py-1.5`}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit();
        }}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {ticket.side !== "internal" ? (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={told} onChange={(e) => setTold(e.target.checked)} />I
            told the customer this
          </label>
        ) : null}
        <SelectField
          aria-label="Alert a colleague"
          value=""
          onChange={(e) => setMentions([...mentions, e.target.value])}
        >
          <option value="">Alert a colleague…</option>
          {ticket.staff
            .filter((s) => s.id !== staffId && !mentions.includes(s.id))
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </SelectField>
        {mentions.map((id) => {
          const name = ticket.staff.find((s) => s.id === id)?.name ?? "";
          return (
            <button
              key={id}
              type="button"
              aria-label={`Do not alert ${name}`}
              className="rounded-full border px-2 py-0.5 text-xs focus-ring hover:bg-surface-muted"
              onClick={() => setMentions(mentions.filter((m) => m !== id))}
            >
              {name} ×
            </button>
          );
        })}
        <Button
          type="submit"
          size="sm"
          className="ml-auto min-h-8"
          disabled={body.trim().length < 2}
          loading={save.isPending}
        >
          Add note
        </Button>
      </div>
    </form>
  );
}
