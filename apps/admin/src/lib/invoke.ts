import { OpsError } from "@/lib/errors";
import type { OpsSupabase } from "@/lib/supabase";

/** Calls an Edge Function and turns its `{ error }` body into an OpsError. */
export async function invokeFunction<T>(
  supabase: OpsSupabase,
  name: string,
  body: Record<string, unknown>,
): Promise<T> {
  const result = await supabase.functions.invoke<T & { error?: string }>(name, { body });
  if (result.error || !result.data || result.data.error) {
    let message = result.data?.error;
    const context = (result.error as { context?: Response } | null)?.context;
    if (!message && context && typeof context.json === "function") {
      try {
        message = ((await context.json()) as { error?: string }).error;
      } catch {
        /* not JSON */
      }
    }
    throw new OpsError("unknown", message ?? "The server could not do that. Try again.");
  }
  return result.data;
}
