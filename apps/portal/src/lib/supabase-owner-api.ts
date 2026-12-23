import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";

import {
  FleetSchema,
  LoadBoardSchema,
  MeSchema,
  type OwnerApi,
  OwnerMoneySchema,
  OwnerSchema,
  OwnerTripRowSchema,
  OwnerTripSchema,
  PortalError,
} from "./api";

interface Deps {
  client: Pick<SupabaseClient, "storage">;
  call: (name: string, args?: Record<string, unknown>) => Promise<unknown>;
  rpc: <T>(name: string, schema: z.ZodType<T>, args?: Record<string, unknown>) => Promise<T>;
  /** The trip-documents Edge Function: every lookup in it runs as the owner. */
  documents: (body: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

/**
 * The truck owner calls. Files go up through one-time signed uploads that the
 * server names inside the owner's own folder; the browser never chooses the
 * path, and the database checks the file is there before it records it.
 */
export function createOwnerApi({ client, call, rpc, documents }: Deps): OwnerApi {
  async function upload(signed: Record<string, unknown>, file: File): Promise<string> {
    const bucket = String(signed.bucket);
    const path = String(signed.path);
    const { error } = await client.storage
      .from(bucket)
      .uploadToSignedUrl(path, String(signed.token), file, { contentType: file.type });
    if (error) throw new PortalError("The file did not upload. Try again.", "upload_failed");
    return path;
  }

  return {
    registerOwner: (input) => rpc("portal_register_transporter", MeSchema, { p: input }),
    joinOwner: (grantId) => rpc("portal_join_transporter", MeSchema, { p_id: grantId }),
    owner: () => rpc("portal_owner", OwnerSchema),
    updateOwner: (input) => rpc("portal_owner_update", OwnerSchema, { p: input }),
    fleet: () => rpc("portal_owner_fleet", FleetSchema),
    addTruck: (input) => rpc("portal_owner_add_truck", FleetSchema, { p: input }),
    setTruckStatus: (id, status) =>
      rpc("portal_owner_set_truck", FleetSchema, { p_id: id, p_status: status }),
    addDriver: (input) => rpc("portal_owner_add_driver", FleetSchema, { p: input }),
    setDriverActive: (id, active) =>
      rpc("portal_owner_set_driver", FleetSchema, { p_id: id, p_active: active }),
    async uploadPaper({ ownerType, ownerId, docType, file, expiresOn, number }) {
      const signed = await documents({
        action: "owner_paper_upload",
        owner_type: ownerType,
        owner_id: ownerId,
        doc_type: docType,
        mime: file.type,
      });
      const path = await upload(signed, file);
      await call("portal_owner_add_paper", {
        p: {
          owner_type: ownerType,
          owner_id: ownerId,
          doc_type: docType,
          path,
          file_name: file.name,
          mime: file.type,
          size: file.size,
          expires_on: expiresOn || null,
          number: number || null,
        },
      });
    },
    setBank: ({ holder, accountNumber, ifsc, bankName }) =>
      rpc("portal_owner_set_bank", OwnerSchema, {
        p_holder: holder,
        p_account_number: accountNumber,
        p_ifsc: ifsc,
        p_bank_name: bankName || null,
      }),
    sendForReview: () => rpc("portal_owner_send_for_review", OwnerSchema),
    loads: (filters = {}) => rpc("portal_owner_loads", LoadBoardSchema, { p: filters }),
    acceptLoad: (ref, ratePaise) =>
      rpc("portal_owner_accept", OwnerTripSchema, { p_ref: ref, p_rate_paise: ratePaise }),
    declineLoad: (ref, reason) =>
      rpc("portal_owner_decline", LoadBoardSchema, { p_ref: ref, p_reason: reason }),
    async ownerTrips() {
      return OwnerTripRowSchema.array().parse(
        await call("portal_owner_trips", { p_limit: 50, p_offset: 0 }),
      );
    },
    ownerTrip: (ref) => rpc("portal_owner_trip", OwnerTripSchema, { p_ref: ref }),
    assignTrip: (ref, truckId, driverId) =>
      rpc("portal_owner_assign", OwnerTripSchema, {
        p_ref: ref,
        p_truck: truckId,
        p_driver: driverId,
      }),
    async uploadSignedLr(ref, file) {
      const signed = await documents({
        action: "owner_trip_upload",
        ref,
        kind: "lr_signed",
        mime: file.type,
      });
      const path = await upload(signed, file);
      return rpc("portal_owner_save_signed_lr", OwnerTripSchema, { p_ref: ref, p_path: path });
    },
    async submitPod(ref, { receivedBy, packagesReceived, shortageNotes, damageNotes, files }) {
      const uploaded = [];
      for (const file of files) {
        const signed = await documents({
          action: "owner_trip_upload",
          ref,
          kind: "pod",
          mime: file.type,
        });
        uploaded.push({ path: await upload(signed, file), name: file.name, mime: file.type });
      }
      return rpc("portal_owner_submit_pod", OwnerTripSchema, {
        p_ref: ref,
        p: {
          received_by: receivedBy,
          packages_received: packagesReceived ?? null,
          shortage_notes: shortageNotes || null,
          damage_notes: damageNotes || null,
          files: uploaded,
        },
      });
    },
    async ownerDocumentUrl(ref, document) {
      const data =
        document.kind === "lr_pdf"
          ? await documents({ action: "owner_lr_pdf", ref })
          : await documents({
              action: "owner_file",
              ref,
              kind: document.kind,
              ...("id" in document ? { id: document.id } : {}),
            });
      if (typeof data.url !== "string")
        throw new PortalError("The file could not be opened. Try again.");
      return data.url;
    },
    ownerMoney: () => rpc("portal_owner_money", OwnerMoneySchema),
  };
}
