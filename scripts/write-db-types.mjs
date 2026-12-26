#!/usr/bin/env node
// Writes packages/types/src/database.ts from a saved `generate_typescript_types`
// result ({"types": "..."}), keeping the file header.
//   node scripts/write-db-types.mjs <path-to-saved-result>
import { readFileSync, writeFileSync } from "node:fs";

const target = new URL("../packages/types/src/database.ts", import.meta.url);
const raw = readFileSync(process.argv[2], "utf8");
const { types } = JSON.parse(raw.slice(raw.indexOf("{")));
const header = readFileSync(target, "utf8").split("\n").slice(0, 5).join("\n");
writeFileSync(target, `${header}\n${types}`);
console.log(`database.ts: ${types.length} characters`);
