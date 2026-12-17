import { type ReactNode, useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { useNavigate, useSearchParams } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { DataTable, Pager } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { SelectField } from "@/components/select-field";
import type { RecordRow, RecordScreen, SavedView } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { usePermission } from "@/hooks/use-permission";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { downloadCsv, toCsv } from "@/lib/csv";
import { SCREEN_QUERIES } from "@/records/screen-queries";
import { SCREEN_VIEWS } from "@/records/screens";
import { useActiveMembership } from "@/tenant/tenant-context";

const PAGE_SIZE = 50;

/**
 * The standard list screen: server paging, filters and free text in the URL
 * (a link reproduces the view), saved views per user, density toggle, and a
 * permission-gated, audited CSV export.
 */
export function ListPage({ screen, actions }: { screen: RecordScreen; actions?: ReactNode }) {
  const view = SCREEN_VIEWS[screen];
  const module = SCREEN_QUERIES[screen].module;
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const canExport = usePermission(`${module}.export`);
  const textRef = useRef<HTMLInputElement>(null);
  const [textDraft, setTextDraft] = useState(params.get("q") ?? "");
  const [density, setDensity] = useState<"compact" | "comfortable">("compact");

  const page = Math.max(0, Number(params.get("page") ?? 0) || 0);
  const filters = useMemo(() => {
    const active: Record<string, string> = {};
    for (const filter of view.filters) {
      const value = params.get(filter.key);
      if (value) active[filter.key] = value;
    }
    return active;
  }, [params, view.filters]);
  const text = params.get("q") ?? "";
  const listParams = {
    accountId: membership.clientAccountId,
    screen,
    page,
    pageSize: PAGE_SIZE,
    filters,
    ...(text ? { text } : {}),
  };

  const records = useQuery({
    queryKey: queryKeys.records(listParams),
    queryFn: () => api.listRecords(listParams),
    placeholderData: keepPreviousData,
  });
  const savedViews = useQuery({
    queryKey: queryKeys.savedViews(membership.clientAccountId, screen),
    queryFn: () => api.listSavedViews(membership.clientAccountId, screen),
    staleTime: 5 * 60_000,
  });

  useHotkeys({ f: () => textRef.current?.focus() });

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: true });
  }

  function applyView(saved: SavedView) {
    setParams(new URLSearchParams(saved.params), { replace: true });
    setTextDraft(saved.params.q ?? "");
    setDensity(saved.density);
  }

  const saveView = useMutation({
    mutationFn: (name: string) =>
      api.saveView(membership.clientAccountId, membership.staffId, {
        screen,
        name,
        params: Object.fromEntries([...params.entries()].filter(([k]) => k !== "page")),
        density,
        isDefault: false,
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.savedViews(membership.clientAccountId, screen),
      }),
  });

  const exportCsv = useMutation({
    mutationFn: () =>
      api.exportRecords({
        accountId: membership.clientAccountId,
        screen,
        filters,
        ...(text ? { text } : {}),
      }),
    onSuccess: (rows) => {
      downloadCsv(
        `${screen}-${new Date().toISOString().slice(0, 10)}.csv`,
        toCsv(
          view.columns.map((c) => c.header),
          rows.map((row) => view.columns.map((c) => c.csv(row))),
        ),
      );
      toast({
        title: `Exported ${rows.length} rows`,
        description: "The export is recorded in the audit log.",
        variant: "success",
      });
    },
    onError: (error) =>
      toast({ title: "Export refused", description: error.message, variant: "danger" }),
  });

  const columns = useMemo<ColumnDef<RecordRow, unknown>[]>(
    () =>
      view.columns.map((column) => ({
        header: column.header,
        ...(column.width ? { size: column.width } : {}),
        cell: ({ row }) => column.cell(row.original),
      })),
    [view.columns],
  );

  return (
    <>
      <PageHeader
        title={view.title}
        description={view.description}
        actions={
          <>
            {actions}
            <SelectField
              aria-label="Saved views"
              value=""
              onChange={(event) => {
                const saved = savedViews.data?.find((v) => v.id === event.target.value);
                if (saved) applyView(saved);
              }}
            >
              <option value="">Saved views…</option>
              {(savedViews.data ?? []).map((saved) => (
                <option key={saved.id} value={saved.id}>
                  {saved.name}
                </option>
              ))}
            </SelectField>
            <Button
              size="sm"
              variant="secondary"
              className="min-h-8"
              onClick={() => {
                const name = window.prompt("Name this view");
                if (name?.trim()) saveView.mutate(name.trim());
              }}
            >
              Save view
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="min-h-8"
              aria-pressed={density === "comfortable"}
              onClick={() => setDensity((d) => (d === "compact" ? "comfortable" : "compact"))}
            >
              {density === "compact" ? "Comfortable rows" : "Compact rows"}
            </Button>
            {canExport ? (
              <Button
                size="sm"
                variant="secondary"
                className="min-h-8"
                loading={exportCsv.isPending}
                onClick={() => exportCsv.mutate()}
              >
                Export CSV
              </Button>
            ) : null}
          </>
        }
      />
      <div className="mb-2 flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            setParam("q", textDraft.trim() || null);
          }}
        >
          <input
            ref={textRef}
            type="search"
            aria-label={`Filter ${view.title.toLowerCase()}`}
            placeholder="Filter (press f)…"
            value={textDraft}
            onChange={(event) => setTextDraft(event.target.value)}
            className="h-8 w-56 rounded-md border border-border-strong bg-surface px-2 text-sm focus-ring"
          />
        </form>
        {view.filters.map((filter) => (
          <label key={filter.key} className="flex items-center gap-1 text-sm">
            {filter.label}
            <SelectField
              value={params.get(filter.key) ?? ""}
              onChange={(e) => setParam(filter.key, e.target.value || null)}
            >
              <option value="">All</option>
              {filter.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </SelectField>
          </label>
        ))}
        {[...params.keys()].some((k) => k !== "page") ? (
          <button
            type="button"
            className="text-sm text-link underline"
            onClick={() => {
              setTextDraft("");
              setParams(new URLSearchParams(), { replace: true });
            }}
          >
            Clear
          </button>
        ) : null}
        {records.isError ? (
          <span role="alert" className="text-sm text-danger">
            {records.error.message}
          </span>
        ) : null}
      </div>
      <DataTable
        data={records.data?.rows ?? []}
        columns={columns}
        caption={view.title}
        getRowId={(row) => row.id}
        onOpen={(row) => void navigate(`${view.path}/${row.id}`)}
        loading={records.isPending}
        density={density}
        emptyMessage="Nothing matches these filters."
      />
      <Pager
        page={page}
        pageSize={PAGE_SIZE}
        total={records.data?.total ?? 0}
        onPage={(next) => setParam("page", next > 0 ? String(next) : null)}
      />
    </>
  );
}
