// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25 part A) on the demo data: Erik says yes, adds a run,
// changes it and stops, which deletes everything; Anna reads Oskar's (14)
// workouts without his note and cannot change them; Sara's Alva has her
// clubs' sessions beside her workouts.

import { expect, test } from "@playwright/test";

import { loginAs, PERSONAS } from "./personas.ts";

test("a person says yes, writes down a run and stops again", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: "/me/training" });
  await expect(page.getByTestId("training-consent")).toContainText("Bara du kan se dina pass");
  await page.getByTestId("training-consent-give").click();
  await expect(page.getByTestId("training-title")).toBeVisible();

  await page.getByTestId("training-add").click();
  await page.getByTestId("workout-form-run").click();
  await page.getByTestId("workout-distance").fill("5,2");
  await page.getByTestId("workout-minutes").fill("28");
  await page.getByTestId("workout-seconds").fill("10");
  await page.getByTestId("workout-save").click();
  await expect(page.getByTestId("notice")).toContainText("sparat");
  const row = page.getByTestId("training-workout");
  await expect(row).toContainText("5,2 km");

  await row.getByRole("link").click();
  await expect(page.getByTestId("workout-audience")).toContainText("Bara du");
  await expect(page.getByTestId("workout-facts")).toContainText("5:25 /km");
  await page.getByTestId("workout-edit").click();
  await page.getByTestId("workout-distance").fill("6");
  await page.getByTestId("workout-save").click();
  await expect(page.getByTestId("workout-facts")).toContainText("6 km");

  await page.goto("/me/training");
  await page.getByTestId("training-stop-open").click();
  await page.getByTestId("training-stop-confirm").click();
  await expect(page.getByTestId("training-consent-give")).toBeVisible();
});

test("a person writes down sets at the gym beside last time, and sees them over time", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/training/new?form=gym" });
  const exercise = page.getByTestId("exercise").first();
  await exercise.getByTestId("exercise-name").fill("knäböj");
  await expect(exercise.getByTestId("exercise-last")).toContainText("3 set om 5 × 60 kg");
  await exercise.getByTestId("set-reps").first().fill("5");
  await exercise.getByTestId("set-weight").first().fill("62,5");
  await exercise.getByTestId("set-add").click();
  await exercise.getByTestId("set-remove").last().click();
  await page.getByTestId("exercise-add").click();
  await page.getByTestId("exercise-name").last().fill("Rodd");
  await page.getByTestId("exercise").last().getByTestId("set-reps").fill("10");
  await page.getByTestId("workout-save").click();
  await expect(page.getByTestId("notice")).toContainText("sparat");

  await page.goto("/me/training");
  await page.getByTestId("training-exercises").click();
  const list = page.getByTestId("exercises");
  await expect(list).toContainText("Rodd");
  await list.getByRole("link", { name: "knäböj" }).click();
  const times = page.getByTestId("exercise-time");
  await expect(times.first()).toContainText("5 × 62,5 kg");
  expect(await times.count()).toBeGreaterThan(3);

  await times.first().getByRole("link").click();
  await expect(page.getByTestId("workout-exercises")).toContainText("10 gånger");
  await page.getByTestId("workout-edit").click();
  await expect(page.getByTestId("exercise-name").first()).toHaveValue("knäböj");
  await page.getByTestId("exercise-remove").nth(1).click();
  await page.getByTestId("workout-save").click();
  await expect(page.getByTestId("workout-exercises")).not.toContainText("Rodd");
  await page.getByTestId("workout-delete-open").click();
  await page.getByTestId("workout-delete-confirm").click();
  await expect(page.getByTestId("notice")).toContainText("borttaget");
});

test("a parent reads a teenager's workouts, without the note, and changes nothing", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.anna, {
    returnTo: `/me/training?person=${PERSONAS.oskar.id}&unit=month`,
  });
  await expect(page.getByTestId("training-title")).toBeVisible();
  await expect(page.getByTestId("training-add")).toHaveCount(0);
  await expect(page.getByTestId("training-stop-open")).toHaveCount(0);
  // The seeded ones are of the last days, perhaps of the month before.
  if ((await page.getByTestId("training-workout").count()) === 0) {
    await page.getByTestId("training-earlier").click();
  }
  await page.getByTestId("training-workout").first().getByRole("link").click();
  await expect(page.getByTestId("workout-audience")).toContainText("Oskar");
  await expect(page.getByTestId("workout-edit")).toHaveCount(0);
  await expect(page.getByTestId("workout-note-text")).toHaveCount(0);
});

test("a parent sees a younger child's sessions and may add a workout", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, {
    returnTo: `/me/training?person=${PERSONAS.alva.id}&unit=month`,
  });
  await expect(page.getByTestId("training-add")).toBeVisible();
  await expect(page.getByTestId("training-people")).toContainText("Alva");
  if ((await page.getByTestId("training-session").count()) === 0) {
    await page.getByTestId("training-earlier").click();
  }
  await expect(page.getByTestId("training-session").first()).toBeVisible();
});
