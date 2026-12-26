// zod/mini: this schema ships in the entry chunk (runtime check in src/env.ts).
import * as z from "zod/mini";

const APP_ENVS = ["development", "test", "staging", "production"] as const;

function message(expected: string) {
  return (issue: { input?: unknown }) =>
    issue.input === undefined || issue.input === ""
      ? "Required, but not set"
      : `${expected} (got ${JSON.stringify(issue.input)})`;
}

const flag = z._default(
  z.enum(["true", "false"], { error: message('Must be "true" or "false"') }),
  "false",
);
const optionalPhone = z._default(
  z.string().check(
    z.refine((v) => v === "" || /^\+91[6-9]\d{9}$|^\+91\d{10}$/.test(v), {
      error: "Must be empty or a +91 number, e.g. +914412345678",
    }),
  ),
  "",
);

/**
 * Portal env schema, shared by vite.config.ts (checked when dev/build starts)
 * and src/env.ts (checked in the browser). VITE_* values are PUBLIC: only the
 * Supabase PUBLISHABLE key belongs here, never the secret key.
 */
export const envSchema = z
  .object({
    VITE_APP_ENV: z.enum(APP_ENVS, { error: message(`Must be one of ${APP_ENVS.join(" | ")}`) }),
    VITE_SUPABASE_URL: z.url({ protocol: /^https?$/, error: message("Must be an http(s) URL") }),
    VITE_SUPABASE_PUBLISHABLE_KEY: z
      .string({ error: message("Must be the publishable key") })
      .check(
        z.refine((key) => key.startsWith("sb_publishable_") || key.split(".").length === 3, {
          error: "Must be the publishable (or legacy anon) key, never the secret key",
        }),
        z.refine((key) => !key.startsWith("sb_secret_"), {
          error: "This is a SECRET key. Use the publishable key",
        }),
      ),
    /** Cloudflare Turnstile site key: a bot check before each OTP. */
    VITE_TURNSTILE_SITE_KEY: z._default(z.string(), ""),
    VITE_SUPPORT_PHONE: optionalPhone,
    VITE_WHATSAPP_NUMBER: optionalPhone,
    VITE_SITE_URL: z._default(z.url({ protocol: /^https?$/ }), "https://truckbuck.in"),
    VITE_TERMS_VERSION: z._default(z.string().check(z.minLength(1), z.maxLength(20)), "2026-12"),
    /** Web Push public key (VAPID). Empty: the portal offers no alerts. */
    VITE_PUSH_PUBLIC_KEY: z._default(
      z.string().check(
        z.refine((v) => v === "" || /^B[A-Za-z0-9_-]{86}$/.test(v), {
          error: "Must be empty or the PUBLIC push key (87 characters, starts with B)",
        }),
      ),
      "",
    ),
    /** In-memory backend for local development. Never in staging or production. */
    VITE_PORTAL_FAKE: flag,
  })
  .check(
    z.refine(
      (env) =>
        !(
          (env.VITE_APP_ENV === "production" || env.VITE_APP_ENV === "staging") &&
          env.VITE_PORTAL_FAKE === "true"
        ),
      { error: "VITE_PORTAL_FAKE must be false outside development", path: ["VITE_PORTAL_FAKE"] },
    ),
    z.refine((env) => !(env.VITE_APP_ENV === "production" && env.VITE_TURNSTILE_SITE_KEY === ""), {
      error: "Production needs the bot check: set VITE_TURNSTILE_SITE_KEY",
      path: ["VITE_TURNSTILE_SITE_KEY"],
    }),
  );

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(
      [
        "",
        "❌ Invalid environment variables for @truckbuck/portal:",
        z.prettifyError(parsed.error),
        "",
        "Copy apps/portal/.env.example to apps/portal/.env.local.",
        "",
      ].join("\n"),
    );
  }
  return parsed.data;
}
