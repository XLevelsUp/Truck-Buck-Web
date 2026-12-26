import { RequirePermission } from "@/routes/records";
import { TicketList } from "@/tickets/ticket-list";
import { TicketPage } from "@/tickets/ticket-page";

export function TicketDeskRoute() {
  return (
    <RequirePermission anyOf={["tickets.view"]}>
      <TicketList />
    </RequirePermission>
  );
}

export function TicketRoute() {
  return (
    <RequirePermission anyOf={["tickets.view"]}>
      <TicketPage />
    </RequirePermission>
  );
}
