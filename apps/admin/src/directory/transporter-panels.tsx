import { Fragment, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { CallButton } from "@/calls/call-button";
import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import type {
  BankAccount,
  KycCheck,
  KycKind,
  RecordRow,
  TransporterStatus,
} from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { CityTextField } from "@/directory/city-text-field";
import {
  errorMessage,
  normalisePhone,
  normaliseVehicleNumber,
  type StatusMove,
  transporterMoves,
} from "@/directory/directory-utils";
import { DocumentsPanel } from "@/directory/documents-panel";
import { INPUT_CLASS, Panel, TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { usePermission } from "@/hooks/use-permission";
import { formatShortIST, humanize } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

const str = (value: unknown): string =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
const list = (row: RecordRow, key: string): Record<string, unknown>[] =>
  Array.isArray(row[key]) ? (row[key] as Record<string, unknown>[]) : [];

/** Refreshes everything a transporter change can touch. */
function useRefreshTransporter(id: string) {
  const queryClient = useQueryClient();
  const { clientAccountId } = useActiveMembership();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.record(clientAccountId, "transporters", id),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.recordsAll(clientAccountId, "transporters"),
      }),
      queryClient.invalidateQueries({ queryKey: queryKeys.auditAll(clientAccountId) }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.transporterStats(clientAccountId, id),
      }),
      queryClient.invalidateQueries({ queryKey: queryKeys.bankAll(clientAccountId) }),
    ]);
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export function TransporterStatusBar({ row }: { row: RecordRow }) {
  const api = useConsoleApi();
  const { permissions } = useActiveMembership();
  const { toast } = useToast();
  const refresh = useRefreshTransporter(row.id);
  const [reasonFor, setReasonFor] = useState<StatusMove | null>(null);
  const current = str(row.status) as TransporterStatus;
  const moves = transporterMoves(current, permissions);

  const move = useMutation({
    mutationFn: ({ to, reason }: { to: TransporterStatus; reason?: string }) =>
      api.setTransporterStatus(row.id, to, reason),
    onSuccess: async (_data, { to }) => {
      await refresh();
      toast({ title: `Status: ${humanize(to).toLowerCase()}`, variant: "success" });
    },
  });

  if (moves.length === 0) return null;
  return (
    <div
      className="mb-3 flex flex-wrap items-center gap-2"
      role="toolbar"
      aria-label="Transporter status"
    >
      {moves.map((m) => (
        <Button
          key={m.to}
          size="sm"
          className="min-h-8"
          variant={m.to === "suspended" || m.to === "blacklisted" ? "secondary" : "primary"}
          disabled={move.isPending}
          onClick={() => {
            if (m.needsReason) setReasonFor(m);
            else
              move.mutate(
                { to: m.to },
                {
                  onError: (error) =>
                    toast({
                      title: "Not changed",
                      description: errorMessage(error),
                      variant: "danger",
                    }),
                },
              );
          }}
        >
          {m.label}
        </Button>
      ))}
      <ReasonDialog
        open={reasonFor !== null}
        onOpenChange={(open) => {
          if (!open) setReasonFor(null);
        }}
        title={reasonFor?.label ?? "Change status"}
        description={
          reasonFor?.to === "active"
            ? "Activation needs an approved PAN and at least one truck with valid RC, insurance, permit and fitness. The reason is stored in the audit log."
            : "Leaving active withdraws this transporter's open offers. The reason is stored in the audit log."
        }
        confirmLabel={reasonFor?.label ?? "Save"}
        suggestions={
          reasonFor?.to === "active"
            ? ["Documents verified on call", "Issue resolved, cleared by ops manager"]
            : ["Repeated no-shows", "Documents expired", "Fraud suspected"]
        }
        onConfirm={async (reason) => {
          if (reasonFor) await move.mutateAsync({ to: reasonFor.to, reason });
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

export function TransporterStatsRow({ id }: { id: string }) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const stats = useQuery({
    queryKey: queryKeys.transporterStats(clientAccountId, id),
    queryFn: () => api.transporterStats(id),
  });
  if (!stats.data) return null;
  const s = stats.data;
  const items: [string, string, string?][] = [
    ["Offers", String(s.offers)],
    ["Acceptance", s.acceptancePct === null ? "—" : `${s.acceptancePct}%`],
    ["Trips", String(s.trips)],
    [
      "On time",
      s.onTimePct === null ? "—" : `${s.onTimePct}%`,
      "Provisional: trips without a delay flag. Replaced by tracked arrival times in phase 6.",
    ],
    ["Trucks ready", `${s.dispatchableTrucks} of ${s.trucks}`],
  ];
  return (
    <dl className="sm:grid-cols-5 mb-3 grid grid-cols-2 gap-2" aria-label="Performance">
      {items.map(([label, value, title]) => (
        <div key={label} className="rounded-md border bg-surface px-3 py-2" title={title}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-lg font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// KYC checks
// ---------------------------------------------------------------------------

function useKycCheck() {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (input: {
      kind: KycKind;
      subjectType: "shipper" | "transporter" | "truck" | "driver" | "bank_account";
      subjectId: string;
    }) => api.runKycCheck({ accountId: clientAccountId, ...input }),
    onSuccess: async (check: KycCheck, input) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.kycChecks(clientAccountId, input.subjectId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.bankAll(clientAccountId) }),
      ]);
      toast({
        title: `${KYC_LABELS[input.kind]}: ${humanize(check.status).toLowerCase()}`,
        description: isPractice(check)
          ? "Practice result, not a real check. Review the papers by hand."
          : `Provider: ${check.provider}`,
        variant: isPractice(check) ? "default" : check.status === "verified" ? "success" : "danger",
      });
    },
    onError: (error) =>
      toast({ title: "Check not run", description: errorMessage(error), variant: "danger" }),
  });
}

/** The mock provider makes its answers up: never a reason to approve anyone. */
const isPractice = (check: KycCheck) => check.provider === "mock";

const KYC_LABELS: Record<KycKind, string> = {
  gstin: "GSTIN check",
  pan: "PAN check",
  vehicle_rc: "RC check",
  driving_licence: "Licence check",
  bank_account: "Bank check",
};

/** GSTIN / PAN checks for a shipper or transporter, and the last results. */
export function KycPanel({
  row,
  subjectType,
}: {
  row: RecordRow;
  subjectType: "shipper" | "transporter";
}) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const canRun = usePermission(["verification.create", "transporters.edit"]);
  const check = useKycCheck();
  const checks = useQuery({
    queryKey: queryKeys.kycChecks(clientAccountId, row.id),
    queryFn: () => api.listKycChecks(row.id),
  });

  return (
    <Panel
      title="KYC checks"
      id="record-kyc"
      actions={
        canRun ? (
          <>
            {(["gstin", "pan"] as const).map((kind) => (
              <Button
                key={kind}
                size="sm"
                variant="secondary"
                className="min-h-7"
                disabled={!str(row[kind]) || check.isPending}
                title={str(row[kind]) ? undefined : `No ${kind.toUpperCase()} on this record`}
                onClick={() => check.mutate({ kind, subjectType, subjectId: row.id })}
              >
                {KYC_LABELS[kind]}
              </Button>
            ))}
          </>
        ) : null
      }
    >
      <KycList checks={checks.data ?? []} />
    </Panel>
  );
}

function KycList({ checks }: { checks: KycCheck[] }) {
  if (checks.length === 0) return <p className="text-sm text-muted-foreground">No checks yet.</p>;
  return (
    <ul className="grid gap-1 text-sm">
      {checks.slice(0, 6).map((c) => (
        <li key={c.id} className="flex flex-wrap items-center gap-2">
          <span className="w-28">{KYC_LABELS[c.kind]}</span>
          <StatusBadge status={c.status} />
          <span className="text-xs text-muted-foreground">
            {c.provider} · {formatShortIST(c.createdAt)}
          </span>
          {isPractice(c) ? (
            <span className="text-xs font-semibold text-warning">
              Practice result, not a real check
            </span>
          ) : null}
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {Object.entries(c.summary)
              .map(([k, v]) => `${humanize(k)}: ${str(v) || String(v)}`)
              .join(" · ")}
          </span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Trucks
// ---------------------------------------------------------------------------

export function TrucksPanel({ row }: { row: RecordRow }) {
  const canEdit = usePermission("transporters.edit");
  const canCheck = usePermission(["verification.create", "transporters.edit"]);
  const check = useKycCheck();
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const trucks = list(row, "trucks");

  return (
    <Panel
      title="Trucks"
      id="record-trucks"
      actions={
        canEdit ? (
          <Button size="sm" variant="secondary" className="min-h-7" onClick={() => setAdding(true)}>
            Add truck
          </Button>
        ) : null
      }
    >
      {trucks.length === 0 ? (
        <p className="text-sm text-muted-foreground">No trucks yet.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th scope="col" className="py-1 pr-2 font-semibold">
                Vehicle
              </th>
              <th scope="col" className="py-1 pr-2 font-semibold">
                Type
              </th>
              <th scope="col" className="py-1 pr-2 font-semibold">
                Dispatch
              </th>
              <th scope="col" className="py-1 pr-2 font-semibold">
                RC / Ins. / Permit / Fitness
              </th>
              <th scope="col" className="py-1 font-semibold">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {trucks.map((truck) => {
              const id = str(truck.id);
              const blocked = str(truck.blocked_reason);
              const vehicle = str(truck.vehicle_number);
              return (
                <Fragment key={id}>
                  <tr className="border-b last:border-0">
                    <td className="py-1 pr-2 font-mono text-xs">{vehicle}</td>
                    <td className="py-1 pr-2">{str(truck.truck_type_slug)}</td>
                    <td className="py-1 pr-2">
                      {blocked ? (
                        <span className="text-danger">Blocked: {blocked}</span>
                      ) : (
                        <span className="text-success">Ready</span>
                      )}
                    </td>
                    <td className="py-1 pr-2 text-xs">
                      {["rc_expiry", "insurance_expiry", "permit_expiry", "fitness_expiry"]
                        .map((k) => str(truck[k]) || "—")
                        .join(" / ")}
                    </td>
                    <td className="py-1 text-right whitespace-nowrap">
                      {canCheck ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="min-h-7"
                          disabled={check.isPending}
                          onClick={() =>
                            check.mutate({
                              kind: "vehicle_rc",
                              subjectType: "truck",
                              subjectId: id,
                            })
                          }
                        >
                          RC check<span className="sr-only"> {vehicle}</span>
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="min-h-7"
                        aria-expanded={openId === id}
                        onClick={() => setOpenId(openId === id ? null : id)}
                      >
                        Documents<span className="sr-only"> {vehicle}</span>
                      </Button>
                    </td>
                  </tr>
                  {openId === id ? (
                    <tr>
                      <td colSpan={5} className="bg-surface-muted p-2">
                        <DocumentsPanel
                          ownerType="truck"
                          ownerId={id}
                          label={`${vehicle} documents`}
                        />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        Expiry dates come only from approved documents. A truck is blocked from dispatch when any of
        RC, insurance, permit or fitness is missing or expired.
      </p>
      <AddTruckDialog open={adding} onOpenChange={setAdding} transporterId={row.id} />
    </Panel>
  );
}

function AddTruckDialog({
  open,
  onOpenChange,
  transporterId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transporterId: string;
}) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const refresh = useRefreshTransporter(transporterId);
  const { toast } = useToast();
  const [vehicle, setVehicle] = useState("");
  const [type, setType] = useState("");
  const [capacity, setCapacity] = useState("");
  const [permit, setPermit] = useState("");
  const [city, setCity] = useState("");
  const [gps, setGps] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const truckTypes = useQuery({
    queryKey: queryKeys.truckTypes(),
    queryFn: api.listTruckTypes,
    enabled: open,
  });

  const add = useMutation({
    mutationFn: () =>
      api.addTruck({
        accountId: clientAccountId,
        transporterId,
        vehicleNumber: normaliseVehicleNumber(vehicle),
        truckTypeSlug: type,
        capacityTonnes: capacity ? Number(capacity) : null,
        bodyType: null,
        permitType: permit || null,
        hasGps: gps,
        lastKnownCity: city.trim() || null,
      }),
    onSuccess: async () => {
      await refresh();
      toast({
        title: "Truck added: upload its RC, insurance, permit and fitness",
        variant: "success",
      });
      onOpenChange(false);
      setVehicle("");
      setType("");
      setCapacity("");
      setPermit("");
      setCity("");
      setGps(false);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add truck"
      description="Expiry dates are filled in when the documents are approved."
      submitLabel="Add truck"
      pending={add.isPending}
      error={error}
      onSubmit={() => {
        if (normaliseVehicleNumber(vehicle).length < 6) return setError("Enter the vehicle number");
        if (!type) return setError("Pick the truck type");
        setError(null);
        add.mutate();
      }}
    >
      <TextField
        id="truck-vehicle"
        label="Vehicle number"
        placeholder="TN 01 AB 1234"
        autoComplete="off"
        value={vehicle}
        onChange={(e) => setVehicle(e.target.value)}
      />
      <label htmlFor="truck-type" className="grid gap-1 text-sm font-medium">
        Truck type
        <SelectField id="truck-type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Pick a type</option>
          {(truckTypes.data ?? []).map((t) => (
            <option key={t.slug} value={t.slug}>
              {t.name}
            </option>
          ))}
        </SelectField>
      </label>
      <TextField
        id="truck-capacity"
        label="Capacity (tonnes)"
        inputMode="decimal"
        value={capacity}
        onChange={(e) => setCapacity(e.target.value.replace(/[^0-9.]/g, ""))}
      />
      <label htmlFor="truck-permit" className="grid gap-1 text-sm font-medium">
        Permit
        <SelectField id="truck-permit" value={permit} onChange={(e) => setPermit(e.target.value)}>
          <option value="">Not known</option>
          <option value="national">National</option>
          <option value="state">State</option>
          <option value="other">Other</option>
        </SelectField>
      </label>
      <CityTextField
        id="truck-city"
        label="Usually found in (city)"
        value={city}
        onChange={(e) => setCity(e.target.value)}
      />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={gps} onChange={(e) => setGps(e.target.checked)} />
        Has GPS
      </label>
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Drivers
// ---------------------------------------------------------------------------

export function DriversPanel({ row }: { row: RecordRow }) {
  const canEdit = usePermission("transporters.edit");
  const canCheck = usePermission(["verification.create", "transporters.edit"]);
  const check = useKycCheck();
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const drivers = list(row, "drivers");

  return (
    <Panel
      title="Drivers"
      id="record-drivers"
      actions={
        canEdit ? (
          <Button size="sm" variant="secondary" className="min-h-7" onClick={() => setAdding(true)}>
            Add driver
          </Button>
        ) : null
      }
    >
      {drivers.length === 0 ? (
        <p className="text-sm text-muted-foreground">No drivers yet.</p>
      ) : (
        <ul className="grid gap-1 text-sm">
          {drivers.map((driver) => {
            const id = str(driver.id);
            const name = str(driver.name);
            return (
              <li key={id} className="border-b pb-1 last:border-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-32 font-medium">{name}</span>
                  <span className="text-muted-foreground">{str(driver.phone_masked)}</span>
                  <span className="text-xs text-muted-foreground">
                    Licence {str(driver.licence_expiry) || "not verified"}
                  </span>
                  <StatusBadge status={str(driver.status)} />
                  <span className="ml-auto">
                    <CallButton target="driver" id={id} name={name} />
                    {canCheck ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="min-h-7"
                        disabled={check.isPending}
                        onClick={() =>
                          check.mutate({
                            kind: "driving_licence",
                            subjectType: "driver",
                            subjectId: id,
                          })
                        }
                      >
                        Licence check<span className="sr-only"> {name}</span>
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-7"
                      aria-expanded={openId === id}
                      onClick={() => setOpenId(openId === id ? null : id)}
                    >
                      Documents<span className="sr-only"> {name}</span>
                    </Button>
                  </span>
                </div>
                {openId === id ? (
                  <div className="mt-1 rounded-md bg-surface-muted p-2">
                    <DocumentsPanel ownerType="driver" ownerId={id} label={`${name} documents`} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <AddDriverDialog open={adding} onOpenChange={setAdding} transporterId={row.id} />
    </Panel>
  );
}

function AddDriverDialog({
  open,
  onOpenChange,
  transporterId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transporterId: string;
}) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const refresh = useRefreshTransporter(transporterId);
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [licence, setLicence] = useState("");
  const [languages, setLanguages] = useState("hi");
  const [smartphone, setSmartphone] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: (mobile: string) =>
      api.addDriver({
        accountId: clientAccountId,
        transporterId,
        name: name.trim(),
        phone: `+91${mobile}`,
        licenceNumber: licence.trim().toUpperCase() || null,
        languages: languages
          .split(",")
          .map((l) => l.trim())
          .filter(Boolean),
        hasSmartphone: smartphone,
        appInstalled: false,
      }),
    onSuccess: async () => {
      await refresh();
      toast({ title: "Driver added: upload the licence for verification", variant: "success" });
      onOpenChange(false);
      setName("");
      setPhone("");
      setLicence("");
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add driver"
      description="The licence expiry is filled in when the licence document is approved."
      submitLabel="Add driver"
      pending={add.isPending}
      error={error}
      onSubmit={() => {
        const mobile = normalisePhone(phone);
        if (name.trim().length < 2) return setError("Enter the driver's name");
        if (!mobile) return setError("Enter a 10-digit mobile number");
        setError(null);
        add.mutate(mobile);
      }}
    >
      <TextField
        id="driver-name"
        label="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <TextField
        id="driver-phone"
        label="Mobile"
        inputMode="tel"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
      />
      <TextField
        id="driver-licence"
        label="Licence number"
        autoComplete="off"
        value={licence}
        onChange={(e) => setLicence(e.target.value)}
      />
      <TextField
        id="driver-languages"
        label="Languages"
        hint="Codes, comma separated: en, hi, ta"
        value={languages}
        onChange={(e) => setLanguages(e.target.value)}
      />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={smartphone}
          onChange={(e) => setSmartphone(e.target.checked)}
        />
        Has a smartphone
      </label>
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Bank details
// ---------------------------------------------------------------------------

export function BankPanel({ transporterId }: { transporterId: string }) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const canRequest = usePermission("transporters.edit");
  const [requesting, setRequesting] = useState(false);
  const accounts = useQuery({
    queryKey: queryKeys.bankAccounts(clientAccountId, transporterId),
    queryFn: () => api.listBankAccounts(transporterId),
  });

  return (
    <Panel
      title="Bank details"
      id="record-bank"
      actions={
        canRequest ? (
          <Button
            size="sm"
            variant="secondary"
            className="min-h-7"
            onClick={() => setRequesting(true)}
          >
            Request change
          </Button>
        ) : null
      }
    >
      {accounts.isError ? (
        <p role="alert" className="text-sm text-danger">
          {accounts.error.message}
        </p>
      ) : (accounts.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">No bank details on file.</p>
      ) : (
        <ul className="grid gap-2">
          {(accounts.data ?? []).map((account) => (
            <BankRow key={account.id} account={account} transporterId={transporterId} />
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        Account numbers stay masked. A change takes effect only after someone in finance, other than
        the requester, approves it.
      </p>
      <BankChangeDialog
        open={requesting}
        onOpenChange={setRequesting}
        transporterId={transporterId}
      />
    </Panel>
  );
}

/** One bank account with its check and, while pending, the run-check and approve actions. */
export function BankRow({
  account,
  transporterId,
  transporterName,
}: {
  account: BankAccount;
  transporterId: string;
  transporterName?: string;
}) {
  const api = useConsoleApi();
  const { staffId } = useActiveMembership();
  const refresh = useRefreshTransporter(transporterId);
  const canCheck = usePermission(["verification.create", "transporters.edit"]);
  const canApprove = usePermission("finance.approve");
  const check = useKycCheck();
  const [deciding, setDeciding] = useState<"approve" | "reject" | null>(null);
  const pending = account.status === "pending_approval";
  const ownRequest = account.requestedBy === staffId;

  const decide = useMutation({
    mutationFn: ({ approve, reason }: { approve: boolean; reason: string }) =>
      api.decideBankChange(account.id, approve, reason),
    onSuccess: () => refresh(),
  });

  return (
    <li className="rounded-md border p-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {transporterName ? <span className="font-medium">{transporterName}</span> : null}
        <span className="font-medium">{account.holderName}</span>
        <span className="font-mono">{account.accountMasked}</span>
        <span className="font-mono text-xs">{account.ifsc}</span>
        {account.bankName ? (
          <span className="text-xs text-muted-foreground">{account.bankName}</span>
        ) : null}
        <StatusBadge status={account.status} />
        <StatusBadge status={account.verification} />
        {account.verifiedName ? (
          <span className="text-xs text-muted-foreground">
            Name at bank: {account.verifiedName}
          </span>
        ) : null}
      </div>
      {account.requestReason ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Requested {formatShortIST(account.createdAt)}: {account.requestReason}
        </p>
      ) : null}
      {account.decisionReason ? (
        <p className="text-xs text-muted-foreground">Decision: {account.decisionReason}</p>
      ) : null}
      {pending ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {canCheck ? (
            <Button
              size="sm"
              variant="secondary"
              className="min-h-7"
              loading={check.isPending}
              onClick={() =>
                check.mutate({
                  kind: "bank_account",
                  subjectType: "bank_account",
                  subjectId: account.id,
                })
              }
            >
              Run bank check
            </Button>
          ) : null}
          {canApprove ? (
            <>
              <Button
                size="sm"
                className="min-h-7"
                disabled={ownRequest}
                title={ownRequest ? "Someone else must approve a change you requested" : undefined}
                onClick={() => setDeciding("approve")}
              >
                Approve change
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="min-h-7"
                disabled={ownRequest}
                onClick={() => setDeciding("reject")}
              >
                Reject
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      <ReasonDialog
        open={deciding !== null}
        onOpenChange={(open) => {
          if (!open) setDeciding(null);
        }}
        title={deciding === "approve" ? "Approve bank change" : "Reject bank change"}
        description="Payouts go to the active account. The reason is stored in the audit log."
        confirmLabel={deciding === "approve" ? "Approve" : "Reject"}
        suggestions={
          deciding === "approve"
            ? ["Penny-drop verified, cancelled cheque matches"]
            : ["Name does not match", "Owner did not confirm on call"]
        }
        onConfirm={async (reason) => {
          await decide.mutateAsync({ approve: deciding === "approve", reason });
        }}
      />
    </li>
  );
}

function BankChangeDialog({
  open,
  onOpenChange,
  transporterId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transporterId: string;
}) {
  const api = useConsoleApi();
  const refresh = useRefreshTransporter(transporterId);
  const { toast } = useToast();
  const [holder, setHolder] = useState("");
  const [account, setAccount] = useState("");
  const [confirm, setConfirm] = useState("");
  const [ifsc, setIfsc] = useState("");
  const [bank, setBank] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const request = useMutation({
    mutationFn: () =>
      api.requestBankChange({
        transporterId,
        holderName: holder.trim(),
        accountNumber: account,
        ifsc: ifsc.trim().toUpperCase(),
        bankName: bank.trim() || null,
        reason: reason.trim(),
      }),
    onSuccess: async () => {
      await refresh();
      toast({ title: "Bank change sent for finance approval", variant: "success" });
      onOpenChange(false);
      setHolder("");
      setAccount("");
      setConfirm("");
      setIfsc("");
      setBank("");
      setReason("");
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Request bank change"
      description="Confirm the change with the owner on a call first. Finance approves it after a bank check."
      submitLabel="Send for approval"
      pending={request.isPending}
      error={error}
      onSubmit={() => {
        if (holder.trim().length < 2) return setError("Enter the account holder's name");
        if (!/^\d{9,18}$/.test(account)) return setError("Account numbers have 9 to 18 digits");
        if (account !== confirm) return setError("The two account numbers do not match");
        if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc.trim().toUpperCase()))
          return setError("Enter a valid IFSC (like HDFC0001234)");
        if (reason.trim().length < 5) return setError("Enter the reason for the change");
        setError(null);
        request.mutate();
      }}
    >
      <TextField
        id="bank-holder"
        label="Account holder"
        value={holder}
        onChange={(e) => setHolder(e.target.value)}
      />
      <TextField
        id="bank-account"
        label="Account number"
        inputMode="numeric"
        autoComplete="off"
        value={account}
        onChange={(e) => setAccount(e.target.value.replace(/\D/g, ""))}
      />
      <TextField
        id="bank-account-confirm"
        label="Account number again"
        inputMode="numeric"
        autoComplete="off"
        onPaste={(e) => e.preventDefault()}
        value={confirm}
        onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ""))}
      />
      <TextField
        id="bank-ifsc"
        label="IFSC"
        value={ifsc}
        onChange={(e) => setIfsc(e.target.value)}
      />
      <TextField
        id="bank-name"
        label="Bank (optional)"
        value={bank}
        onChange={(e) => setBank(e.target.value)}
      />
      <div className="grid gap-1">
        <label htmlFor="bank-reason" className="text-sm font-medium">
          Reason (saved in the audit log)
        </label>
        <textarea
          id="bank-reason"
          rows={2}
          className={`${INPUT_CLASS} h-auto py-1.5`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </FormDialog>
  );
}
