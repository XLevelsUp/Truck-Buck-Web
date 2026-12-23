import { defineConfig, devices } from "@playwright/test";

const PORT = 4175;
const isCI = Boolean(process.env.CI);
// Locally, set PLAYWRIGHT_CHANNEL=msedge (or chrome) to use an installed browser.
const channel = process.env.PLAYWRIGHT_CHANNEL;

/**
 * The portal's main journeys in a real browser, on a phone and a desktop. They
 * run on the in-memory backend (development only), so they need no Supabase
 * project, SMS or password; the database rules have their own tests in
 * supabase/tests/rls.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  workers: 2,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "on-first-retry",
    timezoneId: "Asia/Kolkata",
    ...(channel ? { channel } : {}),
  },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 360, height: 740 } } },
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: `pnpm exec vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      VITE_APP_ENV: "development",
      VITE_PORTAL_FAKE: "true",
      VITE_SUPABASE_URL: "https://example.supabase.co",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_e2e",
      VITE_TURNSTILE_SITE_KEY: "",
      VITE_SUPPORT_PHONE: "+914400000000",
      VITE_WHATSAPP_NUMBER: "+914400000000",
    },
  },
});
