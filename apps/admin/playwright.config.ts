import { existsSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
const isCI = Boolean(process.env.CI);

// Local E2E credentials for the sandbox staff (see supabase/seed/ops_sandbox.sql).
const e2eEnv = new URL(".env.e2e.local", import.meta.url);
if (existsSync(e2eEnv)) process.loadEnvFile(e2eEnv);

export default defineConfig({
  testDir: "./e2e",
  // The phase flows share the sandbox account: run them one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "on-first-retry",
    // The BPO desktop the console is built for.
    viewport: { width: 1366, height: 768 },
    timezoneId: "Asia/Kolkata",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 } },
    },
  ],
  // Serves the production build from dist/ (turbo runs `build` first).
  webServer: {
    command: "pnpm preview",
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !isCI,
    timeout: 60_000,
  },
});
