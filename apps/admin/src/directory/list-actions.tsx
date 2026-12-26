import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";

import { Button } from "@truckbuck/ui/button";

import { Kbd } from "@/components/kbd";
import { QuickCreateShipperDialog } from "@/directory/quick-create-shipper";
import { usePermission } from "@/hooks/use-permission";
import { useHotkeys } from "@/hotkeys/use-hotkeys";

export function DuplicatesLink({
  kind,
  permission,
}: {
  kind: "shipper" | "transporter";
  permission: string;
}) {
  const allowed = usePermission(permission);
  if (!allowed) return null;
  return (
    <Link to={`/duplicates?kind=${kind}`} className="text-sm text-link underline">
      Duplicates
    </Link>
  );
}

/** Navigation state the command palette sends when a phone search finds nobody. */
export interface NewShipperState {
  newShipperPhone: string;
}

function phoneFromState(state: unknown): string | null {
  return typeof state === "object" &&
    state !== null &&
    typeof (state as Partial<NewShipperState>).newShipperPhone === "string"
    ? (state as NewShipperState).newShipperPhone
    : null;
}

/**
 * New shipper (c) and the duplicates link. Opened from the command palette,
 * the dialog starts with the searched number filled in. The number travels
 * in navigation state, never in the URL (browser history).
 */
export function ShipperListActions() {
  const canCreate = usePermission("shippers.create");
  const location = useLocation();
  const navigate = useNavigate();
  const fromSearch = phoneFromState(location.state);
  const [open, setOpen] = useState(fromSearch !== null && canCreate);
  const [phone, setPhone] = useState(fromSearch ?? "");
  // Already on this list when the palette navigates here: open on the new entry.
  const [seenKey, setSeenKey] = useState(location.key);
  if (seenKey !== location.key) {
    setSeenKey(location.key);
    if (fromSearch !== null && canCreate) {
      setPhone(fromSearch);
      setOpen(true);
    }
  }

  useHotkeys({
    c: () => {
      if (canCreate) setOpen(true);
    },
  });

  return (
    <>
      <DuplicatesLink kind="shipper" permission="shippers.edit" />
      {canCreate ? (
        <Button size="sm" className="min-h-8" onClick={() => setOpen(true)}>
          New shipper <Kbd keys="c" className="ml-1" />
        </Button>
      ) : null}
      <QuickCreateShipperDialog
        open={open}
        initialPhone={phone}
        onOpenChange={(next) => {
          setOpen(next);
          // Drop the number from history state once used.
          if (!next && fromSearch !== null) {
            void navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
          }
        }}
      />
    </>
  );
}

/** Bookings list: the board, fare approvals (team leads) and a new booking. */
export function BookingListActions() {
  const canCreate = usePermission("bookings.create");
  const canApprove = usePermission("bookings.approve");
  return (
    <>
      <Link to="/bookings/board" className="text-sm text-link underline">
        Board view
      </Link>
      {canApprove ? (
        <Link to="/bookings/approvals" className="text-sm text-link underline">
          Fare approvals
        </Link>
      ) : null}
      {canCreate ? (
        <Link
          to="/bookings/new"
          className="inline-flex min-h-8 items-center gap-1 rounded-md bg-primary px-3 text-sm text-primary-foreground focus-ring hover:bg-primary-hover"
        >
          New booking <Kbd keys="n" />
        </Link>
      ) : null}
    </>
  );
}
