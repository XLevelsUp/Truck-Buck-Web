import { Suspense, useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router";

import { cn } from "@truckbuck/ui/lib/utils";

import { Kbd } from "@/components/kbd";
import { PageHeader } from "@/components/page-header";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import type { TripBoardItem } from "@/data/trips-api";
import { env } from "@/env";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { detentionText, formatDue, formatShortIST, sinceText } from "@/lib/format";
import { type MapMarker, mapViewFor, splitByCoordinates } from "@/lib/map/map-provider";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";
import { TripPanel } from "@/trips/trip-panel";
import {
  flattenLanes,
  groupTrips,
  type Lane,
  myCheckCalls,
  riskTone,
  ruleLabel,
  stateLabel,
} from "@/trips/trip-utils";

const MapView = mapViewFor(env.VITE_MAP_PROVIDER);

type View = "board" | "map" | "mine";
const VIEWS: { key: View; label: string }[] = [
  { key: "board", label: "Board" },
  { key: "map", label: "Map" },
  { key: "mine", label: "My check-calls" },
];

export function TripTowerRoute() {
  return (
    <RequirePermission anyOf={["trips.view"]}>
      <TripTower />
    </RequirePermission>
  );
}

/**
 * The trip control tower. Board: active trips in lanes by state, with overdue
 * and stopped trips on top. Map: last known positions. My check-calls: the
 * agent's queue, due soonest first. `?booking=` opens a trip on the right.
 * Live: Realtime on trips and check-calls, with a 30 s refetch as fallback.
 */
function TripTower() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view: View = VIEWS.find((v) => v.key === params.get("view"))?.key ?? "board";
  const selectedId = params.get("booking");
  const accountId = membership.clientAccountId;

  const board = useQuery({
    queryKey: queryKeys.tripBoard(accountId),
    queryFn: () => api.tripBoard(accountId),
    refetchInterval: 30_000,
  });

  useEffect(
    () =>
      api.subscribeTrips(accountId, () => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.tripsAll(accountId) });
      }),
    [api, accountId, queryClient],
  );

  const trips = useMemo(() => board.data ?? [], [board.data]);
  const lanes = useMemo(() => groupTrips(trips), [trips]);
  const mine = useMemo(() => myCheckCalls(trips, membership.staffId), [trips, membership.staffId]);
  const order = view === "mine" ? mine : flattenLanes(lanes);
  const index = order.findIndex((t) => t.bookingId === selectedId);

  const setView = (next: View) =>
    setParams(
      (p) => {
        const q = new URLSearchParams(p);
        q.set("view", next);
        return q;
      },
      { replace: true },
    );
  const select = (bookingId: string) =>
    setParams(
      (p) => {
        const q = new URLSearchParams(p);
        q.set("booking", bookingId);
        return q;
      },
      { replace: true },
    );

  useHotkeys({
    j: () => {
      const next = order[Math.min(order.length - 1, index + 1)];
      if (next) select(next.bookingId);
    },
    k: () => {
      const prev = order[Math.max(0, index - 1)];
      if (prev) select(prev.bookingId);
    },
    Enter: () => {
      if (selectedId) void navigate(`/bookings/${selectedId}`);
    },
  });

  const overdue = lanes.find((l) => l.key === "overdue")?.trips.length ?? 0;
  const stopped = lanes.find((l) => l.key === "exception")?.trips.length ?? 0;

  return (
    <>
      <PageHeader
        title="Trips"
        description={
          board.data
            ? `${trips.length} running · ${overdue} overdue · ${stopped} stopped. Check-calls are added on schedule; drivers' WhatsApp replies move trips when they are clear.`
            : "Active trips, check-calls, exceptions and POD."
        }
        actions={
          <div role="tablist" aria-label="Trip views" className="flex gap-1">
            {VIEWS.map((v) => (
              <button
                key={v.key}
                type="button"
                role="tab"
                aria-selected={view === v.key}
                onClick={() => setView(v.key)}
                className={cn(
                  "rounded-md border px-2.5 py-1 text-sm focus-ring",
                  view === v.key
                    ? "border-primary bg-primary-soft text-primary-soft-foreground"
                    : "bg-surface hover:bg-surface-muted",
                )}
              >
                {v.label}
              </button>
            ))}
          </div>
        }
      />
      {board.isError ? (
        <p role="alert" className="text-sm text-danger">
          {board.error.message}
        </p>
      ) : board.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : view === "map" ? (
        <TripMapView trips={trips} selectedId={selectedId} />
      ) : (
        <div className="grid gap-3 lg:grid-cols-[20rem_minmax(0,1fr)]">
          <section
            aria-label={view === "mine" ? "My check-calls" : "Trip board"}
            className="min-w-0"
          >
            <div className="grid max-h-[calc(100vh-11rem)] gap-3 overflow-y-auto pr-1">
              {view === "mine" ? (
                mine.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No check-calls for you or the team right now.
                  </p>
                ) : (
                  <TripList
                    label="My check-calls"
                    trips={mine}
                    selectedId={selectedId}
                    onSelect={select}
                  />
                )
              ) : trips.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No trips running. Trips start when dispatch assigns a truck.
                </p>
              ) : (
                lanes
                  .filter((lane) => lane.trips.length > 0)
                  .map((lane) => (
                    <LaneSection
                      key={lane.key}
                      lane={lane}
                      selectedId={selectedId}
                      onSelect={select}
                    />
                  ))
              )}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              <Kbd keys="j" /> <Kbd keys="k" /> move · <Kbd keys="Enter" /> booking ·{" "}
              <Kbd keys="c" /> check-call · <Kbd keys="e" /> exception · <Kbd keys="p" /> POD
            </p>
          </section>
          <div className="min-w-0">
            {selectedId ? (
              <TripPanel key={selectedId} bookingId={selectedId} />
            ) : (
              <p className="text-sm text-muted-foreground">
                Pick a trip on the left (or press <Kbd keys="j" />
                ).
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function LaneSection({
  lane,
  selectedId,
  onSelect,
}: {
  lane: Lane;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const id = `lane-${lane.key}`;
  return (
    <section aria-labelledby={id}>
      <h2
        id={id}
        className={cn(
          "mb-1 text-xs font-semibold tracking-wide uppercase",
          lane.key === "overdue" || lane.key === "exception"
            ? "text-danger"
            : "text-muted-foreground",
        )}
      >
        {lane.label} ({lane.trips.length})
      </h2>
      <TripList label={lane.label} trips={lane.trips} selectedId={selectedId} onSelect={onSelect} />
    </section>
  );
}

function TripList({
  label,
  trips,
  selectedId,
  onSelect,
}: {
  label: string;
  trips: TripBoardItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <ul aria-label={label} className="grid gap-1.5">
      {trips.map((t) => (
        <TripCard
          key={t.bookingId}
          trip={t}
          selected={t.bookingId === selectedId}
          onSelect={() => onSelect(t.bookingId)}
        />
      ))}
    </ul>
  );
}

function TripCard({
  trip: t,
  selected,
  onSelect,
}: {
  trip: TripBoardItem;
  selected: boolean;
  onSelect: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  const due = t.nextCheckDueAt ? formatDue(t.nextCheckDueAt) : null;
  const tone = riskTone(t.delayRisk);
  return (
    <li>
      <button
        ref={ref}
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
        className={cn(
          "grid w-full gap-0.5 rounded-md border bg-surface px-2.5 py-2 text-left text-sm focus-ring hover:bg-surface-muted",
          selected &&
            "border-primary bg-primary-soft text-primary-soft-foreground hover:bg-primary-soft",
          !selected && (t.overdue || t.status === "exception") && "border-danger",
        )}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs">{t.ref}</span>
          <span className="text-xs">{stateLabel(t.status)}</span>
        </span>
        <span className="font-medium">
          {t.fromCity ?? "?"} → {t.toCity ?? "?"}
        </span>
        <span className="text-xs text-muted-foreground">
          <span className="font-mono">{t.vehicleNumber ?? "—"}</span> · {t.driverName ?? "—"}{" "}
          <span className="font-mono">{t.driverPhoneMasked ?? ""}</span>
        </span>
        <span className="text-xs text-muted-foreground">
          {sinceText(t.lastEventAt, t.lastSource)}
          {t.lastLocationText ? ` · ${t.lastLocationText}` : ""}
        </span>
        <span className="flex flex-wrap justify-between gap-x-2 text-xs">
          <span>{t.eta ? `ETA ${formatShortIST(t.eta)}` : "No ETA"}</span>
          {t.delayRisk !== "none" ? (
            <span
              className={cn(
                "font-medium",
                tone === "danger" && "text-danger",
                tone === "warning" && "text-warning",
              )}
            >
              {t.delayRisk} delay risk
            </span>
          ) : null}
        </span>
        {due ? (
          <span className={cn("text-xs", due.overdue && "font-medium text-danger")}>
            {ruleLabel(t.nextCheckRule)}: {due.text}
          </span>
        ) : null}
        {t.openExceptions || t.driverUpdatesToReview || t.detentionMinutes ? (
          <span className="flex flex-wrap gap-x-2 text-xs font-medium text-warning">
            {t.openExceptions ? (
              <span>
                {t.openExceptions} exception{t.openExceptions === 1 ? "" : "s"}
              </span>
            ) : null}
            {t.driverUpdatesToReview ? (
              <span>{t.driverUpdatesToReview} driver reply to review</span>
            ) : null}
            {t.detentionMinutes ? <span>detention {detentionText(t.detentionMinutes)}</span> : null}
          </span>
        ) : null}
        {t.ownerName ? (
          <span className="text-xs text-muted-foreground">Owner: {t.ownerName}</span>
        ) : null}
      </button>
    </li>
  );
}

/** Map of last known positions; trips without coordinates are listed by last known city. */
function TripMapView({ trips, selectedId }: { trips: TripBoardItem[]; selectedId: string | null }) {
  const { located, unlocated } = useMemo(() => splitByCoordinates(trips), [trips]);
  const markers = useMemo(
    () =>
      located.map((t): MapMarker => ({
        id: t.bookingId,
        lat: t.lastLat ?? 0,
        lng: t.lastLng ?? 0,
        label: `${t.ref} · ${t.vehicleNumber ?? ""} · ${stateLabel(t.status)}`,
        tone:
          t.overdue || t.status === "exception" || t.delayRisk === "high"
            ? "danger"
            : t.delayRisk === "medium"
              ? "warning"
              : "normal",
      })),
    [located],
  );
  const [, setParams] = useSearchParams();
  const openOnBoard = (bookingId: string) => {
    setParams(
      (p) => {
        const q = new URLSearchParams(p);
        q.set("booking", bookingId);
        q.set("view", "board");
        return q;
      },
      { replace: true },
    );
  };
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_18rem]">
      {MapView ? (
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading the map…</p>}>
          <MapView
            markers={markers}
            selectedId={selectedId}
            onSelect={openOnBoard}
            label={`Map of ${markers.length} trucks`}
          />
        </Suspense>
      ) : (
        <p className="text-sm text-muted-foreground">The map is turned off for this console.</p>
      )}
      <section aria-labelledby="map-unlocated" className="min-w-0">
        <h2 id="map-unlocated" className="mb-1 text-sm font-semibold">
          No position yet ({unlocated.length})
        </h2>
        <ul className="grid max-h-[calc(100vh-14rem)] gap-1 overflow-y-auto text-sm">
          {unlocated.map((t) => (
            <li key={t.bookingId}>
              <button
                type="button"
                onClick={() => openOnBoard(t.bookingId)}
                className="w-full rounded-md border bg-surface px-2 py-1.5 text-left focus-ring hover:bg-surface-muted"
              >
                <span className="font-mono text-xs">{t.ref}</span> · {stateLabel(t.status)}
                <span className="block text-xs text-muted-foreground">
                  {t.lastLocationText ?? `near ${t.fromCity ?? "pickup"}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">
          Positions come from check-calls, driver location shares and GPS when available.
        </p>
      </section>
    </div>
  );
}
