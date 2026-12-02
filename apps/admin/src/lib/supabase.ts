import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@truckbuck/types/database";

import { env } from "@/env";

export type OpsSupabase = SupabaseClient<Database>;

/**
 * The browser's only Supabase client. It uses the PUBLISHABLE key: every
 * request runs as the signed-in staff member (`authenticated`), so RLS and
 * the ops_* functions decide what it can read and write. The secret key never
 * reaches the browser.
 *
 * Every request carries an x-request-id; the audit log records it, so a
 * support ticket can be matched to the exact writes it caused.
 */
export function createOpsSupabase(): OpsSupabase {
  return createClient<Database>(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "pkce",
      storageKey: "tb.ops.auth",
    },
    global: {
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (!headers.has("x-request-id")) headers.set("x-request-id", crypto.randomUUID());
        return fetch(input, { ...init, headers });
      },
    },
  });
}

let client: OpsSupabase | undefined;

/** Lazily created singleton (tests inject their own via the auth provider). */
export function getOpsSupabase(): OpsSupabase {
  client ??= createOpsSupabase();
  return client;
}
