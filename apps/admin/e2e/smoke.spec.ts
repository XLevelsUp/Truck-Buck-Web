import { expect, test } from "@playwright/test";

// No backend needed: these run in CI against any Supabase URL.

test("redirects a signed-out visitor to sign-in", async ({ page }) => {
  await page.goto("/leads");
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("heading", { name: "Sign in to Truck Buck Ops Console" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
});

test("deep links survive a full reload (SPA fallback)", async ({ page }) => {
  await page.goto("/audit");
  await expect(
    page.getByRole("heading", { name: "Sign in to Truck Buck Ops Console" }),
  ).toBeVisible();
});

test("never ships a secret Supabase key in the bundle", async ({ page }) => {
  const scripts: string[] = [];
  page.on("response", async (response) => {
    if (response.url().endsWith(".js")) scripts.push(await response.text());
  });
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  expect(scripts.length).toBeGreaterThan(0);
  for (const source of scripts) {
    // A secret key literal (the env check only mentions the prefix).
    expect(source).not.toMatch(/sb_secret_[A-Za-z0-9_-]{16,}/);
    // No JWT with the service_role claim.
    for (const [jwt] of source.matchAll(/eyJ[\w-]+\.([\w-]+)\.[\w-]+/g)) {
      const payload = Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8");
      expect(payload).not.toContain("service_role");
    }
  }
});
