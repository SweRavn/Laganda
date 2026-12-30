// SPDX-License-Identifier: AGPL-3.0-only
// A temporary group (P3.39 part C, ADR 0101) on the demo data, one step after
// the other: Erik makes one from his team and asks two others, Mats says yes
// for one and no for the other, a player sees which teams are in it and no
// more, Erik moves the last day and takes a team out, and the group is closed.
import { expect, type Page, test } from "@playwright/test";

import { axe } from "./helpers.ts";
import { CLUBS, GROUPS, loginAs, openInGroup, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const F2017 = `/groups/${GROUPS.svkF2017}`;
const HERR = `/groups/${GROUPS.svkHerr}`;
const NAME = `Höstcupen ${Date.now().toString(36)}`;
/** The temporary group's address. */
let cup = "";

const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10);
const serious = async (page: Page) =>
  (await axe(page)).violations.filter((v) => v.impact === "serious" || v.impact === "critical");
const pathOf = (page: Page) => new URL(page.url()).pathname;
/** The question about this one: the demo data asks about another. */
const question = (page: Page) => page.getByTestId("occasion-question").filter({ hasText: NAME });

test("a leader makes one from the team, and asks the others", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: F2017 });
  await openInGroup(page, "activities", "occasions");
  await page.getByTestId("team-new-occasion").click();
  await expect(page.getByLabel("F2017", { exact: true })).toBeChecked();
  // What gathers groups itself cannot be in one.
  await expect(page.getByLabel("Volleybollsektionen", { exact: true })).toHaveCount(0);
  await page.getByTestId("occasion-name").fill(NAME);
  await page.getByTestId("occasion-last-day").fill(day(20));
  await page.getByLabel("Herr senior", { exact: true }).check();
  await page.getByLabel("Minivolley", { exact: true }).check();
  expect(await serious(page)).toEqual([]);
  await page.getByTestId("occasion-create").click();
  await expect(page.getByTestId("occasion-page")).toBeVisible();
  cup = pathOf(page).replace(/\/occasion$/, "");
  await expect(page.getByTestId(`occasion-team-${GROUPS.svkF2017}`)).toContainText("Med");
  await expect(page.getByTestId(`occasion-team-${GROUPS.svkHerr}`)).toContainText(
    "Har inte svarat",
  );
  // All three are in it or asked.
  await expect(page.getByTestId("occasion-add")).toHaveCount(0);
  expect(await serious(page)).toEqual([]);
});

test("the team's leader reads what a yes means, and answers", async ({ page }) => {
  await loginAs(page, PERSONAS.mats, { returnTo: `${HERR}/occasions` });
  await expect(question(page)).toContainText("Erik Johansson frågar om Herr senior");
  await expect(question(page).getByTestId("occasion-means")).toContainText("De ser inte");
  expect(await serious(page)).toEqual([]);
  await question(page).getByTestId("occasion-yes").click();
  await expect(question(page)).toHaveCount(0);
  await expect(page.getByTestId("occasions-in")).toContainText(NAME);
});

test("a player sees the group and which teams are in it, and changes nothing", async ({ page }) => {
  await loginAs(page, PERSONAS.elsa, { returnTo: cup });
  await expect(page.getByTestId("group-name")).toHaveText(NAME);
  const teams = page.getByRole("region", { name: "Vilka lag är med?" });
  await expect(teams).toContainText("Herr senior");
  // Who has not answered is for the leaders.
  await expect(teams).not.toContainText("Minivolley");
  await page.goto(`${cup}/occasion`);
  await expect(page.getByTestId("occasion-page")).toBeVisible();
  await expect(page.getByTestId("occasion-last-day-form")).toHaveCount(0);
  await expect(page.getByTestId("occasion-remove")).toHaveCount(0);
});

test("the group shows only what a temporary group has", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: cup });
  await expect(page.getByTestId("new-activity")).toBeVisible();
  await expect(page.getByTestId("group-new-event")).toBeVisible();
  for (const tab of ["match", "money", "blog"])
    await expect(page.getByTestId(`group-tab-${tab}`)).toHaveCount(0);
  await page.goto(`${cup}/settings`);
  await expect(page.getByTestId("group-row-edit")).toBeVisible();
  for (const row of ["profile", "automations", "film", "public-page", "subgroup", "move"])
    await expect(page.getByTestId(`group-row-${row}`)).toHaveCount(0);
  await page.goto(`${cup}/activities/new`);
  await expect(page.locator("input[name=otherGroupId]")).toHaveCount(0);
  await page.goto(`${cup}/series/new`);
  await expect(page.getByTestId("series-ends-never")).toHaveCount(0);
  await expect(page.getByTestId("series-endsOn")).toHaveValue(day(20));
  await page.goto(`/clubs/${CLUBS.svk}/events/new?groupId=${cup.split("/").pop()}`);
  await expect(page.getByTestId("event-for-occasion")).toBeVisible();
  await expect(page.getByTestId("event-price")).toHaveCount(0);
});

test("the last day moves in place, and a team is taken out after a question", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${cup}/occasion` });
  await page.getByTestId("occasion-last-day").fill(day(25));
  await page.getByTestId("occasion-save-day").click();
  await expect(page.getByText("Sista dagen är sparad.")).toBeVisible();
  await expect(page.getByTestId("occasion-last-day")).toHaveValue(day(25));
  const herr = page.getByTestId(`occasion-team-${GROUPS.svkHerr}`);
  await herr.getByTestId("occasion-remove").click();
  await expect(herr).toContainText("blir av med gruppen");
  await herr.getByTestId("occasion-remove-confirm").click();
  await expect(herr).toContainText("Har lämnat");
});

test.describe("without scripts", () => {
  test.use({ javaScriptEnabled: false });
  test("a question is taken back, and the group is closed for good", async ({ page }) => {
    await loginAs(page, PERSONAS.erik, { returnTo: `${cup}/occasion` });
    await page.getByTestId("occasion-take-back").click();
    await expect(page.getByTestId("notice")).toContainText("tillbakatagen");
    await page.goto(`${cup}/archive`);
    await expect(page.getByTestId("archive-preview")).toContainText("går inte att öppna igen");
    await page.getByTestId("group-archive-confirm").click();
    await loginAs(page, PERSONAS.mats, { returnTo: `/clubs/${CLUBS.svk}/groups` });
    await expect(page.getByTestId("groups-new-occasion")).toBeVisible();
    await expect(page.getByTestId("groups-tree")).not.toContainText(NAME);
  });
});
