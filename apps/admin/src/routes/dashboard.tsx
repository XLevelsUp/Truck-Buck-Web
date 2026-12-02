import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { can, LEAD_STATUSES, roleLabel } from "@truckbuck/types/ops";

import { Kbd } from "@/components/kbd";
import { PageHeader } from "@/components/page-header";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { humanize } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

/** Start screen: what is waiting, and how to get to it fast. */
export function DashboardPage() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const showLeads = can(membership.permissions, "leads.view");

  const counts = useQuery({
    queryKey: queryKeys.leadCounts(membership.clientAccountId),
    queryFn: () => api.leadStatusCounts(membership.clientAccountId),
    enabled: showLeads,
  });

  return (
    <>
      <PageHeader
        title={`Hello, ${membership.fullName.split(" ")[0] ?? membership.fullName}`}
        description={`${roleLabel(membership.roleKey, membership.roleName)} · ${membership.accountName}`}
      />

      {showLeads ? (
        <section aria-labelledby="leads-heading" className="mb-4">
          <h2 id="leads-heading" className="mb-2 text-sm font-semibold">
            Leads you can see
          </h2>
          <ul className="grid grid-cols-2 gap-2 md:grid-cols-5">
            {LEAD_STATUSES.map((status) => (
              <li key={status}>
                <Link
                  to={`/leads?status=${status}`}
                  className="block rounded-lg border bg-surface p-3 focus-ring hover:bg-surface-muted"
                >
                  <span className="block text-xs text-muted-foreground">{humanize(status)}</span>
                  <span className="block text-2xl font-bold tabular-nums">
                    {counts.data ? counts.data[status].toLocaleString("en-IN") : "–"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {counts.isError ? (
            <p role="alert" className="mt-1 text-sm text-danger">
              {counts.error.message}
            </p>
          ) : null}
        </section>
      ) : (
        <p className="mb-4 rounded-lg border bg-surface p-3 text-sm text-muted-foreground">
          Your queues (dispatch, trips, verification, finance) arrive in the next phases of the
          console. Leads are not part of your role.
        </p>
      )}

      <section aria-labelledby="keys-heading" className="rounded-lg border bg-surface p-3 text-sm">
        <h2 id="keys-heading" className="mb-1 font-semibold">
          Faster with the keyboard
        </h2>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
          <span>
            Search <Kbd keys="mod+k" />
          </span>
          <span>
            Leads <Kbd keys="g l" />
          </span>
          <span>
            All shortcuts <Kbd keys="?" />
          </span>
        </p>
      </section>
    </>
  );
}
