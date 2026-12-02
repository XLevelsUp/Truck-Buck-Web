/**
 * Turns Supabase/PostgREST errors into something an agent can act on.
 * The database is the enforcer; these map its refusals to plain language.
 */

interface PostgrestLikeError {
  code?: string;
  message?: string;
  hint?: string | null;
  details?: string | null;
}

export class OpsError extends Error {
  readonly code: string | undefined;
  readonly kind: "forbidden" | "reason_required" | "invalid" | "not_found" | "network" | "unknown";

  constructor(kind: OpsError["kind"], message: string, code?: string) {
    super(message);
    this.name = "OpsError";
    this.kind = kind;
    this.code = code;
  }

  /** Network failures and 5xx are worth retrying; refusals are not. */
  get isRetryable(): boolean {
    return this.kind === "network";
  }
}

function isPostgrestLike(value: unknown): value is PostgrestLikeError {
  return typeof value === "object" && value !== null && ("code" in value || "message" in value);
}

export function toOpsError(error: unknown): OpsError {
  if (error instanceof OpsError) return error;
  if (error instanceof TypeError) {
    return new OpsError("network", "Can't reach the server. Check your connection and try again.");
  }
  if (!isPostgrestLike(error)) return new OpsError("unknown", "Something went wrong. Try again.");

  const { code, message = "", hint } = error;
  if (hint === "reason_required") return new OpsError("reason_required", message, code);
  switch (code) {
    case "42501":
      return new OpsError("forbidden", "You don't have access to do that.", code);
    case "P0002":
      return new OpsError("not_found", message || "Not found.", code);
    case "23505":
      return new OpsError("invalid", "That already exists.", code);
    case "23514":
    case "22P02":
    case "23503":
      return new OpsError("invalid", message || "Some values aren't valid.", code);
    case "PGRST301":
    case "PGRST303":
      return new OpsError("forbidden", "Your session has expired. Sign in again.", code);
    default:
      if (
        code?.startsWith("5") ||
        code === "PGRST000" ||
        code === "PGRST001" ||
        code === "PGRST002"
      ) {
        return new OpsError("network", "The server is busy. Try again in a moment.", code);
      }
      return new OpsError("unknown", message || "Something went wrong. Try again.", code);
  }
}

/** Unwraps a supabase-js `{ data, error }` result, throwing an OpsError on failure. */
export function unwrap<T>(result: { data: T; error: unknown }): T {
  if (result.error) throw toOpsError(result.error);
  return result.data;
}

/** Like unwrap, for list results: a missing body becomes an empty list. */
export function unwrapRows<T>(result: { data: T[] | null; error: unknown }): T[] {
  return unwrap(result) ?? [];
}

/** Like unwrap, for results that must be present (RPC return values). */
export function unwrapRequired<T>(result: { data: T | null; error: unknown }): T {
  const data = unwrap(result);
  if (data === null) throw new OpsError("unknown", "The server returned no data.");
  return data;
}
