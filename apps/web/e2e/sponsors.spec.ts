// SPDX-License-Identifier: AGPL-3.0-only
// Sponsors (P3.12) on the demo data: Anna adds one with an agreement and it is
// on the club's page and the public one until she ends the agreement; Erik sees
// F2017's baker, Oskar (14) none, nor Anna while she views as Oskar; nothing is
// asked of a sponsor's site; Sara marks an instalment as invoiced, and undoes it.
import { type Browser, expect, type Page, test } from "@playwright/test";

import { axe, tap } from "./helpers.ts";
import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const CLUB = `/clubs/${CLUBS.svk}`;
const REGISTER = `${CLUB}/sponsors`;
const NAME = "Provsponsorn";

async function as(
  browser: Browser,
  persona: { id: string; name: string },
  returnTo: string,
): Promise<Page> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: "sv-SE" });
  const page = await context.newPage();
  await loginAs(page, persona, { returnTo });
  return page;
}
/** The names of the sponsors on the page, in order, once it is whole. */
async function names(page: Page): Promise<string[]> {
  // Below the sponsors: when it is there, so are they, or there are none.
  await expect(page.getByRole("contentinfo")).toBeVisible();
  return page
    .getByTestId(/^(public-)?sponsor$/)
    .evaluateAll((items) => items.map((i) => i.querySelector("img")?.alt ?? i.textContent.trim()));
}
/** The same with the page read again: it waits 0.4 s for its sponsors, and then goes on without. */
async function namesAgain(page: Page): Promise<string[]> {
  const found = await names(page);
  if (found.length > 0) return found;
  await page.reload();
  return names(page);
}
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test("a new sponsor is on the pages the agreement says, until it ends", async ({ browser }) => {
  const page = await as(browser, PERSONAS.anna, REGISTER);
  await expect(page.getByTestId("sponsors-no-numbers")).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);

  await page.getByTestId("sponsor-name").fill(NAME);
  await page.getByTestId("sponsor-business").selectOption("shop");
  await page.getByTestId("sponsor-create").click();
  await expect(page.getByTestId("sponsor-page")).toBeVisible();
  const sponsorPath = new URL(page.url()).pathname;

  await page.getByTestId("agreement-new").click();
  await expect(page.getByTestId("agreement-page")).toBeVisible();
  await page.locator('[name="startsOn"]').fill(day(-1));
  await page.getByTestId("agreement-ends").fill(day(300));
  await page.getByTestId("agreement-amount").fill("1 500");
  // The preview has the placements that are chosen, before anything is saved.
  const preview = page.getByText("Så här syns det").locator("..");
  for (const placement of ["public_page", "app_club"]) {
    await page.getByTestId(`placement-${placement}`).check();
  }
  await expect(preview.getByText(NAME).filter({ visible: true })).toHaveCount(3);
  await page.getByTestId("placement-app_club").uncheck();
  await expect(preview.getByText(NAME).filter({ visible: true })).toHaveCount(1);
  await page.getByTestId("placement-app_club").check();
  expect((await axe(page)).violations).toEqual([]);
  await page.getByTestId("agreement-activate").click();
  await page.waitForURL((url) => url.pathname === sponsorPath);
  await expect(page.getByTestId("agreement")).toHaveCount(1);

  await page.goto(CLUB);
  await expect.poll(() => namesAgain(page)).toContain(NAME);
  await page.goto("/c/strandvikens-vk");
  await expect.poll(() => namesAgain(page)).toContain(NAME);

  await page.goto(sponsorPath);
  await page.getByTestId("agreement-edit").click();
  await tap(page, "agreement-status-change");
  await page.goto(CLUB);
  await expect.poll(() => names(page)).not.toContain(NAME);
  await page.goto("/c/strandvikens-vk");
  await expect.poll(() => names(page)).not.toContain(NAME);
  await page.goto(sponsorPath);
  await tap(page, "sponsor-archive");
  await page.context().close();
});

test("adults see a team's sponsors, last and quietly; a child none", async ({ browser }) => {
  const erik = await as(browser, PERSONAS.erik, "/");
  const asked = new Set<string>();
  erik.on("request", (r) => asked.add(new URL(r.url()).hostname));
  await erik.goto(`/groups/${GROUPS.svkF2017}`);
  await expect.poll(() => namesAgain(erik)).toEqual(["Strandvikens Bygg", "Bageri Hamnen"]);
  const row = erik.getByTestId("sponsors");
  await row.scrollIntoViewIfNeeded();
  const logos = row.locator("img");
  await expect(logos).toHaveCount(2);
  for (const logo of await logos.all()) {
    await expect
      .poll(() => logo.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0))
      .toBe(true);
    // Its room is in the page, and it waits for everything else.
    expect(Number(await logo.getAttribute("width"))).toBeGreaterThan(0);
    expect(Number(await logo.getAttribute("height"))).toBeGreaterThan(0);
    await expect(logo).toHaveAttribute("fetchpriority", "low");
    await expect(logo).toHaveAttribute("loading", "lazy");
  }
  const link = row.getByRole("link").first();
  await expect(link).toHaveAttribute("href", "https://strandvikensbygg.example");
  await expect(link).toHaveAttribute("rel", "sponsored noopener noreferrer");
  await expect(link).not.toHaveAttribute("ping");
  expect([...asked].filter((host) => host.endsWith(".example"))).toEqual([]);
  // The gambling company is for adults on the club's page only.
  await erik.goto(CLUB);
  await expect.poll(() => namesAgain(erik)).toEqual(["Strandvikens Bygg", "Lyckosjuan Spel"]);
  await erik.goto("/c/strandvikens-vk");
  await expect.poll(() => namesAgain(erik)).toEqual(["Strandvikens Bygg", "Bageri Hamnen"]);
  await erik.context().close();

  const oskar = await as(browser, PERSONAS.oskar, "/");
  await oskar.goto(CLUB);
  await expect.poll(() => names(oskar)).toEqual([]);
  await expect(oskar.getByTestId("sponsors")).toHaveCount(0);
  await oskar.context().close();
});

test("an adult who views as a child is shown what the child is", async ({ browser }) => {
  const page = await as(browser, PERSONAS.anna, CLUB);
  await expect.poll(() => namesAgain(page)).not.toEqual([]);
  const oskar = page.getByRole("menuitem", { name: PERSONAS.oskar.name }).first();
  await expect(async () => {
    if (!(await oskar.isVisible())) await page.getByTestId("viewing-as").click();
    await expect(oskar).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await Promise.all([page.waitForEvent("framenavigated"), oskar.click()]);
  await expect(page.getByTestId("viewing-as-banner")).toContainText(PERSONAS.oskar.name);
  await page.goto(CLUB);
  await expect.poll(() => names(page)).toEqual([]);
  await page.context().close();
});

test("the treasurer marks what is invoiced; whoever keeps the sponsors only reads it", async ({
  browser,
}) => {
  const sara = await as(browser, PERSONAS.sara, `${REGISTER}/invoicing`);
  const rows = sara.getByTestId("instalment");
  const before = await rows.count();
  await expect(rows.first()).toContainText("Strandvikens Bygg");
  const first = rows.first().getByTestId("instalment-handled");
  // "Fakturerat: Strandvikens Bygg, 25 dec. 2026": the same one is undone.
  const which = (await first.getAttribute("aria-label"))!.split(": ")[1]!;
  await first.click();
  await expect(rows).toHaveCount(before - 1);
  await sara.goto(`${REGISTER}/invoicing?handled=1`);
  const undo = sara.getByRole("button", { name: which });
  await undo.click();
  await expect(undo).toHaveCount(0);
  await sara.goto(`${REGISTER}/invoicing`);
  await expect(rows).toHaveCount(before);
  await sara.context().close();

  const anna = await as(browser, PERSONAS.anna, `${REGISTER}/invoicing`);
  await expect(anna.getByTestId("instalment")).toHaveCount(before);
  await expect(anna.getByTestId("instalment-handled")).toHaveCount(0);
  await anna.context().close();
});
