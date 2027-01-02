// SPDX-License-Identifier: AGPL-3.0-only
// The text editor in documents, minutes, the text about the club and letters
// (P3.28 part C, ADR 0088). Karin drafts a policy with a settings marker and a
// picture, changes around them and takes it away; she puts a picture in the
// board's minutes, which Peter reads and Mikael, in another club, does not.
// Sara writes in the welcome letter, whose placeholder is one unit and which
// can have no picture, and sets it back. Anna puts a picture of a published
// post in the text about the club. At a phone's width and without JavaScript too.
import { fileURLToPath } from "node:url";

import { expect, type Locator, type Page, test } from "@playwright/test";

import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const GOVERNING = `/clubs/${CLUBS.ikn}/governing`;
const DRAWING = fileURLToPath(
  new URL("../../../docs/demodata/training/triangle-480.webp", import.meta.url),
);
const NAME = `Policy ${Date.now().toString(36)}`;
const MARKER = "{{setting former_member_retention_months = 24}}";
const PICTURE = /!\[Skiss\]\(picture:[0-9a-f-]{36}\)/.source;

const editor = (root: Locator) => ({
  root,
  text: root.getByRole("textbox"),
  stored: root.locator("textarea"),
  ready: () => expect(root).toHaveAttribute("data-editor", "on"),
});
/** Puts a text back, past the editor: it reads the field again. */
const putBack = (field: Locator, text: string) =>
  field.evaluate((element: HTMLTextAreaElement, value) => {
    element.value = value;
    element.dispatchEvent(new Event("input", { bubbles: true }));
  }, text);
const wide = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function addPicture(page: Page, name: string, rule: string): Promise<void> {
  await page.getByTestId(`editor-${name}-picture`).click();
  const dialog = page.getByTestId("editor-picture-dialog");
  await expect(dialog).toContainText(rule);
  await dialog.getByTestId("editor-picture-file").setInputFiles(DRAWING);
  await dialog.getByTestId("editor-picture-alt").fill("Skiss");
  await dialog.getByTestId("editor-picture-done").click();
}

test("a document keeps its marker and its picture when the text around them is changed", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.karin, { returnTo: GOVERNING });
  const series = page.getByTestId("series").filter({ hasText: "Stadgar" }).first();
  await series.getByText("Nytt dokument", { exact: true }).click();
  const form = series.getByTestId("new-governing");
  await form.getByLabel("Namn").fill(NAME);
  const fresh = editor(form.getByTestId("editor-body"));
  // Not fetched before the field is used.
  await expect(fresh.root).toHaveAttribute("data-editor", "plain");
  await fresh.stored.click();
  await fresh.ready();
  await page.keyboard.type(`## Gallring\nUppgifter sparas i ${MARKER} månader.`);
  // Written by hand, it is a unit at once.
  await expect(fresh.text.locator("[data-setting]")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await addPicture(page, "body", "en antagen version behåller sina bilder");
  await expect(fresh.text.getByRole("img", { name: "Skiss" })).toBeVisible();
  const text = new RegExp(
    `^## Gallring\\n\\nUppgifter sparas i ${MARKER.replace(/[{}]/g, "\\$&")} månader\\.\\n\\n${PICTURE}$`,
  );
  await expect(fresh.stored).toHaveValue(text);
  const written = await fresh.stored.inputValue();
  await form.getByRole("button", { name: "Skapa utkast" }).click();
  await expect(page).toHaveURL(/\/governing\/[0-9a-f-]{36}/);
  const shown = page.getByTestId("draft-preview");
  await expect(shown.locator("[data-setting]")).toHaveText("24");
  await expect(shown.getByRole("img", { name: "Skiss" })).toBeVisible({ timeout: 45_000 });

  // Saved as it is, it is the same to the byte.
  const draft = editor(page.getByTestId("draft-editor").getByTestId("editor-body"));
  await draft.ready();
  await expect(draft.stored).toHaveValue(written);
  const save = page.getByRole("button", { name: "Spara utkast" });
  await save.click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await page.reload();
  await expect(draft.stored).toHaveValue(written);

  // One key takes the whole marker; nothing of it is left to be half.
  await draft.ready();
  const marker = draft.text.locator("[data-setting]");
  await draft.text.getByText("månader").click();
  await page.keyboard.press("Home");
  for (let n = 0; n < "Uppgifter sparas i ".length + 1; n++)
    await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Backspace");
  await expect(marker).toHaveCount(0);
  await expect(draft.stored).toHaveValue(/sparas i {1,2}månader/);
  await page.keyboard.press("Control+Z");
  await expect(marker).toHaveCount(1);
  await expect(draft.stored).toHaveValue(written);
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("End");
  await page.keyboard.type(" av uppgifter");
  await save.click();
  await expect(shown.getByRole("heading", { name: "Gallring av uppgifter" })).toBeVisible();
  await expect(shown.locator("[data-setting]")).toHaveText("24");
  await expect(shown.getByRole("img", { name: "Skiss" })).toBeVisible();

  // On a phone.
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await wide(page)).toBe(0);
  const edge = (await draft.root.boundingBox())!;
  for (const button of await draft.root.locator("button[data-tool]").all()) {
    const box = (await button.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(edge.x + edge.width + 1);
  }
  await page.getByTestId("delete").getByRole("button").click();
  await expect(page).toHaveURL(/\/governing(\?|$)/);
});

test("without JavaScript the document's text is written as it is", async ({ browser, page }) => {
  await loginAs(page, PERSONAS.karin, { returnTo: "/" });
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: "sv-SE",
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  });
  const plain = await context.newPage();
  await plain.goto(GOVERNING);
  const series = plain.getByTestId("series").filter({ hasText: "Stadgar" }).first();
  await series.getByText("Nytt dokument", { exact: true }).click();
  const form = series.getByTestId("new-governing");
  await form.getByLabel("Namn").fill(`${NAME} utan skript`);
  await form.locator('textarea[name="body"]').fill(`# Kort\n\nI ${MARKER} månader.`);
  await form.getByRole("button", { name: "Skapa utkast" }).click();
  const shown = plain.getByTestId("draft-preview");
  await expect(shown.locator("[data-setting]")).toHaveText("24");
  await expect(plain.locator('textarea[name="body"]')).toHaveValue(
    `# Kort\n\nI ${MARKER} månader.`,
  );
  await plain.getByTestId("delete").getByRole("button").click();
  await expect(plain).toHaveURL(/\/governing(\?|$)/);
  await context.close();
});

test("minutes have a picture, for those who may read them", async ({ page, browser }) => {
  // Last week's meeting of the board, which Peter is on.
  const reader = await browser.newPage();
  const board = "0199a000-0000-7000-8002-000000000008";
  await loginAs(reader, PERSONAS.peter, { returnTo: `/groups/${board}/activities?week=-1` });
  const meeting = reader
    .getByTestId("group-calendar")
    .getByTestId("agenda-item")
    .filter({ hasText: "Styrelsemöte" })
    .locator('a[href^="/activities/"]')
    .first();
  const agenda = `${new URL((await meeting.getAttribute("href"))!, reader.url()).pathname}/agenda`;

  await loginAs(page, PERSONAS.karin, { returnTo: agenda });
  const items = page.getByTestId("agenda-editor").getByTestId("agenda-item");
  const count = await items.count();
  const added = items.last();
  await added.getByLabel("Rubrik", { exact: true }).fill(NAME);
  const minutes = editor(added.getByTestId(/^editor-item\.\d+\.minutes$/));
  await minutes.stored.click();
  await minutes.ready();
  await page.keyboard.type("Vi tittade på **skissen**.");
  await page.keyboard.press("Enter");
  await addPicture(page, `item.${count - 1}.minutes`, "Alla som får läsa protokollet ser bilden.");
  await expect(minutes.stored).toHaveValue(new RegExp(`\\*\\*skissen\\*\\*\\.\\n\\n${PICTURE}$`));
  await page.getByTestId("save-agenda").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(items).toHaveCount(count + 1);

  const picture = reader.getByTestId("agenda").getByRole("img", { name: "Skiss" });
  await reader.goto(agenda);
  await expect(picture).toBeVisible({ timeout: 45_000 });
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(reader.locator(".ca-editor")).toHaveCount(0);
  await reader.setViewportSize({ width: 360, height: 740 });
  expect(await wide(reader)).toBe(0);
  await reader.close();

  const stranger = await browser.newPage();
  await loginAs(stranger, PERSONAS.mikael, { returnTo: "/" });
  expect((await stranger.goto(agenda))?.status()).toBe(404);
  expect(await stranger.content()).not.toContain("document-pictures");
  await stranger.close();

  // The demo stays as seeded.
  const mine = items.nth(count - 1);
  await mine.locator(`input[name="item.${count - 1}.remove"]`).check();
  await page.getByTestId("save-agenda").click();
  await expect(items).toHaveCount(count);
});

test("a letter's placeholder is one unit, and the letter has no pictures", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/automations` });
  await page
    .getByTestId("automation")
    .filter({ hasText: "När en ny medlem går med" })
    .first()
    .getByTestId("automation-sentence")
    .click();
  const param = page.getByTestId("param-text");
  const letter = editor(param.getByTestId("editor-param.text.sv"));
  const before = await letter.stored.inputValue();
  await letter.stored.click();
  await letter.ready();
  await expect(letter.stored).toHaveValue(before);
  await expect(letter.root.locator('[data-tool="picture"]')).toHaveCount(0);
  await page.keyboard.press("Control+A");
  await page.keyboard.type("Hej **och** välkommen till ");
  await param.getByText("Infoga variabel").click();
  await param.getByTestId("insert-club_name").click();
  await expect(letter.text.locator('[data-variable="club_name"]')).toHaveCount(1);
  await expect(letter.stored).toHaveValue("Hej **och** välkommen till {club_name}");
  await expect(param.getByTestId("param-text-text-preview-sv")).toContainText(
    "välkommen till Strandvikens",
  );
  await page.keyboard.type("!");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await expect(letter.stored).toHaveValue(/^Hej \*\*och\*\* välkommen till ?$/);
  // By hand too.
  await page.keyboard.type(" {club_name}.");
  await expect(letter.text.locator("[data-variable]")).toHaveCount(1);
  // An image that is pasted brings nothing.
  await letter.text.evaluate((element) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array([1])], "x.png", { type: "image/png" }));
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(page.getByTestId("editor-picture-dialog")).toHaveCount(0);
  await expect(letter.text.locator("img")).toHaveCount(0);
  await page.getByTestId("automation-save").click();
  await expect(page.getByTestId("automation-preview-sv")).toContainText("välkommen till");
  await expect(page.getByTestId("automation-preview-sv").locator("strong")).toHaveText("och");
  await page.reload();
  await expect(letter.stored).toHaveValue(/välkommen till {1,2}\{club_name\}\.$/);

  // As it was, and on a phone.
  await page.setViewportSize({ width: 360, height: 740 });
  await letter.stored.click();
  await letter.ready();
  await putBack(letter.stored, before);
  await expect(letter.stored).toHaveValue(before);
  expect(await wide(page)).toBe(0);
  await page.getByTestId("automation-save").click();
  await expect(page.getByTestId("notice")).toBeVisible();
});

test("the text about the club has pictures of its published posts only", async ({
  page,
  browser,
}) => {
  await loginAs(page, PERSONAS.anna, {
    returnTo: `/clubs/${CLUBS.svk}/public-site/content`,
    mfa: true,
  });
  const about = editor(page.getByTestId("editor-about"));
  const before = await about.stored.inputValue();
  await about.stored.click();
  await about.ready();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("# Om oss");
  await page.keyboard.press("Enter");
  await page.getByTestId("editor-about-picture").click();
  const dialog = page.getByTestId("editor-picture-dialog");
  await expect(dialog).toContainText("från föreningens publicerade nyheter");
  await expect(dialog.getByTestId("editor-picture-file")).toHaveCount(0);
  const first = dialog.getByTestId("editor-picture-known").first();
  // With every project on one database a visitor has had the demo's picture hidden
  // (public-pages.spec.ts). CI runs that in another part, on a database of its own.
  test.skip((await first.count()) === 0, "no published post has a picture now");
  await expect
    .poll(() => first.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await first.click();
  await dialog.getByTestId("editor-picture-done").click();
  await expect(about.stored).toHaveValue(/!\[[^\]]*\]\(picture:[0-9a-f-]{36}\)/);
  const save = async () => {
    const saved = page.waitForResponse((r) => r.request().method() === "POST");
    await page.getByTestId("site-about-save").click();
    await (await saved).finished();
  };
  await save();
  const form = page.locator("form").filter({ has: page.getByTestId("site-about-save") });
  await expect(form.getByText("Sparat", { exact: true })).toBeVisible();

  const visitor = await browser.newPage();
  await visitor.setViewportSize({ width: 360, height: 740 });
  await visitor.goto("/c/strandvikens-vk");
  const text = visitor.getByTestId("public-about");
  await expect(text.getByTestId("public-picture")).toBeVisible();
  // Below the page's own heading.
  await expect(text.getByRole("heading", { name: "Om oss", level: 2 })).toBeVisible();
  await expect(visitor.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(text.getByTestId("public-picture")).toHaveAttribute("alt", /.+/);
  expect(await wide(visitor)).toBe(0);
  await expect(visitor.locator(".ca-editor")).toHaveCount(0);
  await visitor.close();

  await putBack(about.stored, before);
  await save();
  await page.reload();
  await expect(about.stored).toHaveValue(before);
});
