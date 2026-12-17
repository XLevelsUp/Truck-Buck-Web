// KYC adapter: GSTIN, PAN, vehicle RC, driving licence and bank account checks.
//
// Providers sit behind one interface. KYC_PROVIDER=mock (the default) returns
// deterministic results so the desk can be built and tested; a real provider
// (Setu, DigiLocker, Vahan via an aggregator, a penny-drop API) is added as
// another implementation and selected with the env var. See
// docs/ops-console/manual-inputs-and-follow-ups.md.
//
// Security:
//   * The caller's token checks permission (verification.create or
//     transporters.edit) and reads the subject under RLS.
//   * Only the bank account number is read with the service-role key, after
//     the caller has been shown to see that bank row.
//   * The result is written with the caller's token (ops_record_kyc_check), so
//     the audit log names who ran the check. Raw provider responses are not
//     stored, only a short summary.
//
// POST { account_id, kind, subject_type, subject_id } with Authorization: Bearer <user JWT>.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

type Kind = "gstin" | "pan" | "vehicle_rc" | "driving_licence" | "bank_account";
type Status = "verified" | "mismatch" | "not_found" | "failed";

interface KycResult {
  status: Status;
  summary: Record<string, string | number | boolean | null>;
  ref?: string;
}

interface KycProvider {
  name: string;
  gstin(gstin: string): Promise<KycResult>;
  pan(pan: string, name: string): Promise<KycResult>;
  vehicleRc(vehicleNumber: string): Promise<KycResult>;
  drivingLicence(licenceNumber: string): Promise<KycResult>;
  bankAccount(input: {
    accountNumber: string;
    ifsc: string;
    holderName: string;
  }): Promise<KycResult>;
}

/** Deterministic stand-in. Numbers ending in 0000 fail; holder names containing "mismatch" mismatch. */
const mockProvider: KycProvider = {
  name: "mock",
  gstin: async (gstin) => ({
    status: "verified",
    summary: {
      gstin,
      legal_name: "Mock legal name",
      registration: "Active",
      state_code: gstin.slice(0, 2),
    },
    ref: `mock-gst-${gstin.slice(-4)}`,
  }),
  pan: async (pan, name) => ({
    status: "verified",
    summary: {
      pan,
      name_on_pan: name,
      category: pan.charAt(3) === "C" ? "Company" : "Individual/Firm",
    },
  }),
  vehicleRc: async (vehicleNumber) =>
    vehicleNumber.endsWith("0000")
      ? { status: "not_found", summary: { vehicle_number: vehicleNumber } }
      : {
          status: "verified",
          summary: {
            vehicle_number: vehicleNumber,
            owner_matches: true,
            vehicle_class: "Goods carrier",
          },
        },
  drivingLicence: async (licenceNumber) => ({
    status: "verified",
    summary: { licence_number: licenceNumber, class: "HGMV", status: "Active" },
  }),
  bankAccount: async ({ accountNumber, ifsc, holderName }) => {
    if (accountNumber.endsWith("0000")) {
      return { status: "failed", summary: { ifsc, message: "Account does not exist" } };
    }
    if (/mismatch/i.test(holderName)) {
      return { status: "mismatch", summary: { ifsc, name_at_bank: "SOMEONE ELSE" } };
    }
    return {
      status: "verified",
      summary: { ifsc, name_at_bank: holderName.toUpperCase(), amount_credited_paise: 100 },
      ref: `mock-pd-${accountNumber.slice(-4)}`,
    };
  },
};

const PROVIDERS: Record<string, KycProvider> = { mock: mockProvider };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUBJECTS: Record<Kind, string[]> = {
  gstin: ["shipper", "transporter"],
  pan: ["shipper", "transporter"],
  vehicle_rc: ["truck"],
  driving_licence: ["driver"],
  bank_account: ["bank_account"],
};

async function one(client: SupabaseClient, table: string, columns: string, id: string) {
  const { data } = await client.from(table).select(columns).eq("id", id).maybeSingle();
  return data as Record<string, string | null> | null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in first" }, 401);

  let body: { account_id?: string; kind?: Kind; subject_type?: string; subject_id?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const { account_id, kind, subject_type, subject_id } = body;
  if (
    !account_id ||
    !UUID.test(account_id) ||
    !subject_id ||
    !UUID.test(subject_id) ||
    !kind ||
    !(kind in SUBJECTS) ||
    !subject_type ||
    !SUBJECTS[kind].includes(subject_type)
  ) {
    return json({ error: "account_id, kind, subject_type and subject_id are required" }, 400);
  }

  const providerName = Deno.env.get("KYC_PROVIDER") ?? "mock";
  const provider = PROVIDERS[providerName];
  if (!provider) return json({ error: `KYC provider ${providerName} is not configured` }, 501);

  const url = Deno.env.get("SUPABASE_URL")!;
  const asCaller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });

  const [canVerify, canEdit] = await Promise.all(
    ["verification.create", "transporters.edit"].map((p) =>
      asCaller.rpc("ops_has_permission", { p_account: account_id, p_permission: p }),
    ),
  );
  if (canVerify.data !== true && canEdit.data !== true) {
    return json({ error: "You cannot run KYC checks" }, 403);
  }

  let result: KycResult;
  if (kind === "gstin" || kind === "pan") {
    const row = await one(asCaller, `${subject_type}s`, "name, gstin, pan", subject_id);
    const value = row?.[kind];
    if (!row || !value) return json({ error: `No ${kind.toUpperCase()} on this record` }, 422);
    result =
      kind === "gstin" ? await provider.gstin(value) : await provider.pan(value, row.name ?? "");
  } else if (kind === "vehicle_rc") {
    const row = await one(asCaller, "trucks", "vehicle_number", subject_id);
    if (!row?.vehicle_number) return json({ error: "Truck not found" }, 404);
    result = await provider.vehicleRc(row.vehicle_number);
  } else if (kind === "driving_licence") {
    const row = await one(asCaller, "drivers", "licence_number", subject_id);
    if (!row?.licence_number) return json({ error: "No licence number on this driver" }, 422);
    result = await provider.drivingLicence(row.licence_number);
  } else {
    const visible = await one(asCaller, "transporter_bank_accounts", "id", subject_id);
    if (!visible) return json({ error: "Bank details not found" }, 404);
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });
    const bank = await one(
      admin,
      "transporter_bank_accounts",
      "account_number, ifsc, holder_name",
      subject_id,
    );
    if (!bank?.account_number || !bank.ifsc) return json({ error: "Bank details not found" }, 404);
    result = await provider.bankAccount({
      accountNumber: bank.account_number,
      ifsc: bank.ifsc,
      holderName: bank.holder_name ?? "",
    });
  }

  const { data: checkId, error } = await asCaller.rpc("ops_record_kyc_check", {
    p_account: account_id,
    p_kind: kind,
    p_subject_type: subject_type,
    p_subject_id: subject_id,
    p_provider: provider.name,
    p_status: result.status,
    p_summary: result.summary,
    p_provider_ref: result.ref ?? null,
  });
  if (error) return json({ error: error.message }, 403);
  return json({
    id: checkId,
    provider: provider.name,
    status: result.status,
    summary: result.summary,
  });
});
