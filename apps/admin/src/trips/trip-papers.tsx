import { type ComponentProps, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import type { EwayDraft, TripPaperKind } from "@/data/trips-api";
import { errorMessage } from "@/directory/directory-utils";
import { Panel, TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { formatShortIST } from "@/lib/format";

const PAPER_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

/**
 * The trip's papers: the LR (issued on loading, as a PDF without prices), the
 * signed LR copy and the e-way bill. The customer portal shows the same LR
 * number and files. Opening an uploaded file is written to the audit log.
 */
export function TripPapersPanel({
  accountId,
  bookingId,
  canEdit,
}: {
  accountId: string;
  bookingId: string;
  canEdit: boolean;
}) {
  const api = useConsoleApi();
  const client = useQueryClient();
  const { toast } = useToast();
  const key = queryKeys.tripPapers(accountId, bookingId);
  const papers = useQuery({ queryKey: key, queryFn: () => api.tripPapers(bookingId) });
  // Under the papers key, so every change refreshes both.
  const eway = useQuery({ queryKey: [...key, "eway"], queryFn: () => api.ewayDraft(bookingId) });
  const [dialog, setDialog] = useState<"signed" | "eway" | "eway-create" | "eway-cancel" | null>(
    null,
  );

  const done = async (title: string) => {
    setDialog(null);
    await client.invalidateQueries({ queryKey: key });
    toast({ title, variant: "success" });
  };
  const fail = (e: unknown) =>
    toast({ title: "Not done", description: errorMessage(e), variant: "danger" });

  const open = useMutation({
    mutationFn: (kind: TripPaperKind) => api.tripPaperUrl(bookingId, kind),
    onSuccess: (url) => window.open(url, "_blank", "noopener,noreferrer"),
    onError: fail,
  });
  const issue = useMutation({
    mutationFn: () => api.issueLr(bookingId),
    onSuccess: (number) => done(`LR ${number} issued`),
    onError: fail,
  });

  const changeVehicle = useMutation({
    mutationFn: () => api.requestEwayBill(bookingId, "vehicle"),
    onSuccess: () => done("Truck changed on the e-way bill"),
    onError: fail,
  });

  if (papers.isError) {
    return (
      <Panel title="Papers" id="trip-papers">
        <p role="alert" className="text-sm text-danger">
          {errorMessage(papers.error)}
        </p>
      </Panel>
    );
  }
  if (!papers.data) return null;
  const { lr, canIssueLr, ewayBill } = papers.data;
  const openButton = (label: string, kind: TripPaperKind) => (
    <Button
      size="sm"
      variant="ghost"
      className="min-h-7 px-2"
      loading={open.isPending && open.variables === kind}
      onClick={() => open.mutate(kind)}
    >
      {label}
    </Button>
  );

  return (
    <Panel title="Papers" id="trip-papers">
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">LR</dt>
        <dd className="flex flex-wrap items-center gap-2">
          {lr ? (
            <>
              <span className="font-mono">{lr.number}</span>
              <span className="text-xs text-muted-foreground">
                issued {formatShortIST(lr.issuedAt)}
              </span>
              {openButton("LR PDF", "lr_pdf")}
              {lr.signed ? (
                <>
                  {openButton("Signed copy", "lr_signed")}
                  {lr.signedAt ? (
                    <span className="text-xs text-muted-foreground">
                      uploaded {formatShortIST(lr.signedAt)}
                    </span>
                  ) : null}
                </>
              ) : canEdit ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="min-h-7"
                  onClick={() => setDialog("signed")}
                >
                  Upload signed LR
                </Button>
              ) : null}
            </>
          ) : canIssueLr && canEdit ? (
            <Button
              size="sm"
              variant="secondary"
              className="min-h-7"
              loading={issue.isPending}
              onClick={() => issue.mutate()}
            >
              Issue LR
            </Button>
          ) : (
            <span className="text-muted-foreground">Issued automatically when loaded</span>
          )}
        </dd>
        <dt className="text-muted-foreground">E-way bill</dt>
        <dd className="flex flex-wrap items-center gap-2">
          {ewayBill.number ? (
            <span className="font-mono">{ewayBill.number}</span>
          ) : (
            <span className="text-muted-foreground">None yet</span>
          )}
          {eway.data?.sample ? (
            <span className="text-xs font-semibold text-warning">
              Sample, not valid on the road
            </span>
          ) : null}
          {ewayBill.validUntil ? (
            <span className="text-xs text-muted-foreground">valid until {ewayBill.validUntil}</span>
          ) : null}
          {ewayBill.hasFile ? openButton("Open file", "eway_bill") : null}
          {canEdit ? (
            <Button
              size="sm"
              variant="secondary"
              className="min-h-7"
              onClick={() => setDialog("eway")}
            >
              {ewayBill.number ? "Change" : "Add e-way bill"}
            </Button>
          ) : null}
          {canEdit && eway.data?.canCreate ? (
            <Button
              size="sm"
              variant="secondary"
              className="min-h-7"
              onClick={() => setDialog("eway-create")}
            >
              Create e-way bill
            </Button>
          ) : null}
          {canEdit && eway.data?.canChangeVehicle ? (
            <Button
              size="sm"
              variant="secondary"
              className="min-h-7"
              loading={changeVehicle.isPending}
              onClick={() => changeVehicle.mutate()}
            >
              Update truck to {eway.data.draft.vehicleNumber}
            </Button>
          ) : null}
          {canEdit && eway.data?.canCancel ? (
            <Button
              size="sm"
              variant="ghost"
              className="min-h-7"
              onClick={() => setDialog("eway-cancel")}
            >
              Cancel e-way bill
            </Button>
          ) : null}
          {eway.data?.lastError ? (
            <p className="basis-full text-xs text-danger">Last request: {eway.data.lastError}</p>
          ) : null}
        </dd>
      </dl>
      {dialog === "signed" ? (
        <SignedLrDialog
          accountId={accountId}
          bookingId={bookingId}
          onClose={() => setDialog(null)}
          onSaved={() => done("Signed LR saved")}
        />
      ) : null}
      {dialog === "eway" ? (
        <EwayBillDialog
          accountId={accountId}
          bookingId={bookingId}
          initial={{ number: ewayBill.number ?? "", validUntil: ewayBill.validUntil ?? "" }}
          onClose={() => setDialog(null)}
          onSaved={() => done("E-way bill saved")}
        />
      ) : null}
      {dialog === "eway-create" && eway.data ? (
        <CreateEwayDialog
          bookingId={bookingId}
          draft={eway.data.draft}
          onClose={() => setDialog(null)}
          onSaved={() => done("E-way bill created")}
        />
      ) : null}
      {dialog === "eway-cancel" ? (
        <CancelEwayDialog
          bookingId={bookingId}
          onClose={() => setDialog(null)}
          onSaved={() => done("E-way bill cancelled")}
        />
      ) : null}
    </Panel>
  );
}

function FileField({
  id,
  label,
  hint,
  onFile,
}: {
  id: string;
  label: string;
  hint: string;
  onFile: (file: File | null) => void;
}) {
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        type="file"
        accept={PAPER_ACCEPT}
        className="text-sm"
        aria-describedby={`${id}-hint`}
        onChange={(e) => onFile(e.target.files?.[0] ?? null)}
      />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {hint}
      </p>
    </div>
  );
}

function SignedLrDialog({
  accountId,
  bookingId,
  onClose,
  onSaved,
}: {
  accountId: string;
  bookingId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const api = useConsoleApi();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (f: File) => api.saveSignedLr({ accountId, bookingId, file: f }),
    onSuccess: onSaved,
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Upload the signed LR"
      description="The copy signed at pickup. The shipper sees it on their booking page."
      submitLabel="Save"
      pending={save.isPending}
      error={error}
      onSubmit={() => {
        if (!file) return setError("Choose the scan or photo");
        setError(null);
        save.mutate(file);
      }}
    >
      <FileField
        id="signed-lr-file"
        label="Signed LR"
        hint="PDF or photo, up to 5 MB."
        onFile={setFile}
      />
    </FormDialog>
  );
}

function EwayBillDialog({
  accountId,
  bookingId,
  initial,
  onClose,
  onSaved,
}: {
  accountId: string;
  bookingId: string;
  initial: { number: string; validUntil: string };
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const api = useConsoleApi();
  const [number, setNumber] = useState(initial.number);
  const [validUntil, setValidUntil] = useState(initial.validUntil);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () =>
      api.saveEwayBill({
        accountId,
        bookingId,
        number,
        ...(validUntil ? { validUntil } : {}),
        ...(file ? { file } : {}),
      }),
    onSuccess: onSaved,
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="E-way bill"
      description="Goes on the LR and the shipper's booking page."
      submitLabel="Save"
      pending={save.isPending}
      error={error}
      onSubmit={() => {
        if (!/^\d{12}$/.test(number.replace(/\s/g, ""))) {
          return setError("Enter the 12-digit e-way bill number");
        }
        setError(null);
        save.mutate();
      }}
    >
      <TextField
        id="eway-number"
        label="E-way bill number"
        inputMode="numeric"
        value={number}
        onChange={(e) => setNumber(e.target.value)}
      />
      <TextField
        id="eway-valid"
        label="Valid until"
        type="date"
        value={validUntil}
        onChange={(e) => setValidUntil(e.target.value)}
        hint="Optional"
      />
      <FileField
        id="eway-file"
        label="Copy of the e-way bill"
        hint="Optional. PDF or photo, up to 5 MB."
        onFile={setFile}
      />
    </FormDialog>
  );
}

/** Asks the GST provider for a bill. The server checks every field again and names the one to fix. */
function CreateEwayDialog({
  bookingId,
  draft,
  onClose,
  onSaved,
}: {
  bookingId: string;
  draft: EwayDraft["draft"];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const api = useConsoleApi();
  const [form, setForm] = useState({
    doc_number: "",
    doc_date: "",
    value: "",
    from_gstin: draft.fromGstin ?? "",
    to_gstin: "",
    from_pincode: draft.fromPincode ?? "",
    to_pincode: draft.toPincode ?? "",
    goods: draft.goods ?? "",
    hsn: "",
    distance_km: "",
  });
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (paise: number) => {
      const { value: _value, ...rest } = form;
      return api.requestEwayBill(bookingId, "create", { ...rest, value_paise: String(paise) });
    },
    onSuccess: onSaved,
    onError: (e) => setError(errorMessage(e)),
  });
  const field = (name: keyof typeof form, label: string, extra: ComponentProps<"input"> = {}) => (
    <TextField
      {...extra}
      id={`eway-${name}`}
      label={label}
      value={form[name]}
      onChange={(e) => setForm({ ...form, [name]: e.target.value })}
    />
  );
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Create an e-way bill"
      description={`Truck ${draft.vehicleNumber ?? "not set"}, ${draft.fromPlace ?? "?"} to ${draft.toPlace ?? "?"}. Copy the details from the shipper's invoice.`}
      submitLabel="Create"
      pending={save.isPending}
      error={error}
      onSubmit={() => {
        const paise = Math.round(Number(form.value.replace(/[,\s]/g, "")) * 100);
        if (!Number.isFinite(paise) || paise <= 0) return setError("Enter the value of the goods");
        setError(null);
        save.mutate(paise);
      }}
    >
      <div className="sm:grid-cols-2 grid gap-3">
        {field("doc_number", "Invoice or challan number")}
        {field("doc_date", "Invoice date", { type: "date" })}
        {field("from_gstin", "Sender's GSTIN (or URP)")}
        {field("to_gstin", "Receiver's GSTIN (or URP)")}
        {field("from_pincode", "Pickup pincode", { inputMode: "numeric" })}
        {field("to_pincode", "Drop pincode", { inputMode: "numeric" })}
        {field("goods", "Goods")}
        {field("hsn", "HSN code", { inputMode: "numeric" })}
        {field("value", "Value of the goods (₹)", { inputMode: "decimal" })}
        {field("distance_km", "Distance (km)", { inputMode: "numeric" })}
      </div>
      <p className="text-xs text-muted-foreground">URP means a party without a GSTIN.</p>
    </FormDialog>
  );
}

function CancelEwayDialog({
  bookingId,
  onClose,
  onSaved,
}: {
  bookingId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const api = useConsoleApi();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.requestEwayBill(bookingId, "cancel", { reason }),
    onSuccess: onSaved,
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Cancel the e-way bill"
      description="Possible within 24 hours and before the trip starts. The number comes off the LR."
      submitLabel="Cancel e-way bill"
      pending={save.isPending}
      error={error}
      onSubmit={() => {
        if (reason.trim().length < 5) return setError("Give a reason for cancelling");
        setError(null);
        save.mutate();
      }}
    >
      <TextField
        id="eway-cancel-reason"
        label="Reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormDialog>
  );
}
