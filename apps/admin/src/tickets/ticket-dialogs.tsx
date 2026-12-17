import { type FormEvent, type ReactNode, useState } from "react";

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
import type { Ticket } from "@/data/tickets-api";
import { errorMessage } from "@/directory/directory-utils";
import { INPUT_CLASS } from "@/directory/form-bits";

/** A choice and a sentence: how it was solved, or who gets it and why. */
function ChoiceDialog({
  title,
  description,
  choiceLabel,
  noteLabel,
  confirmLabel,
  children,
  onClose,
  onSave,
}: {
  title: string;
  description: string;
  choiceLabel: string;
  noteLabel: string;
  confirmLabel: string;
  children: ReactNode;
  onClose: () => void;
  onSave: (choice: string, note: string) => Promise<unknown>;
}) {
  const [choice, setChoice] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!choice) return setError(`${choiceLabel}: choose one`);
    if (note.trim().length < 5) return setError(`${noteLabel}: write at least a few words`);
    setError(null);
    setSaving(true);
    try {
      await onSave(choice, note.trim());
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md gap-3 p-5">
        <DialogHeader>
          <DialogTitle className="text-lg">{title}</DialogTitle>
          <DialogDescription className="text-sm">{description}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" noValidate onSubmit={(e) => void submit(e)}>
          <div className="grid gap-1">
            <label htmlFor="ticket-choice" className="text-sm font-medium">
              {choiceLabel}
            </label>
            <SelectField
              id="ticket-choice"
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
            >
              <option value="">Choose…</option>
              {children}
            </SelectField>
          </div>
          <div className="grid gap-1">
            <label htmlFor="ticket-choice-note" className="text-sm font-medium">
              {noteLabel}
            </label>
            <textarea
              id="ticket-choice-note"
              rows={3}
              maxLength={1000}
              className={`${INPUT_CLASS} h-auto py-1.5`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={saving}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ResolveTicketDialog({
  codes,
  onClose,
  onSave,
}: {
  codes: Ticket["codes"];
  onClose: () => void;
  onSave: (code: string, note: string) => Promise<unknown>;
}) {
  return (
    <ChoiceDialog
      title="Solve the ticket"
      description="It can be reopened for a few days if the customer is not happy."
      choiceLabel="How it ended"
      noteLabel="What was done"
      confirmLabel="Mark solved"
      onClose={onClose}
      onSave={onSave}
    >
      {codes.map((c) => (
        <option key={c.key} value={c.key}>
          {c.label}
        </option>
      ))}
    </ChoiceDialog>
  );
}

const NOBODY = "nobody";

export function HandOverTicketDialog({
  ticket,
  onClose,
  onSave,
}: {
  ticket: Ticket;
  onClose: () => void;
  onSave: (staffId: string | null, reason: string) => Promise<unknown>;
}) {
  return (
    <ChoiceDialog
      title={`Hand over ${ticket.ref}`}
      description="They get an alert. The deadline stays the same."
      choiceLabel="Give it to"
      noteLabel="Reason"
      confirmLabel="Hand over"
      onClose={onClose}
      onSave={(choice, reason) => onSave(choice === NOBODY ? null : choice, reason)}
    >
      {ticket.ownerId ? <option value={NOBODY}>Nobody (back to unassigned)</option> : null}
      {ticket.staff
        .filter((s) => s.canOwn && s.id !== ticket.ownerId)
        .map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
    </ChoiceDialog>
  );
}
