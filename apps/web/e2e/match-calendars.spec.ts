// SPDX-License-Identifier: AGPL-3.0-only
// A team's matches from a calendar link (P3.43 part A) with the made-up
// calendar in docs/demodata/feeds, whose matches are in 2036: F2017's coach
// pastes the link, leaves one match out and says yes; the match's form says
// where its time is decided, and one match is let go. Taking the link away
// takes the rest of its matches.
import { expect, test } from "@playwright/test";

import { axe, tap } from "./helpers.ts";
import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

const PAGE = `/groups/${GROUPS.svkF2017}/match-calendars`;
// Its own each time (the file ignores the query), and the secret looked for below.
const SECRET = `e2e${Date.now()}`;
const LINK = `https://feeds.laganda.localhost/matcher-strandviken-herr.ics?key=${SECRET}`;

test("a coach takes in the team's matches, and the link decides their times", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: PAGE });
  await page.getByTestId("match-calendar-address").fill(LINK);
  await page.getByTestId("match-calendar-show").click();

  // What is in it, before anything is stored; the team's name is guessed.
  await expect(page.getByTestId("match-preview")).toBeVisible();
  const matches = page.getByTestId("match-preview-match");
  await expect(matches).toHaveCount(4);
  await expect(matches.first()).toContainText("Strandvikens VK – Hisingens VK");
  await expect(matches.last()).toContainText("borta");
  expect(await page.content()).not.toContain(SECRET);
  expect((await axe(page)).violations).toEqual([]);
  await matches.filter({ hasText: "Skärgårdens" }).getByRole("checkbox").uncheck();
  await page.getByTestId("match-preview-connect").click();

  const calendar = page.getByTestId("match-calendar");
  await expect(calendar).toBeVisible();
  await expect(calendar.getByTestId("match-calendar-match")).toHaveCount(3);
  await tap(page, "match-calendar-check");
  await expect(calendar.getByTestId("match-calendar-match")).toHaveCount(3);
  expect(await page.content()).not.toContain(SECRET);
  expect((await axe(page)).violations).toEqual([]);

  // The match is an activity; its form says where the time is decided.
  await calendar.getByRole("link", { name: "Kustens VK – Strandvikens VK" }).click();
  await page.waitForURL(/\/activities\/[0-9a-f-]{36}/);
  const edit = `${new URL(page.url()).pathname}?edit=1`;
  await page.goto(edit);
  await expect(page.getByTestId("match-decided")).toContainText("Kusthallen, hall B");
  await expect(page.locator('input[name="startTime"]:visible')).toHaveCount(0);
  // The rest is the team's own.
  const form = page.getByTestId("activity-edit-form");
  await form.locator('[name="competition"]').fill("Division 2");
  await form.getByRole("button", { name: "Spara" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("main")).toContainText("Division 2");
  await page.goto(edit);
  await tap(page, "match-unlink");
  await expect(page.getByTestId("match-decided")).toHaveCount(0);

  await page.goto(PAGE);
  await expect(calendar.getByTestId("match-calendar-match")).toHaveCount(2);
  await page.getByTestId("match-calendar-remove").locator("summary").click();
  await page.getByTestId("match-calendar-remove-remove").click();
  await expect(calendar).toHaveCount(0);
  await expect(page.getByTestId("match-calendar-add")).toBeVisible();
});

test("the club manager sees which teams follow a calendar", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/match-calendars` });
  await expect(page.getByRole("main")).toContainText("Herr senior");
  expect((await axe(page)).violations).toEqual([]);
});
