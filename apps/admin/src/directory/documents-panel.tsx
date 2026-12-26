import { type FormEvent, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import type { DocumentOwnerType, DocumentType, KycDocument } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { docTypeLabel, errorMessage } from "@/directory/directory-utils";
import { INPUT_CLASS } from "@/directory/form-bits";
import { useDocumentTypes, useOpenDocument } from "@/directory/use-documents";
import { usePermission } from "@/hooks/use-permission";
import { formatShortIST } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";
const OWNER_MODULE: Record<DocumentOwnerType, string> = {
  shipper: "shippers",
  transporter: "transporters",
  truck: "transporters",
  driver: "transporters",
};

/**
 * Documents of one shipper, transporter, truck or driver: what is on file,
 * its review state and expiry, and an upload form. Files go to the private
 * bucket; opening one writes to the audit log.
 */
export function DocumentsPanel({
  ownerType,
  ownerId,
  label,
}: {
  ownerType: DocumentOwnerType;
  ownerId: string;
  /** For screen readers when several panels share a page (truck numbers). */
  label?: string;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const types = useDocumentTypes();
  const open = useOpenDocument();
  const canUpload = usePermission(["verification.create", `${OWNER_MODULE[ownerType]}.edit`]);

  const documents = useQuery({
    queryKey: queryKeys.documents(membership.clientAccountId, ownerType, ownerId),
    queryFn: () => api.listDocuments(membership.clientAccountId, { ownerType, ownerId }),
  });

  return (
    <div className="grid gap-2" aria-label={label}>
      {documents.isError ? (
        <p role="alert" className="text-sm text-danger">
          {documents.error.message}
        </p>
      ) : documents.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : documents.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No documents yet.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th scope="col" className="py-1 pr-2 font-semibold">
                Document
              </th>
              <th scope="col" className="py-1 pr-2 font-semibold">
                Number
              </th>
              <th scope="col" className="py-1 pr-2 font-semibold">
                Expires
              </th>
              <th scope="col" className="py-1 pr-2 font-semibold">
                Status
              </th>
              <th scope="col" className="py-1 font-semibold">
                <span className="sr-only">File</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {documents.data.map((doc) => (
              <DocumentRow
                key={doc.id}
                doc={doc}
                typeLabel={docTypeLabel(types.data, doc.docType)}
                opening={open.isPending && open.variables === doc.id}
                onOpen={() => open.mutate(doc.id)}
              />
            ))}
          </tbody>
        </table>
      )}
      {canUpload ? (
        <UploadForm
          ownerType={ownerType}
          ownerId={ownerId}
          types={(types.data ?? []).filter((t) => t.ownerTypes.includes(ownerType))}
        />
      ) : null}
    </div>
  );
}

function DocumentRow({
  doc,
  typeLabel,
  opening,
  onOpen,
}: {
  doc: KycDocument;
  typeLabel: string;
  opening: boolean;
  onOpen: () => void;
}) {
  return (
    <tr className="border-b last:border-0">
      <td className="py-1 pr-2">{typeLabel}</td>
      <td className="py-1 pr-2 font-mono text-xs">{doc.number ?? "—"}</td>
      <td className="py-1 pr-2">{doc.expiresOn ?? "—"}</td>
      <td className="py-1 pr-2">
        <StatusBadge status={doc.status} />
        {doc.status === "pending" && doc.reviewDueAt ? (
          <span className="ml-1 text-xs text-muted-foreground">
            due {formatShortIST(doc.reviewDueAt)}
          </span>
        ) : null}
      </td>
      <td className="py-1 text-right">
        {doc.fileName ? (
          <Button size="sm" variant="ghost" className="min-h-7" loading={opening} onClick={onOpen}>
            Open<span className="sr-only"> {typeLabel}</span>
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">No file</span>
        )}
      </td>
    </tr>
  );
}

function UploadForm({
  ownerType,
  ownerId,
  types,
}: {
  ownerType: DocumentOwnerType;
  ownerId: string;
  types: DocumentType[];
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [docType, setDocType] = useState("");
  const [number, setNumber] = useState("");
  const [error, setError] = useState<string | null>(null);
  const idBase = `upload-${ownerType}-${ownerId}`;

  const upload = useMutation({
    mutationFn: (file: File) =>
      api.uploadDocument({
        accountId: membership.clientAccountId,
        ownerType,
        ownerId,
        docType,
        file,
        ...(number.trim() ? { number: number.trim() } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.documentsAll(membership.clientAccountId),
      });
      setDocType("");
      setNumber("");
      if (fileRef.current) fileRef.current.value = "";
      toast({ title: "Uploaded: waiting for verification", variant: "success" });
    },
    onError: (e) => setError(errorMessage(e)),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!docType) return setError("Pick the document type");
    if (!file) return setError("Choose a file");
    if (file.size > MAX_BYTES) return setError("Files must be 10 MB or smaller");
    if (!ACCEPT.split(",").includes(file.type)) return setError("Use a JPG, PNG, WebP or PDF");
    setError(null);
    upload.mutate(file);
  }

  return (
    <form
      className="flex flex-wrap items-end gap-2 border-t pt-2"
      noValidate
      onSubmit={submit}
      aria-label={`Upload a ${ownerType} document`}
    >
      <label className="grid gap-1 text-xs font-medium">
        Type
        <SelectField value={docType} onChange={(e) => setDocType(e.target.value)}>
          <option value="">Choose…</option>
          {types.map((t) => (
            <option key={t.key} value={t.key}>
              {t.label}
            </option>
          ))}
        </SelectField>
      </label>
      <label className="grid gap-1 text-xs font-medium" htmlFor={`${idBase}-number`}>
        Number (optional)
        <input
          id={`${idBase}-number`}
          className={`${INPUT_CLASS} w-40`}
          value={number}
          autoComplete="off"
          onChange={(e) => setNumber(e.target.value)}
        />
      </label>
      <label className="grid gap-1 text-xs font-medium" htmlFor={`${idBase}-file`}>
        File (JPG, PNG, PDF; 10 MB)
        <input
          id={`${idBase}-file`}
          ref={fileRef}
          type="file"
          accept={ACCEPT}
          className="text-sm file:mr-2 file:rounded-md file:border file:border-border-strong file:bg-surface file:px-2 file:py-1 file:text-sm"
        />
      </label>
      <Button
        type="submit"
        size="sm"
        variant="secondary"
        className="min-h-8"
        loading={upload.isPending}
      >
        Upload
      </Button>
      {error ? (
        <p role="alert" className="w-full text-sm text-danger">
          {error}
        </p>
      ) : null}
    </form>
  );
}
