import { useState } from "react";

import { Button } from "@truckbuck/ui/button";

import { usePermission } from "@/hooks/use-permission";

import { NewTicketDialog, type TicketStart } from "./new-ticket-dialog";

/** "New ticket" on a record, chat or exception, with what is known filled in. */
export function TicketButton({
  start,
  label = "New ticket",
}: {
  start: TicketStart;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  if (!usePermission("tickets.create")) return null;
  return (
    <>
      <Button size="sm" variant="secondary" className="min-h-8" onClick={() => setOpen(true)}>
        {label}
      </Button>
      {open ? <NewTicketDialog start={start} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
