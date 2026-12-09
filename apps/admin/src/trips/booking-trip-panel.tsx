import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { Panel } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { formatDue, formatShortIST, sinceText } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

import { ruleLabel } from "./trip-utils";

/** The trip at a glance on the booking page, with a link to the trip tower. */
export function BookingTripPanel({ bookingId }: { bookingId: string }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const canView = usePermission("trips.view");
  const query = useQuery({
    queryKey: queryKeys.tripDetail(membership.clientAccountId, bookingId),
    queryFn: () => api.tripDetail(bookingId),
    enabled: canView,
  });
  if (!canView || !query.data) return null;
  const { trip: t, checkCalls, exceptions, pods } = query.data;
  const openCall = checkCalls.find((c) => !c.doneAt);
  const due = openCall ? formatDue(openCall.dueAt) : null;
  const open = exceptions.filter((x) => x.status === "open").length;
  return (
    <Panel
      title="Trip"
      id="booking-trip"
      actions={
        <Link to={`/trips?booking=${bookingId}`} className="text-sm text-link underline">
          Open in trips
        </Link>
      }
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
        <dt className="text-muted-foreground">Truck</dt>
        <dd>
          <span className="font-mono">{t.vehicleNumber ?? "—"}</span> · {t.driverName ?? "—"}
        </dd>
        <dt className="text-muted-foreground">Last update</dt>
        <dd>
          {sinceText(t.lastEventAt, t.lastSource)}
          {t.lastLocationText ? ` · ${t.lastLocationText}` : ""}
        </dd>
        <dt className="text-muted-foreground">ETA</dt>
        <dd>{t.eta ? formatShortIST(t.eta) : "—"}</dd>
        <dt className="text-muted-foreground">Check-call</dt>
        <dd className={due?.overdue ? "font-medium text-danger" : undefined}>
          {openCall && due ? `${ruleLabel(openCall.rule)}, ${due.text}` : "None due"}
        </dd>
        <dt className="text-muted-foreground">Exceptions</dt>
        <dd>{open ? `${open} open` : "None open"}</dd>
        <dt className="text-muted-foreground">POD</dt>
        <dd>{pods[0] ? pods[0].status : "Not yet"}</dd>
        <dt className="text-muted-foreground">Owner</dt>
        <dd>{t.ownerName ?? "Unassigned"}</dd>
      </dl>
    </Panel>
  );
}
