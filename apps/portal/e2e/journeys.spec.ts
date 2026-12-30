import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/** The in-memory backend's code. It forgets everything on reload, so move by links. */
const OTP = "123456";
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** No accessibility faults and no sideways scrolling on this screen. */
async function checkScreen(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
  const tooWide = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= width) return [];
    return [...document.querySelectorAll("body *")]
      .filter((el) => el.getBoundingClientRect().right > width + 0.5)
      .map((el) => `${el.tagName} "${el.textContent.trim().slice(0, 40)}"`);
  });
  expect(tooWide, "sideways scrolling").toEqual([]);
}

async function signIn(page: Page, start: string) {
  await page.goto(start);
  await page.getByLabel(/Mobile number/).fill("98000 00001");
  await checkScreen(page);
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel(/6-digit code/).fill(OTP);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page.getByRole("heading", { name: "Welcome to Truck Buck" })).toBeVisible();
}

test("a shipper signs up from a website rate, books, and cancels", async ({ page }) => {
  await signIn(page, "/book?from=coimbatore&to=chennai&truck=truck-22ft");
  await page.getByLabel(/Your name/).fill("Asha Kumar");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel(/Company or trading name/).fill("Asha Textiles");
  await page.getByLabel(/^City/).click();
  await page.getByRole("dialog").getByRole("button", { name: "Coimbatore" }).click();
  await checkScreen(page);
  await page.getByRole("button", { name: "Save and continue" }).click();

  await expect(page.getByRole("heading", { name: "Book a truck" })).toBeVisible();
  await expect(page.getByLabel(/Pickup city/)).toHaveValue("Coimbatore");
  await expect(page.getByTestId("price")).toContainText("Sample price");
  await page.getByLabel(/Pickup address/).fill("12 Mill Road, Peelamedu");
  await page.getByLabel(/Drop address/).fill("4 Depot Street, Guindy");
  await page.getByLabel(/What are you sending/).fill("Cotton bales");
  await page.getByLabel(/Weight/).fill("3.5");
  await checkScreen(page);
  await page.getByRole("button", { name: "Request booking" }).click();

  await expect(page.getByText(/Request sent\. Booking TB-BK-/)).toBeVisible();
  await expect(page.getByText("Waiting for your agent")).toBeVisible();
  await checkScreen(page);
  await page.getByRole("button", { name: "Cancel this request" }).click();
  await page.getByLabel(/Why are you cancelling/).fill("Plans changed");
  await page.getByRole("button", { name: "Cancel booking" }).click();
  await expect(page.getByRole("heading", { name: "Cancelled" })).toBeVisible();

  // A problem with the site itself goes to the pilot team.
  await page.getByRole("link", { name: "Help, or report a problem" }).click();
  await page.getByLabel("What went wrong?").fill("The price took a long time to show");
  await checkScreen(page);
  await page.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByText("Thank you, we have your report.")).toBeVisible();
});

test("a truck owner registers and sees loads, but cannot accept one yet", async ({ page }) => {
  await signIn(page, "/book");
  await page.getByLabel(/Your name/).fill("Ravi Kumar");
  await page.getByRole("radio", { name: "Find loads for my truck" }).check();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { name: "Find loads for your trucks" })).toBeVisible();
  await page.getByLabel(/Company or trading name/).fill("Ravi Transport");
  await page.getByLabel(/Owner's name/).fill("Ravi Kumar");
  await page.getByLabel(/^PAN/).fill("ABCDE1234F");
  await page.getByLabel(/^Home city/).click();
  await page.getByRole("dialog").getByRole("button", { name: "Coimbatore" }).click();
  await page.getByRole("checkbox", { name: "Truck 22 ft" }).check();
  await page.getByLabel("Route 1 from").click();
  await page.getByRole("dialog").getByRole("button", { name: "Coimbatore" }).click();
  await checkScreen(page);
  await page.getByRole("button", { name: "Register and continue" }).click();

  await expect(page.getByRole("button", { name: "Send papers for checking" })).toBeDisabled();
  await checkScreen(page);
  await page.getByRole("link", { name: "Find loads" }).first().click();
  const load = page.getByRole("region", { name: "Load Coimbatore → Chennai" });
  await expect(load.getByRole("button", { name: "Accept load" })).toBeDisabled();
  await checkScreen(page);
});

test("signed-out visitors only ever get the sign-in page", async ({ page }) => {
  for (const path of ["/bookings", "/payments", "/team", "/loads", "/earnings", "/nowhere"]) {
    await page.goto(path);
    await expect(page.getByLabel(/Mobile number/), path).toBeVisible();
  }
});

test("the help page opens without signing in and reads well", async ({ page }) => {
  await page.goto("/help");
  await page.getByText("Find and accept a load").click();
  await expect(page.getByText("Yes, take the load")).toBeVisible();
  await checkScreen(page);
});

test("the app and alerts page opens and reads well", async ({ page }) => {
  await page.goto("/app");
  await expect(page.getByText("Sign in to turn on alerts.")).toBeVisible();
  await checkScreen(page);
});
