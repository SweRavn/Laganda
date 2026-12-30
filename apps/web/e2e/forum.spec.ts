// SPDX-License-Identifier: AGPL-3.0-only
// The forum (P3.42 part B, docs/dpia-forum.md) on the demo data: Mikael asks
// without JavaScript and accepts the rules, Sara answers, he says that it
// helped; Johan votes and reports with one tap, the operator hides the post
// with a reason, and its author reads it and objects. A child's account sees
// no sign of it. What is written is deleted again.
import { fileURLToPath } from "node:url";

import { type Browser, expect, type Page, test } from "@playwright/test";

import { axe } from "./helpers.ts";
import { loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const PHONE = { width: 360, height: 740 };
const TITLE = "Hur flyttar jag en träningsserie från onsdag till torsdag?";
let thread = "";
const DRAWING = fileURLToPath(
  new URL("../../../docs/demodata/training/triangle-480.webp", import.meta.url),
);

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
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
/** For looking at the pages: narrow and wide, light and dark. */
const shot = async (page: Page, name: string) => {
  if (!process.env.FORUM_SHOTS) return;
  const before = page.viewportSize();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const [width, height] of [
      [360, 740],
      [1280, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.screenshot({
        path: `${process.env.FORUM_SHOTS}/${name}-${width}-${colorScheme}.png`,
        fullPage: true,
      });
    }
  }
  await page.emulateMedia({ colorScheme: null });
  if (before) await page.setViewportSize(before);
};

test("Mikael finds it from the support and asks, without JavaScript", async ({ browser }) => {
  const page = await as(browser, PERSONAS.mikael, "/support", { javaScriptEnabled: false });
  await page.getByTestId("help-support-forum").click();
  await expect(page.getByRole("heading", { level: 1, name: "Forum" })).toBeVisible();
  await expect(page.locator("meta[name=robots]")).toHaveAttribute("content", /noindex/);
  await expect(page.getByTestId("forum-thread").first()).toBeVisible();
  await page.getByTestId("forum-new").click();
  // What belongs elsewhere is said before anything is written.
  await expect(page.getByTestId("forum-elsewhere").getByRole("link")).toHaveAttribute(
    "href",
    "/support",
  );
  await page.locator("[name=title]").fill(TITLE);
  await page.getByRole("button", { name: "Fortsätt" }).click();
  // The help and the questions that are alike come before the form.
  const alike = page.getByTestId("forum-alike");
  await expect(alike.getByTestId("forum-alike-help").getByRole("link").first()).toBeVisible();
  await expect(alike.getByTestId("forum-thread").first()).toContainText("träningsserie");
  const form = page.getByTestId("forum-ask-form");
  await form.locator("[name=body]").fill("Vi byter dag.\n\n- alla lag\n- hela **våren**");
  await shot(page, "ask");
  // Not without the rules, the first time.
  await expect(form.getByTestId("forum-accept-rules")).toHaveAttribute("required", "");
  await form.getByTestId("forum-accept-rules").check();
  await form.locator("button[type=submit]").last().click();
  await expect(page.getByTestId("notice")).toContainText("Din fråga finns nu i forumet");
  thread = new URL(page.url()).pathname;
  // A name and a club, and no way to anything else about the person.
  const post = page.getByTestId("forum-post").first();
  await expect(post).toContainText("Mikael Lindqvist, ");
  await expect(post.locator("strong")).toHaveText("våren");
  await expect(page.locator("main a[href*='/people/']")).toHaveCount(0);
  await page.context().close();
});

test("Sara answers, and Mikael says that it helped", async ({ browser }) => {
  const sara = await as(browser, PERSONAS.sara, thread);
  const form = sara.getByTestId("forum-answer-form");
  await form.locator("[name=body]").first().focus();
  await expect(sara.getByTestId("editor-body")).toHaveAttribute("data-editor", "on");
  await sara.getByTestId("editor-body").locator("[contenteditable]").click();
  await sara.keyboard.type("Öppna en av dem och välj alla senare.");
  await sara.getByTestId("editor-body-picture").click();
  const dialog = sara.getByTestId("editor-picture-dialog");
  await dialog.getByTestId("editor-picture-file").setInputFiles(DRAWING);
  await dialog.getByTestId("editor-picture-alt").fill("Knappen för alla senare");
  await dialog.getByTestId("editor-picture-done").click();
  await expect(form.locator("textarea")).toHaveValue(/picture:[0-9a-f-]{36}/);
  await form.locator("button[type=submit]").last().click();
  await expect(sara.getByTestId("notice")).toHaveText("Ditt svar finns nu här.");
  await expect(sara.getByTestId("forum-answers")).toContainText("Sara Ahmed, ");
  // Once the worker has scanned it and made its images.
  await expect(async () => {
    await sara.goto(thread);
    await expect(sara.getByAltText("Knappen för alla senare")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await sara.context().close();

  const mikael = await as(browser, PERSONAS.mikael, thread, { phone: true });
  await mikael.getByTestId("forum-answers").getByTestId("forum-helped").click();
  await expect(mikael.getByTestId("forum-helped-answer")).toContainText("Öppna en av dem");
  expect(await sideways(mikael)).toBeLessThanOrEqual(0);
  await axe(mikael);
  await shot(mikael, "thread");
  await mikael.context().close();
});

test("Johan votes once and takes it back", async ({ browser }) => {
  const page = await as(browser, PERSONAS.johan, "/forum?kind=wish&sort=votes", { phone: true });
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await axe(page);
  await shot(page, "wishes");
  await expect(page.getByTestId("forum-thread").first()).toContainText("köpa fika");
  await page.getByRole("link", { name: /Kopiera ett träningspass/ }).click();
  const votes = page.getByTestId("forum-votes");
  await expect(votes).toHaveText("1 röst");
  await page.getByTestId("forum-vote").click();
  await expect(votes).toHaveText("2 röster");
  await page.getByTestId("forum-vote").click();
  await expect(votes).toHaveText("1 röst");
  await page.context().close();
});

test("a post is reported with one tap, hidden with a reason, and objected to", async ({
  browser,
}) => {
  const johan = await as(browser, PERSONAS.johan, thread, { phone: true });
  const answer = johan.getByTestId("forum-helped-answer").getByTestId("forum-post-actions");
  await answer.locator("summary").first().click();
  await shot(johan, "report");
  await answer.getByRole("button", { name: "Reklam eller skräp" }).click();
  await expect(johan.getByTestId("notice")).toHaveText("Tack. En moderator tittar på det.");
  await johan.context().close();

  const operator = await as(browser, PERSONAS.operator, "/ops/forum", { mfa: true });
  const report = operator
    .getByTestId("ops-forum-report")
    .filter({ hasText: "Öppna en av dem och välj" });
  await expect(report).toContainText("Reklam eller skräp");
  await expect(operator.locator("main")).not.toContainText("Johan Nilsson");
  await shot(operator, "ops-reports");
  await report.getByTestId("ops-forum-hide").locator("summary").click();
  await report
    .getByTestId("ops-forum-hide")
    .locator("[name=reason]")
    .fill("Det ser ut som reklam för ett annat program.");
  await report.getByRole("button", { name: "Dölj nu" }).click();
  await expect(operator.getByTestId("notice")).toHaveText("Inlägget är dolt.");
  await expect(report).toHaveCount(0);

  const sara = await as(browser, PERSONAS.sara, "/forum/mine");
  const decision = sara.getByTestId("forum-decision").first();
  await expect(decision).toContainText("Det ser ut som reklam");
  await decision.getByTestId("forum-object").locator("summary").click();
  await decision.locator("[name=body]").fill("Det är ju så här man gör i appen.");
  await shot(sara, "mine");
  await decision.locator("button[type=submit]").click();
  await expect(sara.getByTestId("notice")).toContainText("Någon annan än den som bestämde");
  await sara.context().close();

  // Whoever decided does not answer the objection to it.
  await operator.goto("/ops/forum/decisions");
  const waiting = operator.getByTestId("ops-forum-decision").first();
  await expect(waiting).toContainText("Det är ju så här man gör i appen.");
  await expect(waiting).toContainText("Någon annan svarar.");
  await expect(operator.getByTestId("ops-forum-objection")).toHaveCount(0);
  await shot(operator, "ops-decisions");
  for (const path of ["answers", "write", "settings"]) {
    await operator.goto(`/ops/forum/${path}`);
    await expect(operator.getByRole("heading", { level: 1 })).toBeVisible();
    await axe(operator);
    await shot(operator, `ops-${path}`);
  }
  await operator.context().close();
});

test("a child's account sees no sign that there is a forum", async ({ browser }) => {
  const page = await as(browser, PERSONAS.oskar, "/support");
  await expect(page.locator("main")).not.toContainText(/forum/i);
  for (const path of ["/forum", "/forum/new", "/forum/mine", thread]) {
    await page.goto(path);
    await expect(page.getByTestId("not-found"), path).toBeVisible();
  }
  await page.goto("/search?q=forum");
  await expect(page.getByTestId("search-page").locator("a[href*='forum']")).toHaveCount(0);
  await page.context().close();
});

test("Mikael changes his question, and deletes it", async ({ browser }) => {
  const page = await as(browser, PERSONAS.mikael, "/forum/mine");
  await page.getByTestId("forum-own-posts").getByRole("link", { name: TITLE }).click();
  await axe(page);
  await shot(page, "own-post");
  await page.locator("[name=title]").fill(`${TITLE} (löst)`);
  await page.getByRole("button", { name: "Spara" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("(löst)");
  await page.goto("/forum/mine");
  await page.getByTestId("forum-own-posts").getByRole("link", { name: TITLE }).click();
  await page.getByTestId("forum-delete").getByRole("button").click();
  await expect(page.getByTestId("notice")).toHaveText("Inlägget är borttaget.");
  await page.goto(thread);
  await expect(page.locator("main")).toContainText("Ett borttaget inlägg");
  await expect(page.locator("main")).not.toContainText("Vi byter dag.");
  await page.context().close();
});
