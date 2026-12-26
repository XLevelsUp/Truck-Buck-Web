// Sends a Supabase Auth invite email to a provisioned staff member.
//
// Security:
//   * The caller's own token is used first: ops_has_permission(account,
//     'staff.create') and a staff lookup run under RLS as the caller.
//   * Only after that does the function use the service-role key (an Edge
//     Function secret on Supabase's side; it never reaches the browser).
//   * The staff row must already exist (created by ops_save_staff, which
//     enforces the allowed email domains) and must not be signed in yet.
//   * redirect_to must be one of OPS_CONSOLE_ORIGINS.
//
// POST { account_id, staff_id, redirect_to? } with Authorization: Bearer <user JWT>.
import { createClient } from "jsr:@supabase/supabase-js@2";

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in first" }, 401);

  let body: { account_id?: string; staff_id?: string; redirect_to?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const { account_id, staff_id } = body;
  if (!account_id || !staff_id || !UUID.test(account_id) || !UUID.test(staff_id)) {
    return json({ error: "account_id and staff_id are required" }, 400);
  }

  const origins = (
    Deno.env.get("OPS_CONSOLE_ORIGINS") ?? "https://ops.truckbuck.in,http://localhost:5173"
  )
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  const redirectTo = body.redirect_to ?? `${origins[0]}/login`;
  if (!origins.some((origin) => redirectTo === `${origin}/login`)) {
    return json({ error: "redirect_to is not an allowed console address" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const asCaller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });

  const { data: allowed, error: permissionError } = await asCaller.rpc("ops_has_permission", {
    p_account: account_id,
    p_permission: "staff.create",
  });
  if (permissionError || allowed !== true) return json({ error: "You cannot invite staff" }, 403);

  const { data: staff, error: staffError } = await asCaller
    .from("staff")
    .select("email, user_id, active")
    .eq("id", staff_id)
    .eq("client_account_id", account_id)
    .maybeSingle();
  if (staffError || !staff) return json({ error: "Staff member not found" }, 404);
  if (!staff.active) return json({ error: "Staff member is deactivated" }, 409);
  if (staff.user_id) return json({ status: "already_signed_in" });

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const { error: inviteError } = await admin.auth.admin.inviteUserByEmail(staff.email, {
    redirectTo,
  });
  if (inviteError) {
    if (/already|registered|exists/i.test(inviteError.message)) {
      return json({ status: "exists", message: "They already have a login: ask them to sign in." });
    }
    return json({ error: "Could not send the invite. Try again later." }, 502);
  }
  return json({ status: "invited" });
});
