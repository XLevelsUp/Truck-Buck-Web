import { toOpsError, unwrap, unwrapRequired, unwrapRows } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";

import type {
  BankAccount,
  DirectoryApi,
  DocumentOwnerType,
  DocumentType,
  KycCheck,
  KycDocument,
  OwnerAccess,
  RelatedQuery,
} from "./directory-api";

interface OwnerAccessRow {
  id: string;
  phone_masked: string | null;
  contact: string | null;
  joined: boolean;
  claimed_at: string | null;
  created_at: string;
}

const ownerAccessRows = (data: unknown): OwnerAccess[] =>
  ((data ?? []) as OwnerAccessRow[]).map((r) => ({
    id: r.id,
    phoneMasked: r.phone_masked,
    contact: r.contact,
    joined: r.joined,
    claimedAt: r.claimed_at,
    createdAt: r.created_at,
  }));

const BUCKET = "kyc-documents";

/** Columns shown in related tabs, per allow-listed table. */
const RELATED: Record<RelatedQuery["table"], { select: string; order: string }> = {
  bookings: {
    select: "id, ref, status, pickup_window_start, truck_type_slug, shipper_fare_paise",
    order: "pickup_window_start",
  },
  invoices: {
    select: "id, ref, invoice_number, invoice_date, total_paise, status",
    order: "invoice_date",
  },
  receivables: {
    select: "id, amount_paise, received_paise, due_on, status",
    order: "due_on",
  },
  tickets: { select: "id, ref, subject, priority, status, due_at", order: "created_at" },
  interactions: {
    select: "id, channel, direction, summary, disposition, delivery_status, occurred_at",
    order: "occurred_at",
  },
  kyc_checks: { select: "id, kind, provider, status, summary, created_at", order: "created_at" },
};

interface RelatedBuilder extends PromiseLike<{ data: unknown; error: unknown }> {
  select: (columns: string) => RelatedBuilder;
  eq: (column: string, value: string) => RelatedBuilder;
  order: (column: string, options: { ascending: boolean }) => RelatedBuilder;
  limit: (count: number) => RelatedBuilder;
}

interface DocumentRow {
  id: string;
  owner_type: string;
  owner_id: string;
  doc_type: string;
  number: string | null;
  expires_on: string | null;
  status: string;
  file_name: string | null;
  mime_type: string | null;
  uploaded_via: string;
  review_due_at: string | null;
  reviewed_at: string | null;
  created_at: string;
}

const DOCUMENT_COLUMNS =
  "id, owner_type, owner_id, doc_type, number, expires_on, status, file_name, mime_type, uploaded_via, review_due_at, reviewed_at, created_at";

function toDocument(row: DocumentRow, labels: Map<string, string>): KycDocument {
  return {
    id: row.id,
    ownerType: row.owner_type as DocumentOwnerType,
    ownerId: row.owner_id,
    ownerLabel: labels.get(row.owner_id) ?? null,
    docType: row.doc_type,
    number: row.number,
    expiresOn: row.expires_on,
    status: row.status as KycDocument["status"],
    fileName: row.file_name,
    mimeType: row.mime_type,
    uploadedVia: row.uploaded_via,
    reviewDueAt: row.review_due_at,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
  };
}

const BANK_COLUMNS =
  "id, transporter_id, holder_name, account_masked, ifsc, bank_name, status, verification, verified_name, request_reason, decision_reason, requested_by, created_at";

interface BankRow {
  id: string;
  transporter_id: string;
  holder_name: string;
  account_masked: string | null;
  ifsc: string;
  bank_name: string | null;
  status: string;
  verification: string;
  verified_name: string | null;
  request_reason: string | null;
  decision_reason: string | null;
  requested_by: string | null;
  created_at: string;
}

function toBank(row: BankRow): BankAccount {
  return {
    id: row.id,
    holderName: row.holder_name,
    accountMasked: row.account_masked ?? "",
    ifsc: row.ifsc,
    bankName: row.bank_name,
    status: row.status as BankAccount["status"],
    verification: row.verification as BankAccount["verification"],
    verifiedName: row.verified_name,
    requestReason: row.request_reason,
    decisionReason: row.decision_reason,
    requestedBy: row.requested_by,
    createdAt: row.created_at,
  };
}

function toKycCheck(row: {
  id: string;
  kind: string;
  provider: string;
  status: string;
  summary: unknown;
  created_at: string;
}): KycCheck {
  return {
    id: row.id,
    kind: row.kind as KycCheck["kind"],
    provider: row.provider,
    status: row.status as KycCheck["status"],
    summary: (row.summary ?? {}) as Record<string, unknown>,
    createdAt: row.created_at,
  };
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

export function createSupabaseDirectoryApi(supabase: OpsSupabase): DirectoryApi {
  /** Names for document owners, for the verification queue. */
  async function ownerLabels(rows: DocumentRow[]): Promise<Map<string, string>> {
    const labels = new Map<string, string>();
    const ids = (type: string) => [
      ...new Set(rows.filter((r) => r.owner_type === type).map((r) => r.owner_id)),
    ];
    const [trucks, drivers, transporters, shippers] = await Promise.all([
      ids("truck").length
        ? supabase.from("trucks").select("id, vehicle_number").in("id", ids("truck"))
        : null,
      ids("driver").length
        ? supabase.from("drivers").select("id, name").in("id", ids("driver"))
        : null,
      ids("transporter").length
        ? supabase.from("transporters").select("id, name").in("id", ids("transporter"))
        : null,
      ids("shipper").length
        ? supabase.from("shippers").select("id, name").in("id", ids("shipper"))
        : null,
    ]);
    for (const t of trucks?.data ?? []) labels.set(t.id, t.vehicle_number);
    for (const d of drivers?.data ?? []) labels.set(d.id, d.name);
    for (const t of transporters?.data ?? []) labels.set(t.id, t.name);
    for (const s of shippers?.data ?? []) labels.set(s.id, s.name);
    return labels;
  }

  return {
    async quickCreateShipper(accountId, { name, phone, city }) {
      const rows = unwrapRows(
        await supabase.rpc("ops_quick_create_shipper", {
          p_account: accountId,
          p_name: name,
          p_phone: phone,
          p_city: city,
        }),
      );
      const row = rows[0];
      if (!row) throw toOpsError({ message: "Shipper not created" });
      return { shipperId: row.shipper_id, existing: row.existing };
    },

    async listDocumentTypes() {
      const rows = unwrapRows(
        await supabase
          .from("document_types")
          .select("key, label, owner_types, expiry_required, blocks_dispatch, checklist")
          .order("sort"),
      );
      return rows.map((r): DocumentType => ({
        key: r.key,
        label: r.label,
        ownerTypes: r.owner_types as DocumentOwnerType[],
        expiryRequired: r.expiry_required,
        blocksDispatch: r.blocks_dispatch,
        checklist: r.checklist,
      }));
    },

    async listDocuments(accountId, { ownerType, ownerId }) {
      const rows = unwrapRows(
        await supabase
          .from("documents")
          .select(DOCUMENT_COLUMNS)
          .eq("client_account_id", accountId)
          .eq("owner_type", ownerType)
          .eq("owner_id", ownerId)
          .order("created_at", { ascending: false }),
      ) as DocumentRow[];
      return rows.map((r) => toDocument(r, new Map()));
    },

    async verificationQueue(accountId, status) {
      const rows = unwrapRows(
        await supabase
          .from("documents")
          .select(DOCUMENT_COLUMNS)
          .eq("client_account_id", accountId)
          .eq("status", status)
          .order(status === "pending" ? "review_due_at" : "updated_at", {
            ascending: status === "pending",
          })
          .limit(200),
      ) as DocumentRow[];
      const labels = await ownerLabels(rows);
      return rows.map((r) => toDocument(r, labels));
    },

    async uploadDocument({ accountId, ownerType, ownerId, docType, file, number }) {
      const extension = EXTENSIONS[file.type];
      if (!extension) throw toOpsError({ message: "Upload a JPG, PNG, WebP or PDF file." });
      if (file.size > 10 * 1024 * 1024) throw toOpsError({ message: "Files must be under 10 MB." });
      const path = `${accountId}/${ownerType}/${ownerId}/${crypto.randomUUID()}.${extension}`;
      const upload = await supabase.storage
        .from(BUCKET)
        .upload(path, file, { contentType: file.type, upsert: false });
      if (upload.error) throw toOpsError({ message: upload.error.message });
      const row = unwrapRequired<{ id: string }>(
        await supabase
          .from("documents")
          .insert({
            client_account_id: accountId,
            owner_type: ownerType,
            owner_id: ownerId,
            doc_type: docType,
            number: number?.trim() || null,
            storage_path: path,
            file_name: file.name.slice(0, 200),
            mime_type: file.type,
            size_bytes: file.size,
          })
          .select("id")
          .single(),
      );
      return row.id;
    },

    async openDocument(documentId) {
      const result = await supabase.functions.invoke<{
        url?: string;
        mime_type?: string | null;
        error?: string;
      }>("document-url", { body: { document_id: documentId } });
      const data = result.data;
      if (result.error || !data?.url) {
        throw toOpsError({ message: data?.error ?? "Could not open the file." });
      }
      return { url: data.url, mimeType: data.mime_type ?? null };
    },

    async reviewDocument({ documentId, decision, reason, checklist, expiresOn, number }) {
      unwrap(
        await supabase.rpc("ops_review_document", {
          p_document_id: documentId,
          p_decision: decision,
          ...(reason ? { p_reason: reason } : {}),
          p_checklist: checklist,
          ...(expiresOn ? { p_expires_on: expiresOn } : {}),
          ...(number ? { p_number: number } : {}),
        }),
      );
    },

    async setTransporterStatus(id, status, reason) {
      unwrap(
        await supabase.rpc("ops_set_transporter_status", {
          p_id: id,
          p_status: status,
          ...(reason ? { p_reason: reason } : {}),
        }),
      );
    },

    async transporterStats(id) {
      const row = unwrapRows(await supabase.rpc("ops_transporter_stats", { p_id: id }))[0];
      return {
        offers: row?.offers ?? 0,
        accepted: row?.accepted ?? 0,
        acceptancePct: row?.acceptance_pct ?? null,
        trips: row?.trips ?? 0,
        onTimePct: row?.on_time_pct ?? null,
        trucks: row?.trucks ?? 0,
        dispatchableTrucks: row?.dispatchable_trucks ?? 0,
      };
    },

    async addTruck(input) {
      const row = unwrapRequired<{ id: string }>(
        await supabase
          .from("trucks")
          .insert({
            client_account_id: input.accountId,
            transporter_id: input.transporterId,
            vehicle_number: input.vehicleNumber,
            truck_type_slug: input.truckTypeSlug,
            capacity_tonnes: input.capacityTonnes,
            body_type: input.bodyType,
            permit_type: input.permitType,
            has_gps: input.hasGps,
            last_known_city: input.lastKnownCity,
          })
          .select("id")
          .single(),
      );
      return row.id;
    },

    async addDriver(input) {
      const row = unwrapRequired<{ id: string }>(
        await supabase
          .from("drivers")
          .insert({
            client_account_id: input.accountId,
            transporter_id: input.transporterId,
            name: input.name,
            phone_e164: input.phone,
            licence_number: input.licenceNumber,
            languages: input.languages,
            has_smartphone: input.hasSmartphone,
            app_installed: input.appInstalled,
          })
          .select("id")
          .single(),
      );
      return row.id;
    },

    async listBankAccounts(transporterId) {
      const rows = unwrapRows(
        await supabase
          .from("transporter_bank_accounts")
          .select(BANK_COLUMNS)
          .eq("transporter_id", transporterId)
          .order("created_at", { ascending: false }),
      ) as BankRow[];
      return rows.map(toBank);
    },

    async pendingBankChanges(accountId) {
      const rows = unwrapRows(
        await supabase
          .from("transporter_bank_accounts")
          .select(`${BANK_COLUMNS}, transporter:transporters(name)`)
          .eq("client_account_id", accountId)
          .eq("status", "pending_approval")
          .order("created_at"),
      ) as (BankRow & { transporter: { name: string } | null })[];
      return rows.map((r) => ({
        ...toBank(r),
        transporterId: r.transporter_id,
        transporterName: r.transporter?.name ?? "",
      }));
    },

    async requestBankChange({ transporterId, holderName, accountNumber, ifsc, bankName, reason }) {
      return unwrapRequired(
        await supabase.rpc("ops_request_bank_change", {
          p_transporter_id: transporterId,
          p_holder_name: holderName,
          p_account_number: accountNumber,
          p_ifsc: ifsc,
          p_bank_name: bankName ?? "",
          p_reason: reason,
        }),
      );
    },

    async decideBankChange(id, approve, reason) {
      unwrap(
        await supabase.rpc("ops_decide_bank_change", {
          p_id: id,
          p_approve: approve,
          p_reason: reason,
        }),
      );
    },

    async runKycCheck({ accountId, kind, subjectType, subjectId }) {
      const result = await supabase.functions.invoke<{
        id?: string;
        provider?: string;
        status?: KycCheck["status"];
        summary?: Record<string, unknown>;
        error?: string;
      }>("kyc-check", {
        body: { account_id: accountId, kind, subject_type: subjectType, subject_id: subjectId },
      });
      const data = result.data;
      if (result.error || !data?.id || !data.status) {
        throw toOpsError({ message: data?.error ?? "The check could not run. Try again." });
      }
      return {
        id: data.id,
        kind,
        provider: data.provider ?? "",
        status: data.status,
        summary: data.summary ?? {},
        createdAt: new Date().toISOString(),
      };
    },

    async listKycChecks(subjectId) {
      const rows = unwrapRows(
        await supabase
          .from("kyc_checks")
          .select("id, kind, provider, status, summary, created_at")
          .eq("subject_id", subjectId)
          .order("created_at", { ascending: false })
          .limit(20),
      );
      return rows.map(toKycCheck);
    },

    async findDuplicates(accountId, kind) {
      const rows = unwrapRows(
        await supabase.rpc("ops_find_duplicates", { p_account: accountId, p_kind: kind }),
      );
      return rows.map((r) => ({
        keepId: r.keep_id,
        keepRef: r.keep_ref,
        keepName: r.keep_name,
        otherId: r.other_id,
        otherRef: r.other_ref,
        otherName: r.other_name,
        reason: r.reason,
        score: Number(r.score),
      }));
    },

    async mergeRecords(kind, keepId, mergeId, reason) {
      const moved = unwrapRequired(
        await supabase.rpc("ops_merge_records", {
          p_kind: kind,
          p_keep_id: keepId,
          p_merge_id: mergeId,
          p_reason: reason,
        }),
      );
      return (moved ?? {}) as Record<string, number>;
    },

    async relatedRows({ accountId, table, column, value, limit = 25 }) {
      const config = RELATED[table];
      const query = (supabase.from(table as "bookings") as unknown as RelatedBuilder)
        .select(config.select)
        .eq("client_account_id", accountId)
        .eq(column, value)
        .order(config.order, { ascending: false })
        .limit(limit);
      return unwrapRows(
        (await query) as { data: Record<string, unknown>[] | null; error: unknown },
      );
    },

    async ownerAccess(transporterId) {
      return ownerAccessRows(
        unwrapRequired(await supabase.rpc("ops_owner_access", { p_transporter: transporterId })),
      );
    },

    async grantOwnerAccess(transporterId, contactId) {
      return ownerAccessRows(
        unwrapRequired(
          await supabase.rpc("ops_grant_owner_access", {
            p_transporter: transporterId,
            p_contact: contactId,
          }),
        ),
      );
    },

    async revokeOwnerAccess(id, reason) {
      return ownerAccessRows(
        unwrapRequired(
          await supabase.rpc("ops_revoke_owner_access", { p_id: id, p_reason: reason }),
        ),
      );
    },
  };
}
