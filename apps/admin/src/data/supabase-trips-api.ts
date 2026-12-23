import { toOpsError, unwrap, unwrapRequired, unwrapRows } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";

import type {
  ChecklistItem,
  DelayRisk,
  ExceptionPlaybook,
  Pod,
  Severity,
  TripBoardItem,
  TripDetail,
  TripsApi,
  TripState,
} from "./trips-api";

const POD_BUCKET = "pod-files";

const num = (value: number | string | null | undefined): number | null =>
  value === null || value === undefined ? null : Number(value);

/** The jsonb document `ops_trip_detail` returns (snake_case, nulls as sent). */
interface DetailJson {
  booking: {
    id: string;
    ref: string;
    status: string;
    exception_from_state: string | null;
    status_changed_at: string | null;
    pickup_window_start: string;
    pickup_window_end: string | null;
    truck_type_slug: string;
    material: string | null;
    packages: number | null;
    weight_tonnes: number | string | null;
    instructions: string | null;
    shipper_name: string | null;
    transporter_name: string | null;
    from_city: string | null;
    to_city: string | null;
    pickup_address: string | null;
    drop_address: string | null;
  };
  trip: {
    id: string;
    owner_id: string | null;
    owner_name: string | null;
    vehicle_number: string | null;
    driver_name: string | null;
    driver_phone_masked: string | null;
    driver_languages: string[] | null;
    eta: string | null;
    delay_risk: string | null;
    last_event_at: string | null;
    last_source: string | null;
    last_location_text: string | null;
    last_lat: number | null;
    last_lng: number | null;
    started_at: string | null;
    reached_pickup_at: string | null;
    loaded_at: string | null;
    reached_drop_at: string | null;
    unloaded_at: string | null;
    detention_free_hours: { pickup?: number | string; drop?: number | string } | null;
    detention_pickup_minutes: number | null;
    detention_drop_minutes: number | null;
    detention_rate_paise_per_hour: number | string | null;
  };
  events: {
    id: string;
    kind: string;
    state: string | null;
    location_text: string | null;
    lat: number | null;
    lng: number | null;
    eta: string | null;
    exception_type: string | null;
    severity: string | null;
    source: string | null;
    confidence: number | string | null;
    payload: Record<string, unknown> | null;
    occurred_at: string;
    reviewed_at: string | null;
    by: string | null;
  }[];
  check_calls: {
    id: string;
    due_at: string;
    rule: string;
    done_at: string | null;
    outcome: string | null;
    notes: string | null;
    assigned_to: string | null;
    escalated_at: string | null;
  }[];
  exceptions: {
    id: string;
    exception_type: string;
    label: string;
    severity: string;
    blocks_trip: boolean;
    owner_id: string | null;
    owner_name: string | null;
    due_at: string;
    checklist: ChecklistItem[] | null;
    notes: string | null;
    status: "open" | "resolved";
    resolution: string | null;
    resolved_at: string | null;
    raised_by_system: boolean;
    ticket_id?: string | null;
    ticket_ref?: string | null;
    created_at: string;
  }[];
  pods: {
    id: string;
    status: Pod["status"];
    source: string;
    received_by: string | null;
    received_at: string | null;
    packages_received: number | null;
    shortage_notes: string | null;
    damage_notes: string | null;
    rejection_reason: string | null;
    verified_at: string | null;
    created_at: string;
    submitted_by_me: boolean | null;
    files: { id: string; file_name: string; mime_type: string | null }[] | null;
  }[];
  tracking_links: {
    id: string;
    expires_at: string;
    revoked_at: string | null;
    created_at: string;
    views: number | null;
    last_viewed_at: string | null;
  }[];
  moves: { to: string; requires_reason: boolean; allowed: boolean }[];
  can_approve: boolean;
  can_edit: boolean;
}

function mapDetail(raw: DetailJson): TripDetail {
  const b = raw.booking;
  const t = raw.trip;
  const free = t.detention_free_hours ?? {};
  return {
    booking: {
      id: b.id,
      ref: b.ref,
      status: b.status,
      exceptionFromState: b.exception_from_state,
      statusChangedAt: b.status_changed_at,
      pickupWindowStart: b.pickup_window_start,
      pickupWindowEnd: b.pickup_window_end,
      truckTypeSlug: b.truck_type_slug,
      material: b.material,
      packages: num(b.packages),
      weightTonnes: num(b.weight_tonnes),
      instructions: b.instructions,
      shipperName: b.shipper_name,
      transporterName: b.transporter_name,
      fromCity: b.from_city,
      toCity: b.to_city,
      pickupAddress: b.pickup_address,
      dropAddress: b.drop_address,
    },
    trip: {
      id: t.id,
      ownerId: t.owner_id,
      ownerName: t.owner_name,
      vehicleNumber: t.vehicle_number,
      driverName: t.driver_name,
      driverPhoneMasked: t.driver_phone_masked,
      driverLanguages: t.driver_languages ?? [],
      eta: t.eta,
      delayRisk: (t.delay_risk ?? "none") as DelayRisk,
      lastEventAt: t.last_event_at,
      lastSource: t.last_source,
      lastLocationText: t.last_location_text,
      lastLat: num(t.last_lat),
      lastLng: num(t.last_lng),
      startedAt: t.started_at,
      reachedPickupAt: t.reached_pickup_at,
      loadedAt: t.loaded_at,
      reachedDropAt: t.reached_drop_at,
      unloadedAt: t.unloaded_at,
      detentionFreeHours: { pickup: Number(free.pickup ?? 3), drop: Number(free.drop ?? 3) },
      detentionPickupMinutes: Number(t.detention_pickup_minutes ?? 0),
      detentionDropMinutes: Number(t.detention_drop_minutes ?? 0),
      detentionRatePaisePerHour: Number(t.detention_rate_paise_per_hour ?? 0),
    },
    events: raw.events.map((e) => ({
      id: e.id,
      kind: e.kind,
      state: e.state,
      locationText: e.location_text,
      lat: num(e.lat),
      lng: num(e.lng),
      eta: e.eta,
      exceptionType: e.exception_type,
      severity: e.severity,
      source: e.source,
      confidence: num(e.confidence),
      payload: e.payload ?? {},
      occurredAt: e.occurred_at,
      reviewedAt: e.reviewed_at,
      by: e.by,
    })),
    checkCalls: raw.check_calls.map((c) => ({
      id: c.id,
      dueAt: c.due_at,
      rule: c.rule,
      doneAt: c.done_at,
      outcome: c.outcome,
      notes: c.notes,
      assignedTo: c.assigned_to,
      escalatedAt: c.escalated_at,
    })),
    exceptions: raw.exceptions.map((x) => ({
      id: x.id,
      exceptionType: x.exception_type,
      label: x.label,
      severity: x.severity as Severity,
      blocksTrip: x.blocks_trip,
      ownerId: x.owner_id,
      ownerName: x.owner_name,
      dueAt: x.due_at,
      checklist: x.checklist ?? [],
      notes: x.notes,
      status: x.status,
      resolution: x.resolution,
      resolvedAt: x.resolved_at,
      raisedBySystem: x.raised_by_system,
      ticketId: x.ticket_id ?? null,
      ticketRef: x.ticket_ref ?? null,
      createdAt: x.created_at,
    })),
    pods: raw.pods.map((p): Pod => ({
      id: p.id,
      status: p.status,
      source: p.source,
      receivedBy: p.received_by,
      receivedAt: p.received_at,
      packagesReceived: num(p.packages_received),
      shortageNotes: p.shortage_notes,
      damageNotes: p.damage_notes,
      rejectionReason: p.rejection_reason,
      verifiedAt: p.verified_at,
      createdAt: p.created_at,
      submittedByMe: Boolean(p.submitted_by_me),
      files: (p.files ?? []).map((f) => ({
        id: f.id,
        fileName: f.file_name,
        mimeType: f.mime_type,
      })),
    })),
    trackingLinks: raw.tracking_links.map((l) => ({
      id: l.id,
      expiresAt: l.expires_at,
      revokedAt: l.revoked_at,
      createdAt: l.created_at,
      views: Number(l.views ?? 0),
      lastViewedAt: l.last_viewed_at,
    })),
    moves: raw.moves.map((m) => ({
      to: m.to,
      requiresReason: m.requires_reason,
      allowed: m.allowed,
    })),
    canApprove: raw.can_approve,
    canEdit: raw.can_edit,
  };
}

const TRIP_PAPERS_BUCKET = "trip-documents";

/** The message an Edge Function answered with, which supabase-js hides in the error's response. */
async function functionMessage(
  result: { data: { error?: string } | null; error: unknown },
  fallback: string,
): Promise<string> {
  if (result.data?.error) return result.data.error;
  const context = (result.error as { context?: Response } | null)?.context;
  const body = (await context?.json?.().catch(() => null)) as { error?: string } | null | undefined;
  return body?.error ?? fallback;
}
const PAPER_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

/** Uploads a paper into <account>/<booking>/<folder>/ (the storage policy allows only that). */
async function uploadTripPaper(
  supabase: OpsSupabase,
  accountId: string,
  bookingId: string,
  folder: "lr-signed" | "ewb",
  file: File,
): Promise<string> {
  if (!PAPER_TYPES.includes(file.type)) throw toOpsError({ message: "Upload a PDF or a photo." });
  const path = `${accountId}/${bookingId}/${folder}/${Date.now().toString(36)}-${safeName(file.name)}`;
  const upload = await supabase.storage
    .from(TRIP_PAPERS_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (upload.error) throw toOpsError({ message: upload.error.message });
  return path;
}

/** Keeps the name readable but safe as a storage key. */
export function safeName(name: string): string {
  const cleaned = name.replace(/[^\w.-]+/g, "-").replace(/-+/g, "-");
  return cleaned.slice(-80) || "file";
}

export function createSupabaseTripsApi(supabase: OpsSupabase): TripsApi {
  return {
    async tripBoard(accountId) {
      const rows = unwrapRows(await supabase.rpc("ops_trip_board", { p_account: accountId }));
      return rows.map((r): TripBoardItem => ({
        bookingId: r.booking_id,
        tripId: r.trip_id,
        ref: r.ref,
        status: r.status as TripState,
        exceptionFromState: r.exception_from_state,
        shipperName: r.shipper_name,
        fromCity: r.from_city,
        toCity: r.to_city,
        pickupWindowStart: r.pickup_window_start,
        vehicleNumber: r.vehicle_number,
        driverName: r.driver_name,
        driverPhoneMasked: r.driver_phone_masked,
        transporterName: r.transporter_name,
        ownerId: r.owner_id,
        ownerName: r.owner_name,
        eta: r.eta,
        delayRisk: (r.delay_risk ?? "none") as DelayRisk,
        lastEventAt: r.last_event_at,
        lastSource: r.last_source,
        lastLocationText: r.last_location_text,
        lastLat: num(r.last_lat),
        lastLng: num(r.last_lng),
        nextCheckId: r.next_check_id,
        nextCheckDueAt: r.next_check_due_at,
        nextCheckRule: r.next_check_rule,
        overdue: Boolean(r.overdue),
        openExceptions: Number(r.open_exceptions ?? 0),
        driverUpdatesToReview: Number(r.driver_updates_to_review ?? 0),
        detentionMinutes: Number(r.detention_minutes ?? 0),
        podStatus: r.pod_status,
      }));
    },

    async tripDetail(bookingId) {
      const raw = unwrapRequired(await supabase.rpc("ops_trip_detail", { p_booking: bookingId }));
      return mapDetail(raw as unknown as DetailJson);
    },

    async updateTrip(input) {
      const p: Record<string, unknown> = {};
      if (input.checkCallId) p.check_call_id = input.checkCallId;
      if (input.outcome) p.outcome = input.outcome;
      if (input.source) p.source = input.source;
      if (input.locationText) p.location_text = input.locationText;
      if (input.lat !== undefined && input.lng !== undefined) {
        p.lat = input.lat;
        p.lng = input.lng;
      }
      if (input.eta) p.eta = input.eta;
      if (input.note) p.note = input.note;
      if (input.stateTo) p.state_to = input.stateTo;
      if (input.notifyShipper !== undefined) p.notify_shipper = input.notifyShipper;
      if (input.issue) p.issue = input.issue;
      if (input.reviewEventId) p.review_event_id = input.reviewEventId;
      const data = unwrapRequired(
        await supabase.rpc("ops_update_trip", {
          p_booking: input.bookingId,
          p: p as never,
        }),
      ) as unknown as { status: string; exception_id: string | null };
      return { status: data.status, exceptionId: data.exception_id ?? null };
    },

    async claimTrip(bookingId, claim) {
      unwrap(await supabase.rpc("ops_claim_trip", { p_booking: bookingId, p_claim: claim }));
    },

    async rescheduleCheckCall(id, dueAt, reason) {
      unwrap(
        await supabase.rpc("ops_reschedule_check_call", {
          p_id: id,
          p_due_at: dueAt,
          p_reason: reason,
        }),
      );
    },

    async exceptionPlaybooks() {
      const rows = unwrapRows(
        await supabase
          .from("exception_playbooks")
          .select("exception_type, label, default_severity, sla_minutes, blocks_trip, checklist")
          .order("label"),
      );
      return rows.map((r): ExceptionPlaybook => ({
        exceptionType: r.exception_type,
        label: r.label,
        defaultSeverity: r.default_severity as Severity,
        slaMinutes: r.sla_minutes,
        blocksTrip: r.blocks_trip,
        checklist: r.checklist,
      }));
    },

    async raiseException(bookingId, type, severity, notes) {
      return unwrapRequired(
        await supabase.rpc("ops_raise_exception", {
          p_booking: bookingId,
          p_type: type,
          ...(severity ? { p_severity: severity } : {}),
          p_notes: notes,
        }),
      );
    },

    async updateException(id, { checklist, ownerId, severity, notes }) {
      unwrap(
        await supabase.rpc("ops_update_exception", {
          p_id: id,
          ...(checklist ? { p_checklist: checklist as never } : {}),
          ...(ownerId ? { p_owner: ownerId } : {}),
          ...(severity ? { p_severity: severity } : {}),
          ...(notes ? { p_notes: notes } : {}),
        }),
      );
    },

    async resolveException(id, resolution) {
      unwrap(await supabase.rpc("ops_resolve_exception", { p_id: id, p_resolution: resolution }));
    },

    async submitPod(input) {
      const stamp = Date.now().toString(36);
      const files = [];
      for (const [i, file] of input.files.entries()) {
        const path = `${input.accountId}/${input.bookingId}/${stamp}-${i}-${safeName(file.name)}`;
        const upload = await supabase.storage
          .from(POD_BUCKET)
          .upload(path, file, { contentType: file.type, upsert: false });
        if (upload.error) throw toOpsError({ message: upload.error.message });
        files.push({ path, name: file.name.slice(0, 200), mime: file.type });
      }
      return unwrapRequired(
        await supabase.rpc("ops_submit_pod", {
          p_booking: input.bookingId,
          p: {
            received_by: input.receivedBy,
            ...(input.receivedAt ? { received_at: input.receivedAt } : {}),
            ...(input.packagesReceived !== undefined
              ? { packages_received: input.packagesReceived }
              : {}),
            ...(input.shortageNotes ? { shortage_notes: input.shortageNotes } : {}),
            ...(input.damageNotes ? { damage_notes: input.damageNotes } : {}),
            files,
          },
        }),
      );
    },

    async verifyPod(podId, approve, reason) {
      unwrap(
        await supabase.rpc("ops_verify_pod", {
          p_pod: podId,
          p_approve: approve,
          ...(reason ? { p_reason: reason } : {}),
        }),
      );
    },

    async podsToVerify(accountId) {
      const rows = unwrapRows(await supabase.rpc("ops_pods_to_verify", { p_account: accountId }));
      return rows.map((r) => ({
        podId: r.pod_id,
        bookingId: r.booking_id,
        ref: r.ref,
        shipperName: r.shipper_name,
        receivedBy: r.received_by,
        receivedAt: r.received_at,
        packagesReceived: num(r.packages_received),
        bookedPackages: num(r.booked_packages),
        shortageNotes: r.shortage_notes,
        damageNotes: r.damage_notes,
        files: Number(r.files ?? 0),
        submittedBy: r.submitted_by,
        submittedAt: r.submitted_at,
        submittedByMe: Boolean(r.submitted_by_me),
      }));
    },

    async podFileUrl(fileId) {
      const result = await supabase.functions.invoke<{
        url?: string;
        mime_type?: string | null;
        error?: string;
      }>("document-url", { body: { pod_file_id: fileId } });
      const data = result.data;
      if (result.error || !data?.url) {
        throw toOpsError({ message: data?.error ?? "Could not open the file." });
      }
      return { url: data.url, mimeType: data.mime_type ?? null };
    },

    async tripPapers(bookingId) {
      const data = unwrapRequired(
        await supabase.rpc("ops_trip_papers", { p_booking: bookingId }),
      ) as unknown as {
        lr: { number: string; issued_at: string; signed: boolean; signed_at: string | null } | null;
        can_issue_lr: boolean;
        eway_bill: {
          number: string | null;
          valid_until: string | null;
          has_file: boolean;
          at: string | null;
        };
      };
      return {
        lr: data.lr
          ? {
              number: data.lr.number,
              issuedAt: data.lr.issued_at,
              signed: data.lr.signed,
              signedAt: data.lr.signed_at,
            }
          : null,
        canIssueLr: data.can_issue_lr,
        ewayBill: {
          number: data.eway_bill.number,
          validUntil: data.eway_bill.valid_until,
          hasFile: data.eway_bill.has_file,
          at: data.eway_bill.at,
        },
      };
    },

    async issueLr(bookingId) {
      return unwrapRequired(await supabase.rpc("ops_issue_lr", { p_booking: bookingId }));
    },

    async saveSignedLr({ accountId, bookingId, file }) {
      const path = await uploadTripPaper(supabase, accountId, bookingId, "lr-signed", file);
      unwrap(await supabase.rpc("ops_save_signed_lr", { p_booking: bookingId, p_path: path }));
    },

    async saveEwayBill({ accountId, bookingId, number, validUntil, file }) {
      const path = file
        ? await uploadTripPaper(supabase, accountId, bookingId, "ewb", file)
        : undefined;
      unwrap(
        await supabase.rpc("ops_save_eway_bill", {
          p_booking: bookingId,
          p_number: number,
          ...(validUntil ? { p_valid_until: validUntil } : {}),
          ...(path ? { p_path: path } : {}),
        }),
      );
    },

    async ewayDraft(bookingId) {
      const data = unwrapRequired(
        await supabase.rpc("ops_eway_draft", { p_booking: bookingId }),
      ) as unknown as {
        sample: boolean;
        can_create: boolean;
        can_cancel: boolean;
        can_change_vehicle: boolean;
        last_error: string | null;
        draft: Record<string, string | null>;
      };
      const d = data.draft;
      return {
        sample: data.sample,
        canCreate: data.can_create,
        canCancel: data.can_cancel,
        canChangeVehicle: data.can_change_vehicle,
        lastError: data.last_error,
        draft: {
          fromGstin: d.from_gstin ?? null,
          goods: d.goods ?? null,
          vehicleNumber: d.vehicle_number ?? null,
          fromPlace: d.from_place ?? null,
          toPlace: d.to_place ?? null,
          fromPincode: d.from_pincode ?? null,
          toPincode: d.to_pincode ?? null,
        },
      };
    },

    async requestEwayBill(bookingId, action, details) {
      const result = await supabase.functions.invoke<{ error?: string }>("eway-bill", {
        body: { booking_id: bookingId, action, details: details ?? {} },
      });
      if (result.error) {
        throw toOpsError({
          message: await functionMessage(result, "The e-way bill request failed."),
        });
      }
    },

    async tripPaperUrl(bookingId, kind) {
      const body =
        kind === "lr_pdf"
          ? { action: "lr_pdf", booking_id: bookingId }
          : { action: "file", booking_id: bookingId, kind };
      const result = await supabase.functions.invoke<{ url?: string | null; error?: string }>(
        "trip-documents",
        { body },
      );
      if (result.error || !result.data?.url) {
        throw toOpsError({ message: await functionMessage(result, "Could not open the file.") });
      }
      return result.data.url;
    },

    async createTrackingLink(bookingId, send) {
      const data = unwrapRequired(
        await supabase.rpc("ops_create_tracking_link", { p_booking: bookingId, p_send: send }),
      ) as unknown as { id: string; token: string; url: string; expires_at: string };
      return { id: data.id, token: data.token, url: data.url, expiresAt: data.expires_at };
    },

    async revokeTrackingLink(id, reason) {
      unwrap(await supabase.rpc("ops_revoke_tracking_link", { p_id: id, p_reason: reason }));
    },

    subscribeTrips(accountId, onChange) {
      const filter = `client_account_id=eq.${accountId}`;
      const channel = supabase
        .channel(`trips:${accountId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "trips", filter }, () =>
          onChange(),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "check_calls", filter },
          () => onChange(),
        )
        .subscribe();
      return () => {
        void supabase.removeChannel(channel);
      };
    },
  };
}
