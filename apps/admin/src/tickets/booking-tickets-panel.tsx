import { Panel } from "@/directory/form-bits";
import { RelatedList } from "@/directory/related-list";
import { usePermission } from "@/hooks/use-permission";

import { TicketButton } from "./ticket-button";

/** Tickets about one booking. */
export function BookingTicketsPanel({
  bookingId,
  bookingRef,
}: {
  bookingId: string;
  bookingRef: string | null;
}) {
  if (!usePermission("tickets.view")) return null;
  return (
    <Panel
      title="Tickets"
      id="booking-tickets"
      actions={<TicketButton start={{ bookingId, bookingRef }} />}
    >
      <RelatedList
        table="tickets"
        column="booking_id"
        value={bookingId}
        linkBase="/tickets"
        empty="No tickets."
        columns={[
          ["ref", "Ticket", "link"],
          ["subject", "Subject"],
          ["status", "Status", "status"],
        ]}
      />
    </Panel>
  );
}
