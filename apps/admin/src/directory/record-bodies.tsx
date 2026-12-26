import type { ReactNode } from "react";
import { Link } from "react-router";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@truckbuck/ui/tabs";

import type { RecordRow } from "@/data/console-api";
import { DocumentsPanel } from "@/directory/documents-panel";
import { Panel } from "@/directory/form-bits";
import { OwnerAccessPanel } from "@/directory/owner-access-panel";
import { RelatedList } from "@/directory/related-list";
import {
  BankPanel,
  DriversPanel,
  KycPanel,
  TransporterStatsRow,
  TransporterStatusBar,
  TrucksPanel,
} from "@/directory/transporter-panels";
import { usePermission } from "@/hooks/use-permission";

const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** Shown on a record that was merged into another: everything now lives there. */
export function MergedBanner({ row, path }: { row: RecordRow; path: string }) {
  const target = str(row.merged_into);
  if (!target) return null;
  return (
    <p role="status" className="mb-3 rounded-md bg-warning-soft px-3 py-2 text-sm">
      This record was merged. Its bookings, documents and history moved to{" "}
      <Link to={`${path}/${target}`} className="text-link underline">
        the kept record
      </Link>
      .
    </p>
  );
}

/** Above the two-column layout of a transporter: status moves and performance. */
export function TransporterHeader({ row }: { row: RecordRow }) {
  return (
    <>
      <MergedBanner row={row} path="/transporters" />
      <TransporterStatusBar row={row} />
      <TransporterStatsRow id={row.id} />
    </>
  );
}

export function TransporterBody({ row, overview }: { row: RecordRow; overview: ReactNode }) {
  return (
    <>
      {overview}
      <TrucksPanel row={row} />
      <DriversPanel row={row} />
      <Panel title="Company documents" id="record-documents">
        <DocumentsPanel ownerType="transporter" ownerId={row.id} />
      </Panel>
      <KycPanel row={row} subjectType="transporter" />
      <BankPanel transporterId={row.id} />
      <OwnerAccessPanel row={row} />
    </>
  );
}

/**
 * A shipper on one page: overview (details, contacts, addresses, documents,
 * KYC) and tabs for its bookings, invoices and dues, tickets and calls.
 * History stays in the right-hand column.
 */
export function ShipperBody({ row, overview }: { row: RecordRow; overview: ReactNode }) {
  const canBookings = usePermission("bookings.view");
  const canFinance = usePermission("finance.view");
  const canTickets = usePermission("tickets.view");
  const canInteractions = usePermission("interactions.view");
  const lanes = Array.isArray(row.usual_lanes) ? (row.usual_lanes as string[]) : [];

  return (
    <>
      <MergedBanner row={row} path="/shippers" />
      <Tabs defaultValue="overview" className="grid gap-3">
        <TabsList aria-label="Shipper sections">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          {canBookings ? <TabsTrigger value="bookings">Bookings</TabsTrigger> : null}
          {canFinance ? <TabsTrigger value="finance">Invoices &amp; dues</TabsTrigger> : null}
          {canTickets ? <TabsTrigger value="tickets">Tickets</TabsTrigger> : null}
          {canInteractions ? <TabsTrigger value="interactions">Interactions</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="overview" className="grid content-start gap-3">
          {overview}
          <Panel title="Usual lanes" id="record-lanes">
            {lanes.length > 0 ? (
              <p className="text-sm">{lanes.join(" · ")}</p>
            ) : (
              <p className="text-sm text-muted-foreground">
                None yet. Lanes fill in from confirmed bookings.
              </p>
            )}
          </Panel>
          <Panel title="Documents" id="record-documents">
            <DocumentsPanel ownerType="shipper" ownerId={row.id} />
          </Panel>
          <KycPanel row={row} subjectType="shipper" />
        </TabsContent>
        {canBookings ? (
          <TabsContent value="bookings">
            <Panel title="Recent bookings" id="shipper-bookings">
              <RelatedList
                table="bookings"
                column="shipper_id"
                value={row.id}
                linkBase="/bookings"
                empty="No bookings yet."
                columns={[
                  ["ref", "Booking", "link"],
                  ["pickup_window_start", "Pickup", "when"],
                  ["truck_type_slug", "Truck"],
                  ["shipper_fare_paise", "Fare", "money"],
                  ["status", "Status", "status"],
                ]}
              />
            </Panel>
          </TabsContent>
        ) : null}
        {canFinance ? (
          <TabsContent value="finance" className="grid gap-3">
            <Panel title="Invoices" id="shipper-invoices">
              <RelatedList
                table="invoices"
                column="shipper_id"
                value={row.id}
                empty="No invoices yet."
                columns={[
                  ["invoice_number", "Invoice"],
                  ["invoice_date", "Date"],
                  ["total_paise", "Total", "money"],
                  ["status", "Status", "status"],
                ]}
              />
            </Panel>
            <Panel title="Dues" id="shipper-dues">
              <RelatedList
                table="receivables"
                column="shipper_id"
                value={row.id}
                empty="Nothing due."
                columns={[
                  ["due_on", "Due on"],
                  ["amount_paise", "Amount", "money"],
                  ["received_paise", "Received", "money"],
                  ["status", "Status", "status"],
                ]}
              />
            </Panel>
          </TabsContent>
        ) : null}
        {canTickets ? (
          <TabsContent value="tickets">
            <Panel title="Tickets" id="shipper-tickets">
              <RelatedList
                table="tickets"
                column="party_id"
                value={row.id}
                linkBase="/tickets"
                empty="No tickets."
                columns={[
                  ["ref", "Ticket", "link"],
                  ["subject", "Subject"],
                  ["priority", "Priority"],
                  ["due_at", "Due", "when"],
                  ["status", "Status", "status"],
                ]}
              />
            </Panel>
          </TabsContent>
        ) : null}
        {canInteractions ? (
          <TabsContent value="interactions">
            <Panel title="Calls and messages" id="shipper-interactions">
              <RelatedList
                table="interactions"
                column="party_id"
                value={row.id}
                empty="No calls or messages logged."
                columns={[
                  ["occurred_at", "When", "when"],
                  ["channel", "Channel"],
                  ["direction", "Direction"],
                  ["summary", "Summary"],
                  ["delivery_status", "Delivery"],
                ]}
              />
            </Panel>
          </TabsContent>
        ) : null}
      </Tabs>
    </>
  );
}
