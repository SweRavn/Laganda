// SPDX-License-Identifier: AGPL-3.0-only
// "Hjälp och support" and the clubs nearby (P3.42 part A) on the demo data:
// one tap from a phone's menu for a parent, a leader, an administrator, a
// child's own account and somebody without a club; the list with its steps;
// and Anna turns SVK's own place in it off and on again.
import { type Browser, expect, type Page, test } from "@playwright/test";

import { axe } from "./helpers.ts";
import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const NEARBY = `/clubs/${CLUBS.svk}/nearby`;
const PHONE = { width: 360, height: 740 };
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function as(
  browser: Browser,
  persona: { id: string; name: string },
  returnTo: string,
  options: { mfa?: boolean; phone?: boolean; javaScriptEnabled?: boolean } = {},
): Promise<Page> {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: "sv-SE",
    javaScriptEnabled: options.javaScriptEnabled ?? true,
    ...(options.phone ? { viewport: PHONE } : {}),
  });
  const page = await context.newPage();
  await loginAs(page, persona, { returnTo, mfa: options.mfa ?? false });
  return page;
}

// Not Erik: earlier files make him the administrator of a new club.
for (const [name, sees] of [
  ["johan", { write: 0, ask: 1 }],
  ["anna", { write: 1, ask: 1 }],
  ["oskar", { write: 0, ask: 1 }],
  ["operator", { write: 0, ask: 0 }],
] as const) {
  test(`${name} finds help and support with one tap in the phone's menu`, async ({ browser }) => {
    const page = await as(browser, PERSONAS[name], "/me/profile", { phone: true });
    await page.getByTestId("tab-more").click();
    await page.getByTestId("nav-help").click();
    await page.waitForURL(/\/support$/);
    await expect(page.getByRole("heading", { level: 1, name: "Hjälp och support" })).toBeVisible();
    await expect(page.getByTestId("help-support-help")).toBeVisible();
    await expect(page.getByTestId("help-support-write")).toHaveCount(sees.write);
    await expect(page.getByTestId("help-support-ask")).toHaveCount(sees.ask);
    await expect(
      page.getByTestId("help-support-clubs").getByRole("link", { name: "Hitta en förening" }),
    ).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await axe(page);
    await page.context().close();
  });
}

test("the way to the administrators, and a search in the help", async ({ browser }) => {
  const page = await as(browser, PERSONAS.johan, "/support");
  await page.getByTestId("help-support-ask").getByRole("link").first().click();
  await expect(page).toHaveURL(/\/clubs\/[^/]+#club-managers$/);
  await expect(page.locator("#club-managers")).toBeVisible();
  await page.goto("/support");
  await page.getByTestId("help-support-query").fill("närvaro");
  await page.getByTestId("help-support-query").press("Enter");
  await expect(page.getByTestId("search-page-help").getByRole("listitem")).not.toHaveCount(0);
  await page.context().close();
});

test("the clubs nearby, the nearest first, without a script", async ({ browser }) => {
  const page = await as(browser, PERSONAS.johan, NEARBY, {
    phone: true,
    javaScriptEnabled: false,
  });
  const list = page.getByTestId("nearby-list").getByRole("listitem");
  await expect(list.nth(0)).toContainText("Havsviks Volleybollklubb");
  await expect(list.nth(0)).toContainText("Under 10 km");
  await expect(list.nth(0).getByRole("link", { name: /^Webbplatsen/ })).toHaveAttribute(
    "href",
    "/c/havsviks-vk",
  );
  await expect(page.getByTestId("nearby-list")).toContainText("Bergby Volley");
  await expect(page.getByTestId("nearby-list")).toContainText("Sandbacka IF");
  // Switched off: not there, and nothing says so.
  expect(await page.content()).not.toContain("Tystvik");
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  const within = page.getByTestId("nearby-within");
  await within.getByRole("link", { name: "Inom 10 km" }).click();
  await expect(within.locator("[aria-current]")).toHaveText("Inom 10 km");
  await expect(page.getByTestId("nearby-list")).not.toContainText("Sandbacka IF");
  // No settings for a parent.
  await expect(page.getByTestId("nearby-settings-link")).toHaveCount(0);
  await page.context().close();
});

test("the club's page leads there, and an empty list says what to do", async ({ browser }) => {
  const page = await as(browser, PERSONAS.karin, `/clubs/${CLUBS.ikn}`);
  await page.getByTestId("club-nearby").getByRole("link").click();
  await expect(page.getByTestId("nearby-clubs")).toBeVisible();
  await expect(page.getByTestId("nearby-list")).toHaveCount(0);
  await page.getByTestId("nearby-within").getByRole("link", { name: "Inom 25 km" }).click();
  await page.getByTestId("nearby-empty").getByRole("link", { name: "Sök inom 100 km" }).click();
  await expect(page.getByTestId("nearby-within").locator("[aria-current]")).toHaveText(
    "Inom 100 km",
  );
  await axe(page);
  // Another activity with one tap.
  const activities = page.getByTestId("nearby-activities");
  await activities.getByRole("link", { name: "Fotboll" }).click();
  await expect(activities.locator("[aria-current]")).toHaveText("Fotboll");
  await page.context().close();
  // A chess club without groups that say what they do.
  const chess = await as(browser, PERSONAS.britt, `/clubs/${CLUBS.esk}/nearby`);
  await expect(chess.getByTestId("nearby-no-activity")).toBeVisible();
  await chess.context().close();
});

test("the club's own place in the list is turned off and on with one tap", async ({ browser }) => {
  const page = await as(browser, PERSONAS.anna, `/clubs/${CLUBS.svk}/settings`, {
    mfa: true,
  });
  const on = page.getByTestId("nearby-on");
  const off = page.getByTestId("nearby-off");
  await expect(on).toHaveAttribute("aria-pressed", "true");
  await off.click();
  await expect(off).toHaveAttribute("aria-pressed", "true");
  await on.click();
  await expect(on).toHaveAttribute("aria-pressed", "true");
  await axe(page);
  await page.context().close();
});
