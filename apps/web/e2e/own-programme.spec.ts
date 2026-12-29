// SPDX-License-Identifier: AGPL-3.0-only
// One's own training programmes (P3.38 part A) on the demo data: Anna writes
// one with two exercises, starts its session and sees when it was done, and
// deletes it; what two windows write is not lost; of Oskar's (14) she sees only
// that there is one; without JavaScript one can still be written.

import { expect, type Page, test } from "@playwright/test";

import { axe } from "./helpers.ts";
import { loginAs, PERSONAS } from "./personas.ts";

const serious = async (page: Page) =>
  (await axe(page)).violations.filter((v) => v.impact === "serious" || v.impact === "critical");

const LIST = "/me/training/programmes";
const listed = (page: Page, title: string) =>
  page.getByTestId("programmes").getByRole("listitem").filter({ hasText: title });

async function remove(page: Page): Promise<void> {
  await page.getByTestId("programme-delete-open").click();
  await page.getByTestId("programme-delete-confirm").click();
  await expect(page.getByTestId("notice")).toContainText("borttaget");
}

test("a programme is written, its session started, and seen as done", async ({ page }) => {
  const title = `Hemma ${Date.now().toString(36)}`;
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/training" });
  await page.getByTestId("training-programmes").click();
  await page.getByTestId("programme-new").click();
  await page.getByTestId("programme-title").fill(title);
  await page.getByTestId("session-title").fill("Ben");
  await page.getByTestId("session-weekday").selectOption("2");
  const first = page.getByTestId("exercise").first();
  await first.getByTestId("exercise-name").fill("Tåhävningar");
  await first.getByTestId("planned-count").fill("3");
  await first.getByTestId("planned-reps").fill("15");
  await page.getByTestId("exercise-add").click();
  // The focus is in the new one, so one can go on writing.
  await page.keyboard.type("Knäböj");
  const second = page.getByTestId("exercise").nth(1);
  await second.getByTestId("planned-count").fill("3");
  await second.getByTestId("planned-reps").fill("10");
  await second.getByTestId("planned-weight").fill("22,5");
  await second.getByTestId("exercise-how").click();
  await second.getByTestId("exercise-link").first().fill("https://film.example/knaboj");
  // Moved with the keyboard; the focus stays with what was moved.
  await second.getByTestId("exercise-up").focus();
  await page.keyboard.press("Enter");
  await expect(first.getByTestId("exercise-name")).toHaveValue("Knäböj");
  await expect(first.getByTestId("exercise-down")).toBeFocused();
  // Who is in it is asked before the file can be chosen.
  await first.getByTestId("programme-add-film").click();
  await expect(page.getByTestId("programme-who-rule")).toContainText("under 18 år");
  await expect(page.getByTestId("programme-file")).toBeDisabled();
  await page.getByTestId("programme-who-self").check();
  await expect(page.getByTestId("programme-file")).toBeEnabled();
  expect(await serious(page)).toEqual([]);
  await page.getByTestId("programme-save").click();

  await expect(page.getByTestId("notice")).toContainText("sparat");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
  await expect(page.getByTestId("programme-facts")).toContainText("Inte gjort än");
  const exercises = page.getByTestId("programme-exercise");
  await expect(exercises.first()).toContainText("Knäböj");
  await expect(exercises.first()).toContainText("3 × 10 gånger, 22,5 kg");
  await expect(exercises.first().getByTestId("programme-link")).toContainText("film.example");
  await expect(exercises.nth(1)).toContainText("3 × 15 gånger");
  expect(await serious(page)).toEqual([]);

  // What is planned is filled in, and "last time" is beside it.
  await page.getByTestId("programme-start").click();
  await expect(page.getByTestId("exercise-name").first()).toHaveValue("Knäböj");
  const knees = page.getByTestId("exercise").first();
  await expect(knees.getByTestId("set-reps")).toHaveCount(3);
  await expect(knees.getByTestId("set-weight").first()).toHaveValue("22,5");
  await expect(knees.getByTestId("exercise-planned")).toContainText("3 × 10 gånger, 22,5 kg");
  await expect(knees.getByTestId("exercise-last")).toBeVisible();
  await page.getByTestId("workout-save").click();
  await expect(page.getByTestId("notice")).toContainText("sparat");
  await expect(page.getByTestId("programme-session")).toContainText("Senast");

  await page.goto(LIST);
  await expect(listed(page, title)).toContainText("1 pass");
  await expect(listed(page, title)).toContainText("Senast");
  expect(await serious(page)).toEqual([]);
  await listed(page, title).getByRole("link").click();
  await remove(page);
  await expect(listed(page, title)).toHaveCount(0);

  // The workout stays, without the programme.
  await page.goto("/me/training");
  await page.getByTestId("training-workout").filter({ hasText: "Ben" }).getByRole("link").click();
  await expect(page.getByTestId("workout-programme")).toHaveCount(0);
  await page.getByTestId("workout-delete-open").click();
  await page.getByTestId("workout-delete-confirm").click();
  await expect(page.getByTestId("notice")).toContainText("borttaget");
});

test("what was written in two windows is not lost without a question", async ({ page }) => {
  const title = `Två fönster ${Date.now().toString(36)}`;
  await loginAs(page, PERSONAS.anna, { returnTo: `${LIST}/new` });
  await page.getByTestId("programme-title").fill(title);
  await page.getByTestId("session-title").fill("Ben");
  await page.getByTestId("programme-save").click();
  await page.getByTestId("programme-edit").click();
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.getByTestId("session-title").fill("Rygg");
  await other.getByTestId("programme-save").click();
  await expect(other.getByTestId("programme-session")).toContainText("Rygg");
  await other.close();

  await page.getByTestId("session-title").fill("Axlar");
  await page.getByTestId("programme-save").click();
  await expect(page.getByTestId("programme-conflict")).toContainText("finns kvar");
  await expect(page.getByTestId("session-title")).toHaveValue("Axlar");
  await page.getByTestId("programme-replace").click();
  await expect(page.getByTestId("programme-session")).toContainText("Axlar");
  await remove(page);
});

test("a parent sees that a teenager has a programme, and nothing more", async ({ page }) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: `${LIST}/new` });
  await page.getByTestId("programme-title").fill("Oskars hemliga");
  await page.getByTestId("session-title").fill("Ben");
  await page.getByTestId("programme-save").click();
  await expect(page.getByTestId("notice")).toContainText("sparat");
  const address = page.url();

  await page.context().clearCookies();
  await loginAs(page, PERSONAS.anna, { returnTo: `${LIST}?person=${PERSONAS.oskar.id}` });
  const list = page.getByTestId("programmes");
  await expect(list).toHaveText("Eget program");
  await expect(list.getByRole("link")).toHaveCount(0);
  await expect(page.getByTestId("programme-new")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("hemliga");
  const answer = await page.goto(address);
  expect(answer?.status()).toBe(404);

  await page.context().clearCookies();
  await loginAs(page, PERSONAS.oskar, { returnTo: LIST });
  await listed(page, "Oskars hemliga").getByRole("link").click();
  await remove(page);
});

test("without JavaScript a programme is written a session at a time", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await loginAs(page, PERSONAS.anna, { returnTo: `${LIST}/new` });
  await expect(page.getByTestId("programme-without-script")).toBeVisible();
  await page.getByTestId("programme-title").fill("Utan skript");
  await page.getByTestId("session-title").first().fill("Ben");
  await page.getByTestId("exercise-name").first().fill("Knäböj");
  await page.getByTestId("programme-save").click();
  await expect(page.getByTestId("programme-exercise")).toHaveCount(1);
  await page.getByTestId("programme-edit").click();
  await page.getByTestId("exercise-name").nth(1).fill("Utfall");
  await page.getByTestId("programme-save").click();
  await expect(page.getByTestId("programme-exercise")).toHaveCount(2);
  await remove(page);
  await context.close();
});
