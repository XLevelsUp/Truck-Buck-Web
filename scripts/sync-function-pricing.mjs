#!/usr/bin/env node
/**
 * Copies the fare engine (packages/pricing) into supabase/functions/_shared/pricing
 * so the fare-quote Edge Function (Deno) prices trips with exactly the code the
 * website uses. Deno needs explicit .ts extensions and npm: specifiers, so the
 * imports are rewritten; nothing else changes.
 *
 *   node scripts/sync-function-pricing.mjs          write the copies
 *   node scripts/sync-function-pricing.mjs --check  fail if they are stale (CI, pricing tests)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const ZOD = "npm:zod@4.6.7";
const FILES = ["price-quote.ts", "rate-card.ts", "lane-rate.ts"];
const HEADER =
  "// GENERATED from packages/pricing/src by scripts/sync-function-pricing.mjs. Do not edit.\n";

export function renderShared() {
  return Object.fromEntries(
    FILES.map((name) => {
      const source = readFileSync(`${root}packages/pricing/src/${name}`, "utf8");
      const out = source
        .replace(/from "\.\/([a-z-]+)";/g, 'from "./$1.ts";')
        .replace(/from "zod";/g, `from "${ZOD}";`);
      return [`${root}supabase/functions/_shared/pricing/${name}`, HEADER + out];
    }),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes("--check");
  let stale = 0;
  for (const [path, content] of Object.entries(renderShared())) {
    let current = "";
    try {
      current = readFileSync(path, "utf8");
    } catch {
      /* missing */
    }
    if (current === content) continue;
    if (check) {
      console.error(`stale: ${path}`);
      stale += 1;
    } else {
      writeFileSync(path, content);
      console.log(`wrote ${path}`);
    }
  }
  if (stale) {
    console.error("Run: node scripts/sync-function-pricing.mjs");
    process.exit(1);
  }
}
