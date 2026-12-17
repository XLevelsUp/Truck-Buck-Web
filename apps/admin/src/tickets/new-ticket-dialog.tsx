import { type FormEvent, useDeferredValue, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";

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
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import type { TicketPriority, TicketSide } from "@/data/tickets-api";
import { errorMessage } from "@/directory/directory-utils";
import { INPUT_CLASS, TextField } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { humanize } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

import { CATEGORIES, PRIORITIES, useTicketWrite } from "./ticket-utils";

/** Where the ticket comes from. Whatever is known is filled in and not asked again. */
export interface TicketStart {
  side?: TicketSide;
  partyId?: string | null;
  partyName?: string | null;
  bookingId?: string | null;
  bookingRef?: string | null;
  conversationId?: string;
  exceptionId?: string;
  category?: string;
  subject?: string;
}

const SIDES: TicketSide[] = ["shipper", "transporter", "driver", "internal"];
const ABOUT = new Set(["shipper", "transporter", "driver", "booking"]);

/** Opens a ticket. Open ones about the same booking or person are shown first, so nobody opens a second. */
export function NewTicketDialog({ start, onClose }: { start: TicketStart; onClose: () => void }) {
  const api = useConsoleApi();
  const navigate = useNavigate();
  const { clientAccountId: account } = useActiveMembership();
  const canOwn = usePermission("tickets.edit");
  const known = Boolean(start.partyId ?? start.bookingId);
  const [about, setAbout] = useState<TicketStart>(start);
  const [find, setFind] = useState("");
  const query = useDeferredValue(find.trim());
  const [side, setSide] = useState<TicketSide>(start.side ?? (known ? "shipper" : "internal"));
  const [category, setCategory] = useState(start.category ?? "");
  const [priority, setPriority] = useState<TicketPriority>("normal");
  const [subject, setSubject] = useState(start.subject ?? "");
  const [description, setDescription] = useState("");
  const [take, setTake] = useState(canOwn);
  const [notify, setNotify] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const results = useQuery({
    queryKey: queryKeys.search(account, query),
    queryFn: () => api.search(account, query),
    enabled: !known && query.length >= 3,
  });
  const [column, value] = about.bookingId
    ? ["booking_id", about.bookingId]
    : ["party_id", about.partyId ?? ""];
  const same = useQuery({
    queryKey: queryKeys.related(account, "tickets", column, value),
    queryFn: () => api.relatedRows({ accountId: account, table: "tickets", column, value }),
    enabled: value !== "",
  });
  const open = (same.data ?? []).filter((t) => t.status !== "resolved" && t.status !== "closed");

  const create = useTicketWrite(api.createTicket, (t) => `Ticket ${t.ref} opened`);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!category) return setError("Choose what it is about");
    if (subject.trim().length < 3) return setError("Say in a few words what it is about");
    if (side !== "internal" && !about.partyId && !about.bookingId)
      return setError("Find the person or booking first, or choose Internal");
    setError(null);
    create.mutate(
      {
        accountId: account,
        category,
        priority,
        side,
        subject: subject.trim(),
        description: description.trim() || null,
        partyId: side === (about.side ?? side) ? (about.partyId ?? null) : null,
        bookingId: about.bookingId ?? null,
        conversationId: about.conversationId ?? null,
        exceptionId: about.exceptionId ?? null,
        take,
        notify: notify && side !== "internal",
      },
      {
        onSuccess: (t) => {
          onClose();
          void navigate(`/tickets/${t.id}`);
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg gap-3 overflow-y-auto p-5">
        <DialogHeader>
          <DialogTitle className="text-lg">New ticket</DialogTitle>
          <DialogDescription className="text-sm">
            {about.bookingRef || about.partyName
              ? `About ${[about.bookingRef, about.partyName].filter(Boolean).join(", ")}.`
              : "Find the booking or person it is about, or leave it internal."}
          </DialogDescription>
        </DialogHeader>
        {open.length > 0 ? (
          <div role="status" className="rounded-md border border-warning p-2 text-sm">
            <p className="font-medium">Already open:</p>
            <ul>
              {open.map((t) => (
                <li key={String(t.id)}>
                  <Link
                    to={`/tickets/${String(t.id)}`}
                    className="text-link underline"
                    onClick={onClose}
                  >
                    {String(t.ref)}
                  </Link>{" "}
                  {String(t.subject)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <form className="grid gap-3" noValidate onSubmit={submit}>
          {!known ? (
            <div className="grid gap-1">
              <TextField
                id="ticket-find"
                label="Booking or person"
                placeholder="Booking number, name or phone"
                value={find}
                onChange={(e) => setFind(e.target.value)}
              />
              {(query.length >= 3 ? (results.data ?? []) : [])
                .filter((r) => ABOUT.has(r.kind))
                .slice(0, 6)
                .map((r) => (
                  <button
                    key={r.targetPath}
                    type="button"
                    className="rounded-md border px-2 py-1 text-left text-sm focus-ring hover:bg-surface-muted"
                    onClick={() => {
                      const id = r.targetPath.split("/").pop() ?? "";
                      if (r.kind === "booking") {
                        setAbout({ ...start, bookingId: id, bookingRef: r.ref });
                        if (side === "internal") setSide("shipper");
                      } else {
                        const kind = r.kind as TicketSide;
                        setAbout({ ...start, side: kind, partyId: id, partyName: r.title });
                        setSide(kind);
                      }
                      setFind("");
                    }}
                  >
                    {humanize(r.kind)}: {[r.ref, r.title].filter(Boolean).join(" · ")}
                  </button>
                ))}
            </div>
          ) : null}
          <div className="grid grid-cols-3 gap-2">
            <div className="grid gap-1">
              <label htmlFor="ticket-side" className="text-sm font-medium">
                For
              </label>
              <SelectField
                id="ticket-side"
                value={side}
                disabled={Boolean(start.partyId) && !start.bookingId}
                onChange={(e) => setSide(e.target.value as TicketSide)}
              >
                {SIDES.map((s) => (
                  <option key={s} value={s}>
                    {humanize(s)}
                  </option>
                ))}
              </SelectField>
            </div>
            <div className="grid gap-1">
              <label htmlFor="ticket-category" className="text-sm font-medium">
                About
              </label>
              <SelectField
                id="ticket-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">Choose…</option>
                {CATEGORIES.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </SelectField>
            </div>
            <div className="grid gap-1">
              <label htmlFor="ticket-priority" className="text-sm font-medium">
                Priority
              </label>
              <SelectField
                id="ticket-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as TicketPriority)}
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {humanize(p)}
                  </option>
                ))}
              </SelectField>
            </div>
          </div>
          <TextField
            id="ticket-subject"
            label="Subject"
            hint={side === "internal" ? undefined : "The customer sees this in the message."}
            maxLength={200}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
          <div className="grid gap-1">
            <label htmlFor="ticket-description" className="text-sm font-medium">
              What happened (optional, only for us)
            </label>
            <textarea
              id="ticket-description"
              rows={3}
              maxLength={4000}
              className={`${INPUT_CLASS} h-auto py-1.5`}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          {canOwn ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={take} onChange={(e) => setTake(e.target.checked)} />I
              will work on it
            </label>
          ) : null}
          {side !== "internal" ? (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={notify}
                onChange={(e) => setNotify(e.target.checked)}
              />
              Send them the ticket number on WhatsApp
            </label>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={create.isPending}>
              Open ticket
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
