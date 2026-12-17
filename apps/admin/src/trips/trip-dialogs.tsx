import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@truckbuck/ui/dialog";

import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import type { PodFile, Severity, TripDetail } from "@/data/trips-api";
import { errorMessage } from "@/directory/directory-utils";
import { INPUT_CLASS, TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { istLocalToIso } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

const POD_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const MAX_POD_BYTES = 10 * 1024 * 1024;

/** Raises an exception from its playbook: type, severity and what happened. */
export function RaiseExceptionDialog({
  detail,
  onClose,
  onSaved,
}: {
  detail: TripDetail;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const api = useConsoleApi();
  const [type, setType] = useState("");
  const [severity, setSeverity] = useState<Severity | "">("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const playbooks = useQuery({
    queryKey: queryKeys.exceptionPlaybooks(),
    queryFn: () => api.exceptionPlaybooks(),
    staleTime: 10 * 60_000,
  });
  const picked = playbooks.data?.find((p) => p.exceptionType === type) ?? null;
  const raise = useMutation({
    mutationFn: () => api.raiseException(detail.booking.id, type, severity || null, notes.trim()),
    onSuccess: () =>
      onSaved(picked?.blocksTrip ? `${picked.label}: trip stopped` : "Exception raised"),
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={`Raise an exception: ${detail.booking.ref}`}
      description="The playbook adds its checklist and deadline. A breakdown, accident or wrong address stops the trip until a team lead resumes it."
      submitLabel="Raise"
      pending={raise.isPending}
      error={error}
      onSubmit={() => {
        if (!type) return setError("Pick what went wrong");
        if (notes.trim().length < 5) return setError("Say what happened (a few words)");
        setError(null);
        raise.mutate();
      }}
    >
      <div className="grid gap-1">
        <label htmlFor="ex-type" className="text-sm font-medium">
          What went wrong
        </label>
        <select
          id="ex-type"
          className={INPUT_CLASS}
          value={type}
          onChange={(e) => setType(e.target.value)}
        >
          <option value="">Pick…</option>
          {(playbooks.data ?? []).map((p) => (
            <option key={p.exceptionType} value={p.exceptionType}>
              {p.label}
              {p.blocksTrip ? " (stops the trip)" : ""}
            </option>
          ))}
        </select>
      </div>
      {picked ? (
        <ul className="list-disc pl-5 text-xs text-muted-foreground">
          {picked.checklist.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : null}
      <div className="grid gap-1">
        <label htmlFor="ex-severity" className="text-sm font-medium">
          Severity
        </label>
        <select
          id="ex-severity"
          className={INPUT_CLASS}
          value={severity}
          onChange={(e) => setSeverity(e.target.value as Severity | "")}
        >
          <option value="">Playbook default{picked ? ` (${picked.defaultSeverity})` : ""}</option>
          {(["low", "medium", "high", "critical"] as const).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1">
        <label htmlFor="ex-notes" className="text-sm font-medium">
          What happened
        </label>
        <textarea
          id="ex-notes"
          rows={3}
          className={`${INPUT_CLASS} h-auto py-1`}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
    </FormDialog>
  );
}

/** Uploads the POD photos or PDF and the delivery details; moves the booking to POD collected. */
export function PodDialog({
  detail,
  onClose,
  onSaved,
}: {
  detail: TripDetail;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const [files, setFiles] = useState<File[]>([]);
  const [receivedBy, setReceivedBy] = useState("");
  const [receivedAt, setReceivedAt] = useState("");
  const [packages, setPackages] = useState("");
  const [shortage, setShortage] = useState("");
  const [damage, setDamage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = useMutation({
    mutationFn: () => {
      const at = receivedAt ? istLocalToIso(receivedAt) : null;
      return api.submitPod({
        accountId: membership.clientAccountId,
        bookingId: detail.booking.id,
        receivedBy: receivedBy.trim(),
        ...(at ? { receivedAt: at } : {}),
        ...(packages ? { packagesReceived: Number(packages) } : {}),
        ...(shortage.trim() ? { shortageNotes: shortage.trim() } : {}),
        ...(damage.trim() ? { damageNotes: damage.trim() } : {}),
        files,
      });
    },
    onSuccess: () => onSaved("POD submitted: waiting for a team lead to verify"),
    onError: (e) => setError(errorMessage(e)),
  });
  const booked = detail.booking.packages;
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={`POD: ${detail.booking.ref}`}
      description="Photos or a PDF of the signed delivery note. Someone other than you verifies it."
      submitLabel="Submit POD"
      pending={submit.isPending}
      error={error}
      onSubmit={() => {
        if (files.length === 0) return setError("Attach the POD photo or PDF");
        if (files.length > 10) return setError("Attach at most 10 files");
        const bad = files.find((f) => !POD_TYPES.includes(f.type) || f.size > MAX_POD_BYTES);
        if (bad) return setError(`${bad.name}: JPEG, PNG, WebP or PDF up to 10 MB`);
        if (receivedBy.trim().length < 2) return setError("Who received the load?");
        if (packages && !(Number(packages) >= 0)) return setError("Packages must be a number");
        if (receivedAt && !istLocalToIso(receivedAt))
          return setError("Enter a valid date and time");
        setError(null);
        submit.mutate();
      }}
    >
      <div className="grid gap-1">
        <label htmlFor="pod-files" className="text-sm font-medium">
          POD files
        </label>
        <input
          id="pod-files"
          type="file"
          multiple
          accept={POD_TYPES.join(",")}
          className="text-sm file:mr-2 file:rounded-md file:border file:border-border-strong file:bg-surface file:px-2 file:py-1 file:text-sm file:text-foreground"
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
        />
        {files.length ? (
          <p className="text-xs text-muted-foreground">
            {files.length} file{files.length === 1 ? "" : "s"}:{" "}
            {files.map((f) => f.name).join(", ")}
          </p>
        ) : null}
      </div>
      <TextField
        id="pod-received-by"
        label="Received by"
        value={receivedBy}
        onChange={(e) => setReceivedBy(e.target.value)}
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          id="pod-received-at"
          label="Received at (IST)"
          type="datetime-local"
          value={receivedAt}
          hint="Leave empty for now"
          onChange={(e) => setReceivedAt(e.target.value)}
        />
        <TextField
          id="pod-packages"
          label="Packages received"
          inputMode="numeric"
          value={packages}
          hint={booked ? `Booked: ${booked}` : undefined}
          onChange={(e) => setPackages(e.target.value.replace(/\D/g, ""))}
        />
      </div>
      <TextField
        id="pod-shortage"
        label="Shortage"
        value={shortage}
        onChange={(e) => setShortage(e.target.value)}
      />
      <TextField
        id="pod-damage"
        label="Damage"
        value={damage}
        onChange={(e) => setDamage(e.target.value)}
      />
    </FormDialog>
  );
}

/** Opens one POD file (each open is audited); fetched as a blob so the page never frames storage. */
export function PodFileDialog({ file, onClose }: { file: PodFile; onClose: () => void }) {
  const api = useConsoleApi();
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const load = useMutation({
    mutationFn: async () => {
      const { url, mimeType } = await api.podFileUrl(file.id);
      const response = await fetch(url);
      if (!response.ok) throw new Error("The file could not be downloaded");
      const blob = await response.blob();
      return { href: URL.createObjectURL(blob), mimeType: mimeType ?? blob.type };
    },
    onSuccess: ({ href }) => setObjectUrl(href),
  });
  const { mutate } = load;
  useEffect(() => {
    mutate();
  }, [mutate]);
  useEffect(
    () => () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    },
    [objectUrl],
  );
  const isImage = (load.data?.mimeType ?? file.mimeType ?? "").startsWith("image/");
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-3xl gap-3 p-5">
        <DialogHeader>
          <DialogTitle className="text-lg">{file.fileName}</DialogTitle>
          <DialogDescription className="text-sm">
            Opening a POD file is recorded in the audit log.
          </DialogDescription>
        </DialogHeader>
        {load.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(load.error)}
          </p>
        ) : !objectUrl ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : isImage ? (
          <div className="max-h-[70dvh] overflow-auto rounded-md border bg-surface-muted">
            <img src={objectUrl} alt={`POD file ${file.fileName}`} className="max-w-full" />
          </div>
        ) : (
          <iframe
            src={objectUrl}
            title={`POD file ${file.fileName}`}
            className="h-[70dvh] w-full rounded-md border"
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
