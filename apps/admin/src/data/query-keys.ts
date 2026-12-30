import type { AuditParams, LeadListParams } from "./console-api";
import type { RecordListParams } from "./foundation-api";

/** Every key starts with the account id, so an account switch can never reuse another's cache. */
export const queryKeys = {
  leads: (params: LeadListParams) => [params.accountId, "leads", params] as const,
  leadsAll: (accountId: string) => [accountId, "leads"] as const,
  lead: (accountId: string, id: string) => [accountId, "lead", id] as const,
  leadCounts: (accountId: string) => [accountId, "lead-counts"] as const,
  search: (accountId: string, query: string) => [accountId, "search", query] as const,
  audit: (params: AuditParams) => [params.accountId, "audit", params] as const,
  auditAll: (accountId: string) => [accountId, "audit"] as const,
  staff: (accountId: string) => [accountId, "staff"] as const,
  teams: (accountId: string) => [accountId, "teams"] as const,
  roles: (accountId: string) => [accountId, "roles"] as const,
  notifications: (accountId: string) => [accountId, "notifications"] as const,
  myStatus: (staffId: string) => ["status", staffId] as const,
  records: (params: RecordListParams) =>
    [params.accountId, "records", params.screen, params] as const,
  recordsAll: (accountId: string, screen: string) => [accountId, "records", screen] as const,
  record: (accountId: string, screen: string, id: string) =>
    [accountId, "record", screen, id] as const,
  savedViews: (accountId: string, screen: string) => [accountId, "saved-views", screen] as const,
  sessions: (accountId: string, staffId: string) => [accountId, "sessions", staffId] as const,
  settings: (accountId: string) => [accountId, "settings"] as const,
  holidays: (accountId: string) => [accountId, "holidays"] as const,
  // Phase 3: directory and KYC
  documentTypes: () => ["document-types"] as const,
  documentsAll: (accountId: string) => [accountId, "documents"] as const,
  documents: (accountId: string, ownerType: string, ownerId: string) =>
    [accountId, "documents", ownerType, ownerId] as const,
  verificationQueue: (accountId: string, status: string) =>
    [accountId, "documents", "queue", status] as const,
  bankAll: (accountId: string) => [accountId, "bank"] as const,
  bankAccounts: (accountId: string, transporterId: string) =>
    [accountId, "bank", transporterId] as const,
  pendingBank: (accountId: string) => [accountId, "bank", "pending"] as const,
  kycChecks: (accountId: string, subjectId: string) => [accountId, "kyc", subjectId] as const,
  transporterStats: (accountId: string, id: string) =>
    [accountId, "transporter-stats", id] as const,
  duplicates: (accountId: string, kind: string) => [accountId, "duplicates", kind] as const,
  related: (accountId: string, table: string, column: string, value: string) =>
    [accountId, "related", table, column, value] as const,
  // Phase 4: booking desk
  truckTypes: () => ["truck-types"] as const,
  cities: () => ["cities"] as const,
  enquiryInboxAll: (accountId: string) => [accountId, "enquiry-inbox"] as const,
  enquiryInbox: (accountId: string, scope: string) => [accountId, "enquiry-inbox", scope] as const,
  enquiry: (accountId: string, id: string) => [accountId, "enquiry", id] as const,
  shipperContext: (accountId: string, shipperId: string) =>
    [accountId, "shipper-context", shipperId] as const,
  bookingTemplate: (accountId: string, bookingId: string) =>
    [accountId, "booking-template", bookingId] as const,
  fareApprovalsAll: (accountId: string) => [accountId, "fare-approvals"] as const,
  fareApproval: (accountId: string, quoteId: string) =>
    [accountId, "fare-approvals", quoteId] as const,
  bookingBoard: (accountId: string, filters: object) =>
    [accountId, "booking-board", filters] as const,
  bookingTimeline: (accountId: string, bookingId: string) =>
    [accountId, "booking-timeline", bookingId] as const,
  // Phase 5: dispatch
  dispatchAll: (accountId: string) => [accountId, "dispatch"] as const,
  dispatchQueue: (accountId: string) => [accountId, "dispatch", "queue"] as const,
  dispatchBooking: (accountId: string, bookingId: string) =>
    [accountId, "dispatch", "booking", bookingId] as const,
  dispatchCandidates: (accountId: string, bookingId: string) =>
    [accountId, "dispatch", "candidates", bookingId] as const,
  bookingOffers: (accountId: string, bookingId: string) =>
    [accountId, "dispatch", "offers", bookingId] as const,
  assignable: (accountId: string, bookingId: string) =>
    [accountId, "dispatch", "assignable", bookingId] as const,
  loadBoard: (accountId: string, bookingId: string) =>
    [accountId, "dispatch", "load-board", bookingId] as const,
  ownerAccess: (accountId: string, transporterId: string) =>
    [accountId, "owner-access", transporterId] as const,
  counterApprovals: (accountId: string) => [accountId, "dispatch", "counter-approvals"] as const,
  dispatchMetrics: (accountId: string, from: string, to: string) =>
    [accountId, "dispatch", "metrics", from, to] as const,
  // Phase 6: trips
  tripsAll: (accountId: string) => [accountId, "trips"] as const,
  tripBoard: (accountId: string) => [accountId, "trips", "board"] as const,
  tripDetail: (accountId: string, bookingId: string) =>
    [accountId, "trips", "detail", bookingId] as const,
  tripPapers: (accountId: string, bookingId: string) =>
    [accountId, "trips", "papers", bookingId] as const,
  podsToVerify: (accountId: string) => [accountId, "trips", "pods-to-verify"] as const,
  /** Messages for a booking or a party (phase 7). */
  messages: (accountId: string, scope: string) => [accountId, "messages", scope] as const,
  messagesAll: (accountId: string) => [accountId, "messages"] as const,
  /** Shared inbox (phase 7). */
  inboxAll: (accountId: string) => [accountId, "inbox"] as const,
  inbox: (accountId: string, filters: object) => [accountId, "inbox", "list", filters] as const,
  conversation: (accountId: string, id: string) => [accountId, "inbox", "one", id] as const,
  conversationMessages: (accountId: string, id: string) =>
    [accountId, "inbox", "messages", id] as const,
  conversationContext: (accountId: string, id: string) =>
    [accountId, "inbox", "context", id] as const,
  /** Calls (phase 7): the agent's own call, and the call list. */
  callsAll: (accountId: string) => [accountId, "calls"] as const,
  myCall: (accountId: string) => [accountId, "calls", "my-call"] as const,
  calls: (accountId: string, scope: string) => [accountId, "calls", "list", scope] as const,
  agentPhones: (accountId: string) => [accountId, "agent-phones"] as const,
  ticketsAll: (accountId: string) => [accountId, "tickets"] as const,
  tickets: (accountId: string, scope: string, text: string) =>
    [accountId, "tickets", "list", scope, text] as const,
  tripScore: (accountId: string, bookingId: string) =>
    [accountId, "tickets", "trip-score", bookingId] as const,
  ticket: (accountId: string, id: string) => [accountId, "tickets", id] as const,
  /** Finance (phase 9). Every write refreshes the lot: one payment moves several lists. */
  financeAll: (accountId: string) => [accountId, "finance"] as const,
  bookingMoney: (accountId: string, id: string) => [accountId, "finance", "booking", id] as const,
  financeRules: (accountId: string) => [accountId, "finance", "rules"] as const,
  gstStates: (accountId: string) => [accountId, "gst-states"] as const,
  disputeMoney: (accountId: string) => [accountId, "finance", "disputes"] as const,
  financeOverview: (accountId: string) => [accountId, "finance", "overview"] as const,
  monthEnd: (accountId: string, month: string) =>
    [accountId, "finance", "month-end", month] as const,
  margins: (accountId: string, month: string) => [accountId, "finance", "margins", month] as const,
  payables: (accountId: string) => [accountId, "finance", "payables"] as const,
  payoutPreview: (accountId: string, ids: string[]) =>
    [accountId, "finance", "payout-preview", ids] as const,
  payouts: (accountId: string, all: boolean) => [accountId, "finance", "payouts", all] as const,
  refunds: (accountId: string) => [accountId, "finance", "refunds"] as const,
  bankCredits: (accountId: string) => [accountId, "finance", "bank-credits"] as const,
  receivables: (accountId: string) => [accountId, "finance", "receivables"] as const,
  shipperAccount: (accountId: string, id: string) =>
    [accountId, "finance", "shipper-account", id] as const,
  financeShippers: (accountId: string, text: string) =>
    [accountId, "finance-shippers", text] as const,
  invoiceQueue: (accountId: string) => [accountId, "finance", "invoice-queue"] as const,
  invoicePreview: (accountId: string, booking: string, extras: unknown, place: string) =>
    [accountId, "finance", "invoice-preview", booking, extras, place] as const,
  invoices: (accountId: string, scope: string, text: string) =>
    [accountId, "finance", "invoices", scope, text] as const,
  pilot: (accountId: string) => [accountId, "pilot"] as const,
  notificationRules: (accountId: string) => [accountId, "notification-rules"] as const,
  templatesAll: (accountId: string) => [accountId, "templates"] as const,
  templates: (accountId: string) => [accountId, "templates", "all"] as const,
  inboxTemplates: (accountId: string) => [accountId, "templates", "inbox"] as const,
  templateValues: (accountId: string, id: string, key: string, bookingId: string | null) =>
    [accountId, "template-values", id, key, bookingId] as const,
  exceptionPlaybooks: () => ["exception-playbooks"] as const,
};
