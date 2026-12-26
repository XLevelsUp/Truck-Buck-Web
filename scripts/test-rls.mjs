#!/usr/bin/env node
/**
 * Runs the RLS test files in supabase/tests/rls against a Postgres database.
 * Each file wraps itself in BEGIN ... ROLLBACK and aborts on the first failed
 * assertion, so the database is left unchanged either way.
 *
 *   SUPABASE_DB_URL=postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres \
 *     pnpm test:rls
 *
 * Use a direct (session) connection, not the transaction pooler: the tests
 * switch roles with SET LOCAL ROLE. Never run against a database whose
 * migration owner you do not control.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import postgres from "postgres";

const url = process.env.SUPABASE_DB_URL;
if (!url) {
  console.error("SUPABASE_DB_URL is not set. See the header of scripts/test-rls.mjs.");
  process.exit(1);
}

const dir = new URL("../supabase/tests/rls/", import.meta.url);
const files = readdirSync(dir)
  .filter((name) => name.endsWith(".sql"))
  .sort();

const sql = postgres(url, { max: 1, onnotice: () => {}, prepare: false });
let failed = 0;

for (const name of files) {
  const started = performance.now();
  try {
    await sql.unsafe(
      readFileSync(join(dir.pathname.replace(/^\/([A-Za-z]:)/, "$1"), name), "utf8"),
    );
    console.log(`  ok   ${name} (${Math.round(performance.now() - started)} ms)`);
  } catch (error) {
    failed += 1;
    console.error(
      `  FAIL ${name}\n       ${error instanceof Error ? error.message : String(error)}`,
    );
    await sql.unsafe("rollback").catch(() => {});
  }
}

await sql.end();
console.log(`\n${files.length - failed}/${files.length} RLS test files passed.`);
process.exit(failed === 0 ? 0 : 1);
