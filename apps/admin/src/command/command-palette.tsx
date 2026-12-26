import { useDeferredValue, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Command } from "cmdk";
import { useNavigate } from "react-router";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@truckbuck/ui/dialog";
import { Spinner } from "@truckbuck/ui/spinner";

import { useAuth } from "@/auth/auth-context";
import { Kbd } from "@/components/kbd";
import { StatusBadge } from "@/components/status-badge";
import type { SearchKind, SearchResult } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { normalisePhone } from "@/directory/directory-utils";
import type { NewShipperState } from "@/directory/list-actions";
import { formatAgo } from "@/lib/format";
import { visibleNavItems } from "@/lib/nav";
import { classifySearchQuery, isSearchable, SEARCH_HINTS } from "@/lib/search-query";
import { useActiveMembership } from "@/tenant/tenant-context";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onShowShortcuts: () => void;
  onToggleTheme: () => void;
}

/**
 * Ctrl+K: global search (phone, name, GSTIN, references, vehicle numbers) plus every navigation and
 * shell action. Results come from ops_global_search, which applies the same
 * purpose rules as the tables and never returns a raw phone number.
 */
export function CommandPalette({
  open,
  onOpenChange,
  onShowShortcuts,
  onToggleTheme,
}: CommandPaletteProps) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const { provider } = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query.trim());
  const kind = classifySearchQuery(query);
  const searchable = isSearchable(deferred);

  // Closing clears the query (state reset during render, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) setQuery("");
  }

  const results = useQuery({
    queryKey: queryKeys.search(membership.clientAccountId, deferred),
    queryFn: ({ signal }) => api.search(membership.clientAccountId, deferred, signal),
    enabled: open && searchable,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  });

  function go(path: string, state?: unknown) {
    onOpenChange(false);
    void navigate(path, state === undefined ? undefined : { state });
  }

  const pages = visibleNavItems(membership.permissions);
  // A phone number nobody matched: offer to create the shipper on the spot.
  const newShipperPhone =
    kind === "phone" &&
    searchable &&
    results.isSuccess &&
    !results.isFetching &&
    (results.data ?? []).length === 0 &&
    membership.permissions.includes("shippers.create")
      ? normalisePhone(deferred)
      : null;
  const items = searchable ? (results.data ?? []) : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="top-[12%] max-w-xl translate-y-0 gap-0 overflow-hidden p-0"
        aria-describedby="palette-hint"
      >
        <DialogTitle className="sr-only">Search and commands</DialogTitle>
        <DialogDescription id="palette-hint" className="sr-only">
          Type a phone number, lead number or name. Use the arrow keys and Enter.
        </DialogDescription>
        <Command shouldFilter={false} loop label="Search and commands" className="flex flex-col">
          <div className="flex items-center gap-2 border-b px-3 pr-12">
            <Command.Input
              value={query}
              onValueChange={setQuery}
              placeholder="Phone, name, GSTIN, booking, vehicle…"
              className="h-12 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground"
            />
            {results.isFetching ? (
              <Spinner className="size-4 shrink-0" aria-label="Searching" />
            ) : null}
          </div>
          <p className="border-b px-3 py-1 text-xs text-muted-foreground" aria-live="polite">
            {SEARCH_HINTS[kind]}
            {results.isError ? " · search failed, try again" : null}
          </p>
          <Command.List className="max-h-[min(24rem,60dvh)] overflow-y-auto p-1">
            {searchable && !results.isFetching && items.length === 0 ? (
              <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
                No matches you can see.
              </Command.Empty>
            ) : null}
            {newShipperPhone ? (
              <Command.Group heading="Not on file" className={GROUP_CLASS}>
                <Command.Item
                  value="action-new-shipper"
                  className={ITEM_CLASS}
                  onSelect={() => go("/shippers", { newShipperPhone } satisfies NewShipperState)}
                >
                  <span className="flex-1">New shipper with this number</span>
                </Command.Item>
              </Command.Group>
            ) : null}

            {groupResults(items).map(([kind, results]) => (
              <Command.Group key={kind} heading={KIND_LABELS[kind]} className={GROUP_CLASS}>
                {results.map((item) => (
                  <Command.Item
                    key={item.targetPath + (item.ref ?? "") + item.title}
                    value={`${kind}-${item.targetPath}-${item.title}`}
                    onSelect={() => go(item.targetPath)}
                    className={ITEM_CLASS}
                  >
                    <span className="w-24 shrink-0 truncate font-mono text-xs text-muted-foreground">
                      {item.ref ?? ""}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{item.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.subtitle}
                      </span>
                    </span>
                    {item.status ? <StatusBadge status={item.status} /> : null}
                    <span className="hidden w-16 text-right text-xs text-muted-foreground md:block">
                      {formatAgo(item.updatedAt)}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            ))}

            {query.trim() === "" ? (
              <>
                <Command.Group heading="Go to" className={GROUP_CLASS}>
                  {pages.map((item) => (
                    <Command.Item
                      key={item.to}
                      value={`page-${item.to}`}
                      onSelect={() => go(item.to)}
                      className={ITEM_CLASS}
                    >
                      <span className="flex-1">{item.label}</span>
                      <Kbd keys={item.shortcut} />
                    </Command.Item>
                  ))}
                </Command.Group>
                <Command.Group heading="Console" className={GROUP_CLASS}>
                  <Command.Item
                    value="action-theme"
                    className={ITEM_CLASS}
                    onSelect={() => {
                      onToggleTheme();
                    }}
                  >
                    <span className="flex-1">Switch theme (system, light, dark)</span>
                  </Command.Item>
                  <Command.Item
                    value="action-shortcuts"
                    className={ITEM_CLASS}
                    onSelect={() => {
                      onOpenChange(false);
                      onShowShortcuts();
                    }}
                  >
                    <span className="flex-1">Keyboard shortcuts</span>
                    <Kbd keys="?" />
                  </Command.Item>
                  <Command.Item
                    value="action-sign-out"
                    className={ITEM_CLASS}
                    onSelect={() => {
                      onOpenChange(false);
                      void provider.signOut();
                    }}
                  >
                    <span className="flex-1">Sign out</span>
                  </Command.Item>
                </Command.Group>
              </>
            ) : null}
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

const GROUP_CLASS =
  "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-muted-foreground";
const ITEM_CLASS =
  "flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm data-[selected=true]:bg-primary-soft data-[selected=true]:text-primary-soft-foreground";

const KIND_LABELS: Record<SearchKind, string> = {
  booking: "Bookings",
  enquiry: "Enquiries",
  lead: "Website leads",
  shipper: "Shippers",
  transporter: "Transporters",
  vehicle: "Vehicles",
  driver: "Drivers",
  ticket: "Tickets",
};
const KIND_ORDER = Object.keys(KIND_LABELS) as SearchKind[];

/** Results grouped by type, in a fixed order agents learn. */
function groupResults(items: readonly SearchResult[]): [SearchKind, SearchResult[]][] {
  const groups = new Map<SearchKind, SearchResult[]>();
  for (const item of items) groups.set(item.kind, [...(groups.get(item.kind) ?? []), item]);
  return KIND_ORDER.filter((kind) => groups.has(kind)).map((kind) => [
    kind,
    groups.get(kind) ?? [],
  ]);
}
