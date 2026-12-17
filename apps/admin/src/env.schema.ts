// zod/mini: this schema ships in the entry chunk (runtime check in src/env.ts),
// so use the tree-shakable build. Messages are explicit because mini has no
// localised defaults.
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

/**
 * Admin env schema. Shared by vite.config.ts (validates at dev/build start)
 * and src/env.ts (validates at runtime in the browser).
 * VITE_* values are PUBLIC: they are inlined into the bundle. Only the
 * Supabase PUBLISHABLE key belongs here; the secret/service-role key never does.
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
    /** Google Workspace domain staff sign in with (passed as `hd`). Empty: any Google account. */
    VITE_STAFF_GOOGLE_DOMAIN: z._default(z.string(), ""),
    /** Email one-time code sign-in, for agents without a Workspace account. */
    VITE_AUTH_EMAIL_OTP: flag,
    /** Email + password sign-in. Development and E2E only: refused in production builds. */
    VITE_AUTH_PASSWORD: flag,
    /** Trip map provider. `leaflet` uses OpenStreetMap tiles; `none` shows the list only. */
    VITE_MAP_PROVIDER: z._default(
      z.enum(["leaflet", "none"], { error: message('Must be "leaflet" or "none"') }),
      "leaflet",
    ),
  })
  .check(
    z.refine((env) => !(env.VITE_APP_ENV === "production" && env.VITE_AUTH_PASSWORD === "true"), {
      error: "VITE_AUTH_PASSWORD must be false in production",
      path: ["VITE_AUTH_PASSWORD"],
    }),
  );

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(
      [
        "",
        "❌ Invalid environment variables for @truckbuck/admin:",
        z.prettifyError(parsed.error),
        "",
        "Copy apps/admin/.env.example to apps/admin/.env.local (or run `pnpm setup:env`).",
        "",
      ].join("\n"),
    );
  }
  return parsed.data;
}
