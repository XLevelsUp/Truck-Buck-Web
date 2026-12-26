#!/usr/bin/env bash
# Builds the Ops Console with the live (staging) env and deploys it to the
# Vercel project truck-buck-ops as a prebuilt static site.
# Needed until the Vercel project's Root Directory is set to apps/admin and
# Git is connected (see docs/staging.md). Run from the repo root (Git Bash):
#   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_... bash scripts/deploy-ops-console.sh
set -euo pipefail
cd "$(dirname "$0")/../apps/admin"

: "${VITE_SUPABASE_URL:=https://piomhjqpszgovxsqpuyo.supabase.co}"
: "${VITE_SUPABASE_PUBLISHABLE_KEY:?Set VITE_SUPABASE_PUBLISHABLE_KEY (the publishable key, never the secret key)}"

rm -rf dist .vercel/output
VITE_APP_ENV=staging VITE_AUTH_PASSWORD=false VITE_AUTH_EMAIL_OTP=false VITE_STAFF_GOOGLE_DOMAIN= \
  VITE_SUPABASE_URL="$VITE_SUPABASE_URL" VITE_SUPABASE_PUBLISHABLE_KEY="$VITE_SUPABASE_PUBLISHABLE_KEY" \
  npx vite build

# Vercel Build Output API v3: static files + SPA fallback + the headers from vercel.json.
mkdir -p .vercel/output/static
cp -r dist/. .vercel/output/static/
node -e '
const fs = require("fs");
const v = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
const sec = Object.fromEntries(v.headers[0].headers.map((h) => [h.key, h.value]));
fs.writeFileSync(".vercel/output/config.json", JSON.stringify({ version: 3, routes: [
  { src: "/assets/(.*)", headers: { "Cache-Control": "public, max-age=31536000, immutable", ...sec }, continue: true },
  { src: "/(.*)", headers: sec, continue: true },
  { handle: "filesystem" },
  { src: "/(.*)", dest: "/index.html", headers: { "Cache-Control": "no-cache" } },
] }, null, 2));'

npx vercel deploy --prebuilt --prod --yes --scope xlevelsup
