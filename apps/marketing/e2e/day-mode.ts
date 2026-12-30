import { expect, type Page } from "@playwright/test";

import { colors } from "@truckbuck/ui/tokens";

/** The page is light (day mode only), whatever the device is set to. */
export async function expectDayMode(page: Page) {
  const [body, expected] = await page.evaluate((value) => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = value;
    document.body.append(probe);
    const wanted = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [getComputedStyle(document.body).backgroundColor, wanted];
  }, colors.background);
  expect(body, "page background").toBe(expected);
}
