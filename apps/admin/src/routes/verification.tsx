import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { Kbd } from "@/components/kbd";
import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import type { DocumentStatus, DocumentType, KycDocument, ReviewDecision } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { docTypeLabel, errorMessage } from "@/directory/directory-utils";
import { Panel, TextField } from "@/directory/form-bits";
import { BankRow } from "@/directory/transporter-panels";
import { useDocumentTypes } from "@/directory/use-documents";
import { usePermission } from "@/hooks/use-permission";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { formatAgo, formatShortIST, humanize } from "@/lib/format";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";

const STATUSES: DocumentStatus[] = [
  "pending",
  "reupload_requested",
  "rejected",
  "expired",
  "approved",
];
const OWNER_PATH: Record<string, (doc: KycDocument) => string | null> = {
  shipper: (doc) => `/shippers/${doc.ownerId}`,
  transporter: (doc) => `/transporters/${doc.ownerId}`,
  truck: () => null,
  driver: () => null,
};

export function VerificationRoute() {
  return (
    <RequirePermission anyOf={["verification.view"]}>
      <VerificationDesk />
    </RequirePermission>
  );
}

/**
 * The KYC desk: documents waiting for review, soonest SLA first; the file
 * next to what was entered; a checklist per document type; approve with the
 * number and expiry, or reject / ask for a re-upload with a reason.
 * j / k move through the queue, o shows the file.
 */
function VerificationDesk() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const types = useDocumentTypes();
  const canFinance = usePermission("finance.approve");
  const [status, setStatus] = useState<DocumentStatus>("pending");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const queue = useQuery({
    queryKey: queryKeys.verificationQueue(membership.clientAccountId, status),
    queryFn: () => api.verificationQueue(membership.clientAccountId, status),
  });
  const docs = queue.data ?? [];
  const index = Math.max(
    0,
    docs.findIndex((d) => d.id === selectedId),
  );
  const selected = docs[index] ?? null;

  useHotkeys({
    j: () => {
      const next = docs[Math.min(docs.length - 1, index + 1)];
      if (next) setSelectedId(next.id);
    },
    k: () => {
      const prev = docs[Math.max(0, index - 1)];
      if (prev) setSelectedId(prev.id);
    },
  });

  return (
    <>
      <PageHeader
        title="Verification"
        description="KYC documents by review deadline. The file opens through a 10-minute link, and every open is logged."
        actions={
          <label className="flex items-center gap-1 text-sm">
            Show
            <SelectField
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as DocumentStatus);
                setSelectedId(null);
              }}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {humanize(s)}
                </option>
              ))}
            </SelectField>
          </label>
        }
      />
      <div className="grid gap-3 lg:grid-cols-[20rem_1fr]">
        <Panel title={`Queue (${docs.length})`} id="verification-queue">
          {queue.isError ? (
            <p role="alert" className="text-sm text-danger">
              {queue.error.message}
            </p>
          ) : queue.isPending ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : docs.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing here. Well done.</p>
          ) : (
            <ul className="grid max-h-[70dvh] gap-1 overflow-y-auto" aria-label="Documents">
              {docs.map((doc) => {
                const overdue =
                  doc.status === "pending" &&
                  doc.reviewDueAt !== null &&
                  new Date(doc.reviewDueAt) < new Date();
                return (
                  <li key={doc.id}>
                    <button
                      type="button"
                      aria-current={doc.id === selected?.id ? "true" : undefined}
                      onClick={() => setSelectedId(doc.id)}
                      className="w-full rounded-md px-2 py-1.5 text-left text-sm focus-ring hover:bg-surface-muted aria-[current=true]:bg-primary-soft aria-[current=true]:text-primary-soft-foreground"
                    >
                      <span className="block font-medium">
                        {docTypeLabel(types.data, doc.docType)}
                      </span>
                      <span className="block truncate text-xs">
                        {humanize(doc.ownerType)}: {doc.ownerLabel ?? "—"}
                      </span>
                      <span
                        className={`block text-xs ${overdue ? "text-danger" : "text-muted-foreground"}`}
                      >
                        {doc.status === "pending" && doc.reviewDueAt
                          ? `${overdue ? "Overdue" : "Due"} ${formatShortIST(doc.reviewDueAt)}`
                          : `Uploaded ${formatAgo(doc.createdAt)}`}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            <Kbd keys="j" /> next · <Kbd keys="k" /> previous · <Kbd keys="o" /> show file
          </p>
        </Panel>
        {selected ? (
          <ReviewPanel
            key={selected.id}
            doc={selected}
            type={types.data?.find((t) => t.key === selected.docType)}
          />
        ) : (
          <Panel title="Document" id="verification-document">
            <p className="text-sm text-muted-foreground">Pick a document from the queue.</p>
          </Panel>
        )}
      </div>
      {canFinance ? <PendingBankChanges /> : null}
    </>
  );
}

function ReviewPanel({ doc, type }: { doc: KycDocument; type: DocumentType | undefined }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canApprove = usePermission("verification.approve");
  const checklist = type?.checklist ?? [];
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [number, setNumber] = useState(doc.number ?? "");
  const [expiresOn, setExpiresOn] = useState(doc.expiresOn ?? "");
  const [error, setError] = useState<string | null>(null);
  const [reasonFor, setReasonFor] = useState<Exclude<ReviewDecision, "approved"> | null>(null);
  const reviewable = doc.status === "pending";
  const ownerPath = OWNER_PATH[doc.ownerType]?.(doc) ?? null;

  const review = useMutation({
    mutationFn: ({ decision, reason }: { decision: ReviewDecision; reason?: string }) =>
      api.reviewDocument({
        documentId: doc.id,
        decision,
        checklist: Object.fromEntries(checklist.map((item) => [item, ticked[item] === true])),
        ...(reason ? { reason } : {}),
        ...(expiresOn ? { expiresOn } : {}),
        ...(number.trim() ? { number: number.trim() } : {}),
      }),
    onSuccess: async (_data, { decision }) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.documentsAll(membership.clientAccountId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.auditAll(membership.clientAccountId) }),
      ]);
      toast({
        title:
          decision === "approved"
            ? "Document approved"
            : decision === "rejected"
              ? "Document rejected"
              : "Re-upload requested: WhatsApp message queued",
        variant: "success",
      });
    },
  });

  function approve() {
    if (checklist.some((item) => !ticked[item])) return setError("Tick every checklist item first");
    if (type?.expiryRequired && !expiresOn)
      return setError("Enter the expiry date on the document");
    setError(null);
    review.mutate({ decision: "approved" }, { onError: (e) => setError(errorMessage(e)) });
  }

  return (
    <div className="grid content-start gap-3">
      <Panel
        title={docTypeLabel(type ? [type] : undefined, doc.docType)}
        id="verification-document"
        actions={<StatusBadge status={doc.status} />}
      >
        <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted-foreground">{humanize(doc.ownerType)}</dt>
          <dd>
            {ownerPath ? (
              <Link to={ownerPath} className="text-link underline">
                {doc.ownerLabel ?? "Open record"}
              </Link>
            ) : (
              (doc.ownerLabel ?? "—")
            )}
          </dd>
          <dt className="text-muted-foreground">Number entered</dt>
          <dd className="font-mono">{doc.number ?? "—"}</dd>
          <dt className="text-muted-foreground">Uploaded</dt>
          <dd>
            {formatShortIST(doc.createdAt)} via {humanize(doc.uploadedVia)}
          </dd>
          {doc.reviewDueAt ? (
            <>
              <dt className="text-muted-foreground">Review due</dt>
              <dd>{formatShortIST(doc.reviewDueAt)}</dd>
            </>
          ) : null}
          {type ? (
            <>
              <dt className="text-muted-foreground">Rules</dt>
              <dd>
                {type.expiryRequired ? "Expiry required" : "No expiry"}
                {type.blocksDispatch ? " · blocks dispatch when missing or expired" : ""}
              </dd>
            </>
          ) : null}
        </dl>
      </Panel>

      <FileViewer doc={doc} />

      {reviewable && canApprove ? (
        <Panel title="Review" id="verification-review">
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-sm font-medium">Checklist</legend>
            {checklist.length === 0 ? (
              <p className="text-sm text-muted-foreground">No checklist for this type.</p>
            ) : (
              checklist.map((item) => (
                <label key={item} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={ticked[item] === true}
                    onChange={(e) => setTicked((t) => ({ ...t, [item]: e.target.checked }))}
                  />
                  {item}
                </label>
              ))
            )}
          </fieldset>
          <div className="sm:grid-cols-2 mt-3 grid gap-3">
            <TextField
              id="review-number"
              label="Number on the document"
              autoComplete="off"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
            <TextField
              id="review-expiry"
              type="date"
              label={type?.expiryRequired ? "Expires on (required)" : "Expires on"}
              value={expiresOn}
              onChange={(e) => setExpiresOn(e.target.value)}
            />
          </div>
          {error ? (
            <p role="alert" className="mt-2 text-sm text-danger">
              {error}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" className="min-h-8" loading={review.isPending} onClick={approve}>
              Approve
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="min-h-8"
              onClick={() => setReasonFor("reupload_requested")}
            >
              Request re-upload
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="min-h-8"
              onClick={() => setReasonFor("rejected")}
            >
              Reject
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            You can&apos;t approve a document you uploaded yourself. A re-upload request queues a
            WhatsApp message in the owner&apos;s language.
          </p>
          <ReasonDialog
            open={reasonFor !== null}
            onOpenChange={(open) => {
              if (!open) setReasonFor(null);
            }}
            title={reasonFor === "rejected" ? "Reject document" : "Request re-upload"}
            description="The reason is stored in the audit log and shown to the team."
            confirmLabel={reasonFor === "rejected" ? "Reject" : "Request re-upload"}
            suggestions={[
              "Photo blurred or cut off",
              "Document expired",
              "Name does not match",
              "Wrong document uploaded",
            ]}
            onConfirm={async (reason) => {
              if (reasonFor) await review.mutateAsync({ decision: reasonFor, reason });
            }}
          />
        </Panel>
      ) : null}
    </div>
  );
}

/** Shows the file inline (image with zoom and rotate, or PDF) once asked: each open is audited. */
function FileViewer({ doc }: { doc: KycDocument }) {
  const api = useConsoleApi();
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  const load = useMutation({
    mutationFn: async () => {
      const { url, mimeType } = await api.openDocument(doc.id);
      // Fetched as a blob so the page never frames the storage domain.
      const response = await fetch(url);
      if (!response.ok) throw new Error("The file could not be downloaded");
      const blob = await response.blob();
      return { href: URL.createObjectURL(blob), mimeType: mimeType ?? blob.type };
    },
    onSuccess: ({ href }) => setObjectUrl(href),
  });

  useEffect(
    () => () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    },
    [objectUrl],
  );

  useHotkeys({
    o: () => {
      if (!objectUrl && !load.isPending && doc.fileName) load.mutate();
    },
    "+": () => setZoom((z) => Math.min(4, z + 0.25)),
    "-": () => setZoom((z) => Math.max(0.5, z - 0.25)),
    r: () => setRotation((r) => (r + 90) % 360),
  });

  const isImage = (load.data?.mimeType ?? doc.mimeType ?? "").startsWith("image/");

  return (
    <Panel
      title="File"
      id="verification-file"
      actions={
        objectUrl && isImage ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="min-h-7"
              onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
            >
              Zoom out
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="min-h-7"
              onClick={() => setZoom((z) => Math.min(4, z + 0.25))}
            >
              Zoom in
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="min-h-7"
              onClick={() => setRotation((r) => (r + 90) % 360)}
            >
              Rotate
            </Button>
          </>
        ) : null
      }
    >
      {!doc.fileName ? (
        <p className="text-sm text-muted-foreground">No file was uploaded with this document.</p>
      ) : objectUrl ? (
        isImage ? (
          <div className="max-h-[60dvh] overflow-auto rounded-md border bg-surface-muted">
            <img
              src={objectUrl}
              alt={`${doc.docType} for ${doc.ownerLabel ?? doc.ownerType}`}
              style={{
                transform: `scale(${zoom}) rotate(${rotation}deg)`,
                transformOrigin: "top left",
              }}
              className="max-w-full"
            />
          </div>
        ) : (
          <iframe
            src={objectUrl}
            title={`${doc.docType} file`}
            className="h-[60dvh] w-full rounded-md border"
          />
        )
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            className="min-h-8"
            loading={load.isPending}
            onClick={() => load.mutate()}
          >
            Show file <Kbd keys="o" className="ml-1" />
          </Button>
          <span className="text-xs text-muted-foreground">{doc.fileName}</span>
          {load.isError ? (
            <p role="alert" className="w-full text-sm text-danger">
              {errorMessage(load.error)}
            </p>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

function PendingBankChanges() {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const pending = useQuery({
    queryKey: queryKeys.pendingBank(clientAccountId),
    queryFn: () => api.pendingBankChanges(clientAccountId),
  });
  const rows = pending.data ?? [];
  return (
    <div className="mt-3">
      <Panel title={`Bank changes waiting for approval (${rows.length})`} id="pending-bank">
        {pending.isError ? (
          <p role="alert" className="text-sm text-danger">
            {pending.error.message}
          </p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : (
          <ul className="grid gap-2">
            {rows.map((row) => (
              <BankRow
                key={row.id}
                account={row}
                transporterId={row.transporterId}
                transporterName={row.transporterName}
              />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
