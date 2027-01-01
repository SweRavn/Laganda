// SPDX-License-Identifier: AGPL-3.0-only
// The text editor in announcements (P3.28 part B, ADR 0088): Erik writes one
// to F2017 with a picture at the cursor; Mikael, a player's father, reads it;
// Karin, in another club, gets neither it nor its picture. Then Erik changes
// it where it stands, and deletes it. On a phone's width and without
// JavaScript too.
import { fileURLToPath } from "node:url";

import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const NEW = `/clubs/${CLUBS.svk}/announcements/new?groupId=${GROUPS.svkF2017}`;
const DRAWING = fileURLToPath(
  new URL("../../../docs/demodata/training/triangle-480.webp", import.meta.url),
);
const TITLE = `Hitta till hallen ${Date.now().toString(36)}`;
const LINE = /!\[Karta till hallen\]\(picture:[0-9a-f-]{36}\)/.source;
let notice = "";

const body = (page: Page) => {
  const root = page.getByTestId("editor-body");
  return {
    root,
    text: root.getByRole("textbox"),
    stored: root.locator("textarea"),
    ready: () => expect(root).toHaveAttribute("data-editor", "on"),
  };
};
const wide = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("an announcement is written with a picture at the cursor, and read by another member", async ({
  page,
  browser,
}) => {
  await loginAs(page, PERSONAS.erik, { returnTo: NEW });
  const composer = page.getByTestId("announcement-composer");
  await composer.getByLabel("Rubrik").fill(TITLE);
  const { text, stored, ready } = body(page);
  await ready();
  await text.click();
  await page.keyboard.type("Vi ses i **nya** hallen.\n- Ta med skor\n\nVälkomna!");
  await text.locator("p").first().click();
  await page.keyboard.press("End");
  await page.getByTestId("editor-body-picture").click();
  const dialog = page.getByTestId("editor-picture-dialog");
  await expect(dialog).toContainText("Fråga först om någon på bilden går att känna igen.");
  await dialog.getByTestId("editor-picture-file").setInputFiles(DRAWING);
  await dialog.getByTestId("editor-picture-alt").fill("Karta till hallen");
  await dialog.getByTestId("editor-picture-done").click();
  await expect(text.getByRole("img", { name: "Karta till hallen" })).toBeVisible();
  await expect(stored).toHaveValue(new RegExp(`hallen\\.\\n\\n${LINE}\\n\\n- Ta med skor`));
  // Only the board: no push or email from the test.
  await composer.locator('input[name="channel"][value="push"]').uncheck();
  await composer.getByTestId("send-announcement").click();
  await expect(page).toHaveURL(/\/announcements\/[0-9a-f-]{36}/);
  notice = new URL(page.url()).pathname;
  // Shown by itself when the worker has checked it.
  const picture = (at: Page) =>
    at.getByTestId("announcement-body").getByRole("img", { name: "Karta till hallen" });
  await expect(picture(page)).toBeVisible({ timeout: 45_000 });

  const reader = await browser.newPage();
  await loginAs(reader, PERSONAS.mikael, { returnTo: "/me/announcements" });
  const row = reader.getByTestId("announcement").filter({ hasText: TITLE });
  await expect(row).toContainText("Karta till hallen");
  await expect(row).not.toContainText("picture:");
  await row.getByRole("link", { name: TITLE }).click();
  await expect(picture(reader)).toBeVisible();
  await expect
    .poll(() => picture(reader).evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(reader.getByTestId("announcement-body").locator("strong")).toHaveText("nya");
  // Whoever only reads has no editor.
  await expect(reader.locator(".ca-editor")).toHaveCount(0);
  await reader.setViewportSize({ width: 360, height: 740 });
  expect(await wide(reader)).toBe(0);
  await reader.close();

  const stranger = await browser.newPage();
  await loginAs(stranger, PERSONAS.karin, { returnTo: "/" });
  expect((await stranger.goto(notice))?.status()).toBe(404);
  expect(await stranger.content()).not.toContain("announcement-pictures");
  await stranger.close();
});

test("it is changed where it stands, and the picture stays", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: notice });
  await page.getByText("Ändra", { exact: true }).click();
  const { root, text, stored, ready } = body(page);
  // Not fetched before the field is used.
  await expect(root).toHaveAttribute("data-editor", "plain");
  await stored.click();
  await ready();
  await expect(text.getByRole("img", { name: "Karta till hallen" })).toBeVisible();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Kom i tid.");
  await expect(stored).toHaveValue(new RegExp(`${LINE}[\\s\\S]*Välkomna! Kom i tid\\.$`));
  await page.getByTestId("save-announcement").click();
  const read = page.getByTestId("announcement-body");
  await expect(read).toContainText("Kom i tid.");
  await expect(read.getByRole("img", { name: "Karta till hallen" })).toBeVisible();
  await page.getByTestId("delete-announcement").getByRole("button").click();
  await expect(page).toHaveURL(/\/announcements(\?|$)/);
  expect((await page.goto(notice))?.status()).toBe(404);
});

test("the form fits a phone, with every tool to reach", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await loginAs(page, PERSONAS.erik, { returnTo: NEW });
  const { root, ready } = body(page);
  await ready();
  expect(await wide(page)).toBe(0);
  const edge = (await root.boundingBox())!;
  for (const button of await root.locator("button[data-tool]").all()) {
    const box = (await button.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(edge.x + edge.width + 1);
  }
});

test("without JavaScript the field is written in as it is", async ({ browser, page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: "/" });
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: "sv-SE",
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  });
  const plain = await context.newPage();
  await plain.goto(NEW);
  await plain.locator('[name="title"]').fill(`${TITLE} utan skript`);
  await plain.locator('textarea[name="body"]').fill("Ingen **träning**.");
  await plain.locator('input[name="channel"][value="push"]').uncheck();
  await plain.getByTestId("draft-announcement").click();
  await expect(plain.getByTestId("announcement-body").locator("strong")).toHaveText("träning");
  await plain.getByTestId("delete-announcement").getByRole("button").click();
  await context.close();
});
