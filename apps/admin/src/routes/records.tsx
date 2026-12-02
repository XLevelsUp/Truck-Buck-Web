import type { ReactNode } from "react";

import { roleLabel } from "@truckbuck/types/ops";

import { ListPage } from "@/components/list-page";
import { PageHeader } from "@/components/page-header";
import { RecordPage } from "@/components/record-page";
import type { RecordScreen } from "@/data/console-api";
import { usePermission } from "@/hooks/use-permission";
import { SCREEN_QUERIES } from "@/records/screen-queries";
import { ComingSoonPage } from "@/routes/coming-soon";
import { useActiveMembership } from "@/tenant/tenant-context";

/** Hides a screen from roles without any of the permissions. The database refuses them anyway. */
export function RequirePermission({
  anyOf,
  children,
}: {
  anyOf: readonly string[];
  children: ReactNode;
}) {
  const allowed = usePermission(anyOf);
  const { roleKey, roleName } = useActiveMembership();
  if (allowed) return children;
  return (
    <>
      <PageHeader title="Not available for your role" />
      <p className="text-sm text-muted-foreground">
        {roleLabel(roleKey, roleName)} can&apos;t open this screen. Ask your ops manager if you need
        it.
      </p>
    </>
  );
}

function ScreenRoute({ screen, kind }: { screen: RecordScreen; kind: "list" | "record" }) {
  return (
    <RequirePermission anyOf={[`${SCREEN_QUERIES[screen].module}.view`]}>
      {kind === "list" ? <ListPage key={screen} screen={screen} /> : <RecordPage screen={screen} />}
    </RequirePermission>
  );
}

export function EnquiriesRoute() {
  return <ScreenRoute screen="enquiries" kind="list" />;
}

export function EnquiryRoute() {
  return <ScreenRoute screen="enquiries" kind="record" />;
}

export function BookingsRoute() {
  return <ScreenRoute screen="bookings" kind="list" />;
}

export function BookingRoute() {
  return <ScreenRoute screen="bookings" kind="record" />;
}

export function ShippersRoute() {
  return <ScreenRoute screen="shippers" kind="list" />;
}

export function ShipperRoute() {
  return <ScreenRoute screen="shippers" kind="record" />;
}

export function TransportersRoute() {
  return <ScreenRoute screen="transporters" kind="list" />;
}

export function TransporterRoute() {
  return <ScreenRoute screen="transporters" kind="record" />;
}

export function TicketsRoute() {
  return <ScreenRoute screen="tickets" kind="list" />;
}

export function TicketRoute() {
  return <ScreenRoute screen="tickets" kind="record" />;
}

export function NewBookingRoute() {
  return (
    <RequirePermission anyOf={["bookings.create"]}>
      <ComingSoonPage
        title="New booking"
        phase={4}
        summary="The booking screen for a live call: phone lookup or quick-create, saved addresses, truck type, live fare from the rate card, and confirmation in under 90 seconds."
      />
    </RequirePermission>
  );
}

export function DispatchRoute() {
  return (
    <RequirePermission anyOf={["dispatch.view"]}>
      <ComingSoonPage
        title="Dispatch"
        phase={5}
        summary="The dispatch queue by pickup time and SLA, ranked transporter candidates with an explained score, offers by call or WhatsApp, and truck and driver assignment."
      />
    </RequirePermission>
  );
}

export function TripsRoute() {
  return (
    <RequirePermission anyOf={["trips.view"]}>
      <ComingSoonPage
        title="Trips"
        phase={6}
        summary="The control tower: active trips by state, check-call queue, exceptions with playbooks, and POD collection and verification."
      />
    </RequirePermission>
  );
}

export function VerificationRoute() {
  return (
    <RequirePermission anyOf={["verification.view"]}>
      <ComingSoonPage
        title="Verification"
        phase={3}
        summary="The KYC desk: pending documents by SLA, a viewer next to the entered data, approve / reject / request re-upload, and expiry alerts."
      />
    </RequirePermission>
  );
}

export function FinanceRoute() {
  return (
    <RequirePermission anyOf={["finance.view"]}>
      <ComingSoonPage
        title="Finance"
        phase={9}
        summary="Booking ledgers, GST invoices, receivables ageing, transporter payables and maker-checker payouts."
      />
    </RequirePermission>
  );
}

export function ReportsRoute() {
  return (
    <RequirePermission anyOf={["reports.view"]}>
      <ComingSoonPage
        title="Reports"
        phase={11}
        summary="Role-aware dashboards and standard reports (funnel, lanes, transporter and shipper scorecards, finance, workforce)."
      />
    </RequirePermission>
  );
}
