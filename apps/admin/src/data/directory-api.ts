/**
 * Phase 3 (directory and KYC) data access: quick create, documents and the
 * verification desk, transporter status, trucks and drivers, bank details,
 * KYC checks, duplicates. Part of ConsoleApi.
 */

export type DocumentOwnerType = "shipper" | "transporter" | "truck" | "driver";
export type DocumentStatus = "pending" | "approved" | "rejected" | "reupload_requested" | "expired";
export type ReviewDecision = "approved" | "rejected" | "reupload_requested";
export type TransporterStatus =
  "lead" | "documents_pending" | "under_review" | "active" | "suspended" | "blacklisted";
export type KycKind = "gstin" | "pan" | "vehicle_rc" | "driving_licence" | "bank_account";

export interface DocumentType {
  key: string;
  label: string;
  ownerTypes: DocumentOwnerType[];
  expiryRequired: boolean;
  blocksDispatch: boolean;
  checklist: string[];
}

export interface KycDocument {
  id: string;
  ownerType: DocumentOwnerType;
  ownerId: string;
  /** Vehicle number, driver or company name, for the queue. */
  ownerLabel: string | null;
  docType: string;
  number: string | null;
  expiresOn: string | null;
  status: DocumentStatus;
  fileName: string | null;
  mimeType: string | null;
  uploadedVia: string;
  reviewDueAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface UploadDocumentInput {
  accountId: string;
  ownerType: DocumentOwnerType;
  ownerId: string;
  docType: string;
  file: File;
  number?: string;
}

export interface ReviewInput {
  documentId: string;
  decision: ReviewDecision;
  reason?: string;
  checklist: Record<string, boolean>;
  expiresOn?: string;
  number?: string;
}

export interface TransporterStats {
  offers: number;
  accepted: number;
  acceptancePct: number | null;
  trips: number;
  onTimePct: number | null;
  trucks: number;
  dispatchableTrucks: number;
}

export interface TruckInput {
  accountId: string;
  transporterId: string;
  vehicleNumber: string;
  truckTypeSlug: string;
  capacityTonnes: number | null;
  bodyType: string | null;
  permitType: string | null;
  hasGps: boolean;
  lastKnownCity: string | null;
}

export interface DriverInput {
  accountId: string;
  transporterId: string;
  name: string;
  phone: string;
  licenceNumber: string | null;
  languages: string[];
  hasSmartphone: boolean;
  appInstalled: boolean;
}

export interface BankAccount {
  id: string;
  holderName: string;
  accountMasked: string;
  ifsc: string;
  bankName: string | null;
  status: "pending_approval" | "active" | "rejected" | "replaced";
  verification: "not_checked" | "verified" | "name_mismatch" | "failed";
  verifiedName: string | null;
  requestReason: string | null;
  decisionReason: string | null;
  requestedBy: string | null;
  createdAt: string;
}

export interface BankChangeInput {
  transporterId: string;
  holderName: string;
  accountNumber: string;
  ifsc: string;
  bankName: string | null;
  reason: string;
}

export interface PendingBankChange extends BankAccount {
  transporterId: string;
  transporterName: string;
}

export interface KycCheck {
  id: string;
  kind: KycKind;
  provider: string;
  status: "verified" | "mismatch" | "not_found" | "failed";
  summary: Record<string, unknown>;
  createdAt: string;
}

export interface DuplicatePair {
  keepId: string;
  keepRef: string;
  keepName: string;
  otherId: string;
  otherRef: string;
  otherName: string;
  reason: string;
  score: number;
}

export interface RelatedQuery {
  accountId: string;
  /** Allow-listed in the implementation. */
  table: "bookings" | "invoices" | "receivables" | "tickets" | "interactions" | "kyc_checks";
  column: string;
  value: string;
  limit?: number;
}

/** A number that can sign in to the truck owner portal for a transporter (Phase 6). */
export interface OwnerAccess {
  id: string;
  phoneMasked: string | null;
  contact: string | null;
  /** They have signed in and claimed it. */
  joined: boolean;
  claimedAt: string | null;
  createdAt: string;
}

export interface DirectoryApi {
  quickCreateShipper: (
    accountId: string,
    input: { name: string; phone: string; city: string },
  ) => Promise<{ shipperId: string; existing: boolean }>;

  listDocumentTypes: () => Promise<DocumentType[]>;
  listDocuments: (
    accountId: string,
    owner: { ownerType: DocumentOwnerType; ownerId: string },
  ) => Promise<KycDocument[]>;
  /** Verification desk: pending documents, soonest review due first. */
  verificationQueue: (accountId: string, status: DocumentStatus) => Promise<KycDocument[]>;
  uploadDocument: (input: UploadDocumentInput) => Promise<string>;
  /** A 10-minute signed URL; the open is written to the audit log. */
  openDocument: (documentId: string) => Promise<{ url: string; mimeType: string | null }>;
  reviewDocument: (input: ReviewInput) => Promise<void>;

  setTransporterStatus: (id: string, status: TransporterStatus, reason?: string) => Promise<void>;
  transporterStats: (id: string) => Promise<TransporterStats>;
  addTruck: (input: TruckInput) => Promise<string>;
  addDriver: (input: DriverInput) => Promise<string>;

  listBankAccounts: (transporterId: string) => Promise<BankAccount[]>;
  pendingBankChanges: (accountId: string) => Promise<PendingBankChange[]>;
  requestBankChange: (input: BankChangeInput) => Promise<string>;
  decideBankChange: (id: string, approve: boolean, reason: string) => Promise<void>;
  runKycCheck: (input: {
    accountId: string;
    kind: KycKind;
    subjectType: "shipper" | "transporter" | "truck" | "driver" | "bank_account";
    subjectId: string;
  }) => Promise<KycCheck>;
  listKycChecks: (subjectId: string) => Promise<KycCheck[]>;

  findDuplicates: (accountId: string, kind: "shipper" | "transporter") => Promise<DuplicatePair[]>;
  mergeRecords: (
    kind: "shipper" | "transporter",
    keepId: string,
    mergeId: string,
    reason: string,
  ) => Promise<Record<string, number>>;

  /** Small related lists for record tabs (bookings of a shipper, its tickets, ...). */
  relatedRows: (query: RelatedQuery) => Promise<Record<string, unknown>[]>;

  ownerAccess: (transporterId: string) => Promise<OwnerAccess[]>;
  grantOwnerAccess: (transporterId: string, contactId: string) => Promise<OwnerAccess[]>;
  revokeOwnerAccess: (id: string, reason: string) => Promise<OwnerAccess[]>;
}
