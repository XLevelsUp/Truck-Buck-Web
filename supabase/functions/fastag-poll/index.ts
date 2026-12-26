// FASTag toll crossings for loaded trips (FR8 parity phase 7).
//
// pg_cron calls this every 5 minutes (app.kick_fastag_poll) with the
// x-cron-secret header. It claims the trips that are due, asks the provider for
// each truck's crossings since loading, and stores the new ones.
//
// FASTAG_PROVIDER picks the provider and has no default: without it nothing is
// asked and nothing is stored. "mock" returns made-up plazas for staging. A real
// one (ULIP or a paid API) is another entry in PROVIDERS. Provider replies are
// never logged or stored; only plaza, time and position are kept.
//
// verify_jwt is off because cron has no user token; the secret is checked here.
import { createClient } from "jsr:@supabase/supabase-js@2";

interface Crossing {
  id: string;
  plaza: string;
  at: string;
  lat?: number;
  lng?: number;
}
type Provider = (vehicle: string, since: Date, signal: AbortSignal) => Promise<Crossing[]>;

const TIMEOUT_MS = 10_000;
const HOUR = 3_600_000;

/** One made-up plaza every two hours since loading, the same ones on every call. */
const mock: Provider = (_vehicle, since) => {
  const count = Math.min(Math.floor((Date.now() - since.getTime()) / (2 * HOUR)), 12);
  return Promise.resolve(
    Array.from({ length: Math.max(count, 0) }, (_, i) => ({
      id: `mock-${since.getTime()}-${i + 1}`,
      plaza: `Sample toll plaza ${i + 1}`,
      at: new Date(since.getTime() + (i + 1) * 2 * HOUR).toISOString(),
    })),
  );
};
const PROVIDERS: Record<string, Provider> = { mock };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );
  const { data: allowed } = await admin.rpc("svc_cron_secret_ok", {
    p_secret: req.headers.get("x-cron-secret") ?? "",
  });
  if (allowed !== true) return json({ error: "Forbidden" }, 403);

  const provider = PROVIDERS[Deno.env.get("FASTAG_PROVIDER") ?? ""];
  if (!provider) return json({ error: "No FASTag provider is configured" }, 501);

  const { data, error } = await admin.rpc("svc_claim_fastag", { p_limit: 25 });
  if (error) return json({ error: "Trips could not be read" }, 500);
  const trips = (data ?? []) as { trip_id: string; vehicle_number: string; since: string }[];
  let stored = 0;
  let failed = 0;
  // Five at a time: kind to the provider, and inside the cron timeout.
  for (let i = 0; i < trips.length; i += 5) {
    await Promise.all(
      trips.slice(i, i + 5).map(async (trip) => {
        try {
          const crossings = await provider(
            trip.vehicle_number,
            new Date(trip.since),
            AbortSignal.timeout(TIMEOUT_MS),
          );
          const { data: added, error: saveError } = await admin.rpc("svc_record_crossings", {
            p_trip: trip.trip_id,
            p_crossings: crossings,
          });
          if (saveError) throw saveError;
          stored += Number(added ?? 0);
        } catch {
          // The trip is asked about again after the poll interval.
          failed += 1;
        }
      }),
    );
  }
  if (failed) console.error(`fastag-poll: ${failed} of ${trips.length} trips failed`);
  return json({ trips: trips.length, stored, failed });
});
