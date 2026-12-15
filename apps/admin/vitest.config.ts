import { resolve } from "node:path";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Kept separate from vite.config.ts so tests never depend on a local .env file.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": resolve(import.meta.dirname, "src") },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    environment: "jsdom",
    // Whole-screen flows: a busy desktop needs longer than the 5 s default.
    testTimeout: 20_000,
    maxWorkers: 4,
    setupFiles: ["./src/test/setup.ts"],
    env: {
      VITE_APP_ENV: "test",
      VITE_SUPABASE_URL: "https://example.supabase.co",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      VITE_AUTH_PASSWORD: "true",
    },
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: ["src/test/**", "src/main.tsx"],
      reporter: ["text-summary", "lcov", "json-summary"],
    },
  },
});
