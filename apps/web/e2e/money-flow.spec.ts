// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes (D.2) on the demo data: Erik (a parent) sees
// last year's picture with the board's comment; Oskar (14) one sentence, as his
// club has not begun to show it; Sara looks at the shared costs
// divided by hours before she uses it, limits the page to the board and sees
// the sentence the members get; everything is as it was at the end.
import { type Browser, expect, type Page, test } from "@playwright/test";

import { axe } from "./helpers.ts";
import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const MONEY = `/clubs/${CLUBS.svk}/money`;
const SETTINGS = `${MONEY}/settings`;
const LIMITED = "Föreningen har valt att inte visa de här siffrorna för medlemmarna.";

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
const words = (page: Page) => page.getByTestId("money-words").allInnerTexts();

test("a member sees the picture with a table and the comment, and a child in a new club one sentence", async ({
  browser,
}) => {
  const erik = await as(browser, PERSONAS.erik, `/clubs/${CLUBS.svk}`);
  await erik.getByTestId("club-money").getByRole("link").click();
  await expect(erik.getByTestId("money-picture")).toBeVisible();
  await expect(erik.getByTestId("money-comment")).toContainText("seniorlag");
  await expect(erik.getByTestId("money-board")).toHaveCount(0);
  await erik.getByTestId("money-table").locator("summary").click();
  await expect(erik.getByRole("rowheader", { name: "Hela föreningen" })).toBeVisible();
  await axe(erik);
  const seen = await words(erik);
  expect(seen.length).toBeGreaterThan(2);
  await erik.getByTestId("money-undivided").click();
  await expect(erik.getByTestId("money-sharing")).toContainText("utan att de gemensamma");
  expect(await words(erik)).not.toEqual(seen);
  await erik.context().close();

  const oskar = await as(browser, PERSONAS.oskar, `/clubs/${CLUBS.ikn}/money`);
  await expect(oskar.getByTestId("money-quiet")).toHaveText(
    "Siffrorna visas inte för medlemmarna än.",
  );
  await oskar.goto(`/clubs/${CLUBS.ikn}/money/settings`);
  await expect(oskar.getByTestId("money-settings-page")).toHaveCount(0);
  await oskar.context().close();
});

test("the treasurer looks before she divides another way, and can show the board only", async ({
  browser,
}) => {
  const sara = await as(browser, PERSONAS.sara, SETTINGS);
  await expect(sara.getByTestId("money-sharing-now")).toBeVisible();
  await expect(sara.getByTestId("money-members-sentence")).toHaveText(LIMITED);
  await axe(sara);
  const before = await words(sara);
  await sara.getByTestId("money-sharing-hours").click();
  await expect(sara.getByTestId("money-sharing-use")).toBeVisible();
  expect(await words(sara)).not.toEqual(before);
  // Looking saved nothing.
  await sara.goto(SETTINGS);
  await expect(sara.getByTestId("money-sharing-now")).toBeVisible();
  expect(await words(sara)).toEqual(before);
  await sara.getByTestId("money-sharing-shares").click();
  await sara.getByTestId("money-shares").getByRole("spinbutton").first().fill("3");
  await sara.getByTestId("money-shares-try").click();
  await expect(sara).toHaveURL(/share\./);
  await sara.getByTestId("money-sharing-use").click();
  await expect(sara.getByTestId("money-sharing-now")).toBeVisible();
  await sara.getByTestId("money-sharing-members").click();
  await sara.getByTestId("money-sharing-use").click();
  await expect(sara.getByTestId("money-sharing-now")).toBeVisible();
  expect(await words(sara)).toEqual(before);

  await sara.getByTestId("money-audience-board").click();
  await expect(sara.getByTestId("money-audience-board")).toHaveAttribute("aria-pressed", "true");
  const erik = await as(browser, PERSONAS.erik, MONEY);
  await expect(erik.getByTestId("money-quiet")).toHaveText(LIMITED);
  await expect(erik.getByTestId("money-picture")).toHaveCount(0);
  await axe(erik);
  await sara.getByTestId("money-audience-members").click();
  await expect(sara.getByTestId("money-audience-members")).toHaveAttribute("aria-pressed", "true");
  await erik.reload();
  await expect(erik.getByTestId("money-picture")).toBeVisible();
  await erik.context().close();
  await sara.context().close();
});
