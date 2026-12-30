import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { Input } from "@truckbuck/ui/input";
import { useToast } from "@truckbuck/ui/toaster";
import { groupByRegion } from "@truckbuck/utils";

import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { useConsoleApi } from "@/data/console-api-context";
import type {
  Pilot,
  PilotLane,
  PilotSide,
  ProblemReport,
  ProblemSeverity,
  ProblemStatus,
} from "@/data/pilot-api";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";
import { useCities } from "@/hooks/use-cities";
import { usePermission } from "@/hooks/use-permission";
import { formatShortIST } from "@/lib/format";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";

const REGION = { north: "North", east: "East", west: "West", south: "South" };

const SIDE: Record<PilotSide, string> = { shipper: "Customer", owner: "Truck owner" };

export function PilotRoute() {
  return (
    <RequirePermission anyOf={["tickets.view"]}>
      <PilotPage />
    </RequirePermission>
  );
}

/** The pilot's daily page: reported problems first, then who and where it is limited to. */
function PilotPage() {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const query = useQuery({
    queryKey: queryKeys.pilot(clientAccountId),
    queryFn: () => api.pilot(clientAccountId),
    refetchInterval: 60_000,
  });
  return (
    <>
      <PageHeader
        title="Pilot"
        description="Problems reported from the portal, and who can use it during the pilot. The pilot is done when no critical problem is open."
      />
      {query.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(query.error)}
        </p>
      ) : query.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="grid gap-6">
          <Problems pilot={query.data} />
          <Limits pilot={query.data} />
        </div>
      )}
    </>
  );
}

function useSetPilot() {
  const client = useQueryClient();
  const { clientAccountId } = useActiveMembership();
  return (pilot: Pilot) => client.setQueryData(queryKeys.pilot(clientAccountId), pilot);
}

function Problems({ pilot }: { pilot: Pilot }) {
  const { counts, reports } = pilot;
  return (
    <section className="grid gap-3" aria-labelledby="problems">
      <h2 id="problems" className="font-semibold">
        Reported problems
      </h2>
      <p className={counts.critical > 0 ? "text-sm font-semibold text-danger" : "text-sm"}>
        {counts.critical} critical open, {counts.unsorted} not sorted yet, {counts.open} open in
        all, {counts.today} reported today
      </p>
      {reports.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing reported yet.</p>
      ) : (
        <ul className="grid gap-2">
          {reports.map((r) => (
            <Problem key={`${r.id}:${r.severity}:${r.status}`} report={r} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Problem({ report }: { report: ProblemReport }) {
  const api = useConsoleApi();
  const setPilot = useSetPilot();
  const canEdit = usePermission("tickets.edit");
  const [severity, setSeverity] = useState<ProblemSeverity | "">(report.severity ?? "");
  const [status, setStatus] = useState<ProblemStatus>(report.status);
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: (chosen: ProblemSeverity) =>
      api.updateProblemReport(report.id, { severity: chosen, status, note }),
    onSuccess: setPilot,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (severity) save.mutate(severity);
  };
  return (
    <li className="grid gap-2 rounded-lg border bg-surface p-3 text-sm">
      <p className="font-medium break-words whitespace-pre-wrap">{report.message}</p>
      <p className="text-xs break-words text-muted-foreground">
        {[
          report.reporterName,
          SIDE[report.side],
          formatShortIST(report.createdAt),
          report.page,
          report.device,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {report.staffNote ? <p>Note: {report.staffNote}</p> : null}
      {canEdit ? (
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <SelectField
            aria-label="How serious"
            required
            value={severity}
            onChange={(e) => setSeverity(e.target.value as ProblemSeverity)}
          >
            <option value="" disabled>
              How serious?
            </option>
            <option value="critical">Critical</option>
            <option value="major">Major</option>
            <option value="minor">Minor</option>
          </SelectField>
          <SelectField
            aria-label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value as ProblemStatus)}
          >
            <option value="open">Open</option>
            <option value="fixed">Fixed</option>
            <option value="closed">Closed, no fix needed</option>
          </SelectField>
          <Input
            aria-label="What was done"
            placeholder={status === "open" ? "Note (optional)" : "What was done"}
            className="h-8 min-w-48 flex-1 text-sm"
            maxLength={1000}
            required={status !== "open"}
            minLength={5}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button type="submit" size="sm" loading={save.isPending}>
            Save
          </Button>
        </form>
      ) : null}
      {save.isError ? (
        <p role="alert" className="text-danger">
          {errorMessage(save.error)}
        </p>
      ) : null}
    </li>
  );
}

function Limits({ pilot }: { pilot: Pilot }) {
  const api = useConsoleApi();
  const setPilot = useSetPilot();
  const { toast } = useToast();
  const { clientAccountId } = useActiveMembership();
  const canEdit = usePermission("settings.edit");
  const [change, setChange] = useState<{
    title: string;
    detail: string;
    enabled: boolean;
    lanes: PilotLane[];
  } | null>(null);
  const [removing, setRemoving] = useState<Pilot["numbers"][number] | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [side, setSide] = useState<PilotSide>("shipper");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const add = useMutation({
    mutationFn: () => api.addPilotNumber(clientAccountId, { side, name, phone }),
    onSuccess: (next) => {
      setPilot(next);
      setName("");
      setPhone("");
    },
  });
  const states = new Map(useCities().map((c) => [c.slug, c.state]));
  const groups = groupByRegion(
    pilot.cities.map((c) => ({ ...c, state: states.get(c.slug) ?? "" })),
  );
  const city = (slug: string) => pilot.cities.find((c) => c.slug === slug)?.name ?? slug;
  const laneName = (lane: PilotLane) => `${city(lane.from)} to ${city(lane.to)}`;
  const known = pilot.lanes.some((l) => l.from === from && l.to === to);

  const cityPicker = (label: string, value: string, set: (v: string) => void) => (
    <SelectField aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{label}</option>
      {groups.map(({ region, cities }) => (
        <optgroup key={region ?? "other"} label={region ? REGION[region] : "Other"}>
          {cities.map((c) => (
            <option key={c.slug} value={c.slug}>
              {c.name}
            </option>
          ))}
        </optgroup>
      ))}
    </SelectField>
  );

  return (
    <section className="grid gap-4 text-sm" aria-labelledby="limits">
      <h2 id="limits" className="font-semibold">
        Who can use the portal
      </h2>
      <div className="flex flex-wrap items-center gap-3">
        <p>
          {pilot.enabled
            ? "Limited: only the numbers below can register, and customers can book only the lanes below."
            : "Open: anyone can register, and every lane can be booked. The lists below are not used."}
        </p>
        {canEdit ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              setChange({
                title: pilot.enabled ? "Open the portal to everyone" : "Limit the portal",
                detail: pilot.enabled
                  ? "Anyone will be able to register and book any lane."
                  : "New people will need an invited number. Anyone who already has access keeps it.",
                enabled: !pilot.enabled,
                lanes: pilot.lanes,
              })
            }
          >
            {pilot.enabled ? "Open to everyone" : "Limit to the pilot"}
          </Button>
        ) : null}
      </div>

      <div className="grid gap-2">
        <h3 className="font-medium">Pilot lanes</h3>
        {pilot.lanes.length === 0 ? (
          <p className="text-muted-foreground">No lanes listed, so every lane can be booked.</p>
        ) : (
          <ul className="grid gap-1">
            {pilot.lanes.map((lane) => (
              <li key={`${lane.from}:${lane.to}`} className="flex items-center gap-2">
                {laneName(lane)}
                {canEdit ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${laneName(lane)}`}
                    onClick={() =>
                      setChange({
                        title: "Remove a lane",
                        detail:
                          pilot.lanes.length === 1
                            ? `${laneName(lane)} is the last lane. With none listed, every lane can be booked.`
                            : `Customers will not be able to book ${laneName(lane)} during the pilot.`,
                        enabled: pilot.enabled,
                        lanes: pilot.lanes.filter((l) => l !== lane),
                      })
                    }
                  >
                    Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            {cityPicker("From city", from, setFrom)}
            {cityPicker("To city", to, setTo)}
            <Button
              size="sm"
              variant="secondary"
              disabled={!from || !to || from === to || known}
              onClick={() =>
                setChange({
                  title: "Add a lane",
                  detail: `${laneName({ from, to })}, one way. Add the return lane separately.`,
                  enabled: pilot.enabled,
                  lanes: [...pilot.lanes, { from, to }],
                })
              }
            >
              Add lane
            </Button>
          </div>
        ) : null}
      </div>

      <div className="grid gap-2">
        <h3 className="font-medium">Invited numbers</h3>
        {pilot.numbers.length === 0 ? (
          <p className="text-muted-foreground">Nobody invited yet.</p>
        ) : (
          <ul className="grid gap-1">
            {pilot.numbers.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{n.name}</span>
                <span className="text-muted-foreground">
                  {SIDE[n.side]} · {n.phoneMasked} · {n.joined ? "Joined" : "Not joined yet"}
                </span>
                {canEdit ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${n.name}`}
                    onClick={() => setRemoving(n)}
                  >
                    Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canEdit ? (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate();
            }}
          >
            <SelectField
              aria-label="Customer or truck owner"
              value={side}
              onChange={(e) => setSide(e.target.value as PilotSide)}
            >
              <option value="shipper">Customer</option>
              <option value="owner">Truck owner</option>
            </SelectField>
            <Input
              aria-label="Name"
              placeholder="Name"
              className="h-8 w-44 text-sm"
              required
              minLength={2}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Input
              aria-label="Mobile number"
              placeholder="Mobile number"
              type="tel"
              className="h-8 w-44 text-sm"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
            <Button type="submit" size="sm" variant="secondary" loading={add.isPending}>
              Invite
            </Button>
            <span className="text-muted-foreground">No message is sent. Tell them yourself.</span>
          </form>
        ) : null}
        {add.isError ? (
          <p role="alert" className="text-danger">
            {errorMessage(add.error)}
          </p>
        ) : null}
      </div>

      <ReasonDialog
        open={change !== null}
        onOpenChange={(open) => (open ? undefined : setChange(null))}
        title={change?.title ?? "Change the pilot"}
        description={change?.detail ?? ""}
        confirmLabel="Save"
        onConfirm={async (reason) => {
          if (!change) return;
          const { enabled, lanes } = change;
          setPilot(await api.savePilot(clientAccountId, { enabled, lanes }, reason));
          setFrom("");
          setTo("");
          toast({ title: "Pilot saved", variant: "success" });
        }}
      />
      <ReasonDialog
        open={removing !== null}
        onOpenChange={(open) => (open ? undefined : setRemoving(null))}
        title={removing ? `Remove ${removing.name}` : "Remove"}
        description={
          removing?.joined
            ? "They have already joined, and keep their access. This only removes the invitation."
            : "They will not be able to register while the portal is limited."
        }
        confirmLabel="Remove invitation"
        onConfirm={async (reason) => {
          if (!removing) return;
          setPilot(await api.removePilotNumber(removing.id, reason));
          toast({ title: "Invitation removed", variant: "success" });
        }}
      />
    </section>
  );
}
