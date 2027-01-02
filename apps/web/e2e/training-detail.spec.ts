// SPDX-License-Identifier: AGPL-3.0-only
// "Min utveckling över tid" and splits (P3.38 part D) on the demo data: Anna,
// for whom it is on, sees what she has written over time, turns it off and on
// again, and writes down a ride with intervals. On the page of Oskar (14),
// whom she is a guardian of, there is nothing of it.

import { expect, test } from "@playwright/test";

import { loginAs, PERSONAS } from "./personas.ts";

test("a person sees their own figures over time, and turns them off and on", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/training" });
  await page.getByTestId("training-development").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Min utveckling över tid");
  await page.getByTestId("training-development-run").click();
  await expect(page.getByTestId("training-development-longest")).toContainText("12,4 km");
  const shortest = page.getByTestId("training-development-shortest");
  await expect(shortest).toContainText("5 km: 26:24");
  await expect(shortest).toContainText("1 km: 5:08 · Mellantid");
  const months = page.getByTestId("training-development-months");
  await expect(months.getByRole("columnheader", { name: "Tempo" })).toBeVisible();
  expect(await months.getByRole("row").count()).toBeGreaterThan(7);
  // A month without training is empty: never a zero.
  await expect(months.getByRole("row").filter({ hasText: /–.*–/ }).first()).toBeVisible();
  await expect(months.getByText("0 km", { exact: true })).toHaveCount(0);
  await expect(
    page.getByTestId("training-development-chart").getByRole("img"),
  ).toHaveAccessibleName(/tabellen/);

  await page.goto("/me/training/development");
  await page.getByTestId("training-development-exercises").click();
  await page.getByRole("link", { name: "Knäböj" }).first().click();
  const best = page.getByTestId("training-development-exercise");
  await expect(best).toContainText("Tyngsta set");

  await page.goto("/me/training/development");
  await page.getByTestId("training-development-off-open").click();
  await page.getByTestId("training-development-off").click();
  await expect(page.getByTestId("notice")).toContainText("avstängt");
  await expect(page.getByTestId("training-development-text")).toContainText(
    "Jag vill se min utveckling över tid",
  );
  await expect(page.getByTestId("training-development-advice")).toContainText("Siffror kan sporra");
  const form = await page.goto("/me/training/development/run");
  expect(form?.status()).toBe(404);
  // Off, it is one plain row among the settings.
  await page.goto("/me/training");
  await expect(page.getByTestId("training-development")).toHaveText("Min utveckling över tid");
  await page.getByTestId("training-development").click();
  await page.getByTestId("training-development-on").click();
  await expect(page.getByTestId("training-development-run")).toBeVisible();
});

test("a guardian's page of a teenager says nothing of it", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: `/me/training?person=${PERSONAS.oskar.id}` });
  await expect(page.getByTestId("training-title")).toBeVisible();
  await expect(page.getByTestId("training-development")).toHaveCount(0);
  await expect(page.getByText("utveckling över tid")).toHaveCount(0);
});

test("a ride with intervals is written down, changed and deleted", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/training/new" });
  await page.getByTestId("workout-form-bike").click();
  await page.getByTestId("workout-distance").fill("31");
  await page.getByTestId("workout-hours").fill("1");
  await page.getByTestId("workout-splits-open").click();
  const splits = page.getByTestId("split");
  await splits.nth(0).getByTestId("split-distanceM").fill("5000");
  await splits.nth(0).getByTestId("split-minutes").fill("9");
  await splits.nth(1).getByTestId("split-minutes").fill("2");
  await splits.nth(1).getByTestId("split-rest").check();
  await splits.nth(2).getByTestId("split-remove").click();
  // One more is as far as the last that was not a rest.
  await page.getByTestId("split-add").click();
  await expect(splits.nth(2).getByTestId("split-distanceM")).toHaveValue("5000");
  await expect(splits.nth(2).getByTestId("split-minutes")).toBeFocused();
  await splits.nth(2).getByTestId("split-minutes").fill("8");
  await splits.nth(2).getByTestId("split-seconds").fill("30");
  await page.getByTestId("workout-save").click();
  await expect(page.getByTestId("notice")).toContainText("sparat");

  await page.getByTestId("training-workout").filter({ hasText: "31 km" }).getByRole("link").click();
  const table = page.getByTestId("workout-splits").getByRole("row");
  await expect(table).toHaveCount(4);
  await expect(table.nth(1)).toContainText("33,3 km/h");
  await expect(table.nth(2)).toContainText("Vila");
  await expect(table.nth(3)).toContainText("8:30");
  await page.getByTestId("workout-edit").click();
  await page.getByTestId("split").nth(1).getByTestId("split-remove").click();
  await page.getByTestId("workout-save").click();
  await expect(table).toHaveCount(3);
  await page.getByTestId("workout-delete-open").click();
  await page.getByTestId("workout-delete-confirm").click();
  await expect(page.getByTestId("notice")).toContainText("borttaget");
});

test("without JavaScript splits are written and the switch works", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/training/new?form=run" });
  await page.getByTestId("workout-distance").fill("3,1");
  await page.getByTestId("workout-splits-open").click();
  await expect(page.getByTestId("split-add")).toHaveCount(0);
  await page.getByTestId("split-distanceM").first().fill("400");
  await page.getByTestId("split-seconds").first().fill("88");
  await page.getByTestId("workout-save").click();
  await page
    .getByTestId("training-workout")
    .filter({ hasText: "3,1 km" })
    .getByRole("link")
    .click();
  await expect(page.getByTestId("workout-splits")).toContainText("1:28");
  await page.getByTestId("workout-delete-open").click();
  await page.getByTestId("workout-delete-confirm").click();
  await page.goto("/me/training/development");
  await page.getByTestId("training-development-off-open").click();
  await page.getByTestId("training-development-off").click();
  await page.getByTestId("training-development-on").click();
  await expect(page.getByTestId("training-development-run")).toBeVisible();
  await context.close();
});
