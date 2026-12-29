// SPDX-License-Identifier: AGPL-3.0-only
// Sharing workouts with a team's leaders (P3.25 part D) on the demo data, one
// step after the other: Göran turns it on in IKN, Oskar (14) shares with
// P2012, Ahmed reads and comments, Anna reads what her son is told but
// changes nothing, Karin closes a report, Ahmed sends a tip, Oskar begins from
// it, stops sharing, and Göran turns it off again.

import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, openInGroup, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const SHARING = "/me/training/sharing";
const LEADER = `/groups/${GROUPS.iknP2012}/shared-workouts`;
const CLUB = `/clubs/${CLUBS.ikn}/workout-sharing`;
const COMMENT = "Fin runda. Hur kändes benen?";

/** P2012's part of the page about what one shares. */
const team = (page: Page) => page.getByTestId("sharing-team").filter({ hasText: "P2012" });

/** Oskar's own page of the workout that is his latest. */
async function openOwnWorkout(page: Page): Promise<string> {
  await page.goto("/me/training?unit=month");
  if ((await page.getByTestId("training-workout").count()) === 0) {
    await page.getByTestId("training-earlier").click();
  }
  await page.getByTestId("training-workout").first().getByRole("link").click();
  await expect(page.getByTestId("workout-audience")).toBeVisible();
  return new URL(page.url()).pathname;
}

test("nothing can be shared, and no leader has a page for it, before the club turns it on", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: SHARING });
  await expect(page.getByTestId("sharing-free")).toContainText("påverkar inte uttagningar");
  await expect(page.getByTestId("sharing-choose")).toHaveCount(0);
  await openOwnWorkout(page);
  await expect(page.getByTestId("workout-audience")).not.toContainText("ledarna");
  await expect(page.getByTestId("workout-team")).toHaveCount(0);

  await loginAs(page, PERSONAS.ahmed, { returnTo: `/groups/${GROUPS.iknP2012}/activities` });
  await expect(page.getByTestId("group-row-shared-workouts")).toHaveCount(0);
  await page.goto(LEADER);
  await expect(page.getByTestId("shared-club-off")).toBeVisible();
});

test("the club turns it on, with an assessment or a reason", async ({ page }) => {
  await loginAs(page, PERSONAS.goran, { returnTo: CLUB });
  await expect(page.getByTestId("club-sharing-state")).toContainText("kan inte dela");
  const gate = page.getByTestId("gate-workout_sharing");
  await expect(gate.getByTestId("gate-write")).toBeVisible();
  await gate.locator("summary").click();
  await gate.getByTestId("gate-reason").fill("Vi gör bedömningen nästa vecka.");
  await gate.getByTestId("gate-anyway").click();
  await expect(page.getByTestId("club-sharing-state")).toContainText("Medlemmar kan dela pass");
});

test("a teenager chooses, sees who reads and how it looks, and shares", async ({ page }) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: SHARING });
  await expect(team(page).getByTestId("sharing-state")).toContainText("Inget delas");
  await team(page).getByTestId("sharing-choose").click();
  await expect(page.getByTestId("share-leaders")).toContainText("Ahmed Yilmaz");
  await page.getByTestId("share-scope-all").check();
  await page.getByTestId("share-older").check();
  await page.getByTestId("share-kind-feeling").check();
  await page.getByTestId("share-next").click();

  // Read once more, with one of his workouts as the coach would see it.
  await expect(page.getByTestId("share-review-scope")).toContainText("också de äldre");
  await expect(page.getByTestId("share-leaders")).toContainText("Ahmed Yilmaz");
  await expect(page.getByTestId("share-preview")).toContainText("Oskar Lindqvist");
  await expect(page.getByTestId("share-consent")).toContainText("Det är frivilligt");
  // How it felt is asked about once more; without it nothing is asked.
  await expect(page.getByTestId("share-health")).toBeVisible();
  await page.getByTestId("share-health-no").click();
  await expect(page.getByTestId("share-health")).toHaveCount(0);
  await page.getByTestId("share-give").click();

  await expect(page.getByTestId("notice")).toContainText("sparat");
  await expect(team(page).getByTestId("sharing-state")).toContainText("också de äldre");
  await expect(team(page).getByTestId("share-leaders")).toContainText("Ahmed Yilmaz");
});

test("a workout says who sees it, and can be left out with one tap", async ({ page }) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: "/me/training" });
  await openOwnWorkout(page);
  await expect(page.getByTestId("workout-audience")).toContainText("ledarna i P2012");
  const sees = page.getByTestId("workout-team-sees");
  await expect(sees).toContainText("sträcka och tid");
  await page.getByTestId("workout-share-hide").click();
  await expect(sees).toContainText("Ledarna ser inte det här passet.");
  await expect(page.getByTestId("workout-audience")).not.toContainText("ledarna i P2012");
  await page.getByTestId("workout-share-as-team").click();
  await expect(sees).toContainText("sträcka och tid");
});

test("a leader reads and comments, and is told nothing of what is not shown", async ({ page }) => {
  await loginAs(page, PERSONAS.ahmed, { returnTo: `/groups/${GROUPS.iknP2012}` });
  await openInGroup(page, "activities", "shared-workouts");
  await expect(page.getByTestId("shared-rule")).toContainText("frivilligt");
  const rows = page.getByTestId("shared-workout-row");
  await expect(rows.first()).toContainText("Oskar Lindqvist");
  await rows.first().getByRole("link").click();
  await expect(page.getByTestId("shared-workout")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("kändes");
  await page.getByTestId("comment-write-open").click();
  await page.getByTestId("comment-text").fill(COMMENT);
  await page.getByTestId("comment-send").click();
  await expect(page.getByTestId("workout-comment")).toContainText(COMMENT);
  await expect(page.getByTestId("comment-remove-open")).toHaveCount(0);

  // One that is not shared is as one that does not exist.
  const answer = await page.goto(`${LEADER}/0199a000-0000-7000-8000-00000000ffff`);
  expect(answer?.status()).toBe(404);
});

test("somebody who does not lead the team has no such page", async ({ page }) => {
  await loginAs(page, PERSONAS.karin, { returnTo: "/" });
  await page.goto(LEADER);
  await expect(page.getByTestId("shared-workout-row")).toHaveCount(0);
  await expect(page.getByTestId("shared-rule")).toHaveCount(0);
});

test("a guardian reads which teams and what adults write, and chooses nothing", async ({
  page,
}) => {
  const child = PERSONAS.oskar.id;
  await loginAs(page, PERSONAS.anna, { returnTo: `${SHARING}?person=${child}` });
  await expect(page.getByTestId("sharing-read-only")).toContainText("Oskar Lindqvist väljer själv");
  await expect(team(page).getByTestId("sharing-state")).toContainText("Ledarna ser:");
  await expect(page.getByTestId("sharing-choose")).toHaveCount(0);
  await expect(page.getByTestId("sharing-stop-open")).toHaveCount(0);
  await page.goto(`/me/training?person=${child}&unit=month`);
  if ((await page.getByTestId("training-workout").count()) === 0) {
    await page.getByTestId("training-earlier").click();
  }
  await page.getByTestId("training-workout").first().getByRole("link").click();
  await expect(page.getByTestId("workout-comment")).toContainText(COMMENT);
  await expect(page.getByTestId("comment-write-open")).toHaveCount(0);
  await expect(page.getByTestId("workout-share-choose")).toHaveCount(0);
});

test("the person answers and reports, and an officer closes the case", async ({ page }) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: "/me/training" });
  await openOwnWorkout(page);
  const comments = page.getByTestId("workout-comment");
  await page.getByTestId("comment-write-open").click();
  await page.getByTestId("comment-text").fill("Bra!");
  await page.getByTestId("comment-send").click();
  await expect(comments.filter({ hasText: "Bra!" })).toContainText("Du");
  const theirs = comments.filter({ hasText: COMMENT });
  await theirs.getByTestId("comment-report-open").click();
  await theirs.getByRole("radio").first().check();
  await theirs.getByTestId("comment-report").click();
  await expect(page.getByTestId("notice")).toContainText("Tack");

  await loginAs(page, PERSONAS.karin, {
    returnTo: `/clubs/${CLUBS.ikn}/safeguarding/workout-comments`,
    mfa: true,
  });
  const reported = page.getByTestId("comment-report-case").filter({ hasText: COMMENT });
  await expect(reported).toContainText("Oskar Lindqvist");
  await reported.getByTestId("comment-case-open").click();
  await reported.getByRole("radio", { name: "Kommentaren tas bort" }).check();
  await reported.getByTestId("comment-case-close").click();
  await expect(reported).toHaveCount(0);
});

test("a leader sends a tip, and the person begins a workout from it", async ({ page }) => {
  await loginAs(page, PERSONAS.ahmed, { returnTo: `/groups/${GROUPS.iknP2012}` });
  await openInGroup(page, "activities", "training-tips");
  await page.getByTestId("tip-new").click();
  await page.getByTestId("tip-form-run").click();
  await page.getByTestId("tip-title").fill("Lugn löpning 30 minuter");
  await page.getByTestId("tip-minutes").fill("30");
  await page.getByTestId("tip-send").click();
  await expect(page.getByTestId("notice")).toContainText("skickat");
  const sent = page.getByTestId("sent-tip").filter({ hasText: "Lugn löpning" });
  await expect(sent).toContainText("Till hela gruppen");

  await loginAs(page, PERSONAS.oskar, { returnTo: "/me/training" });
  const tip = page.getByTestId("my-tip").filter({ hasText: "Lugn löpning" });
  await expect(tip).toContainText("30 min");
  await tip.getByTestId("tip-start").click();
  await expect(page.getByTestId("workout-tip")).toContainText("P2012");
  await page.getByTestId("workout-minutes").fill("31");
  await page.getByTestId("workout-save").click();
  await expect(tip).toContainText("Gjort");
  await tip.getByTestId("tip-not-now").click();
  await expect(tip).toHaveCount(0);

  // Too few have done it: nothing is said, and never who.
  await loginAs(page, PERSONAS.ahmed, { returnTo: `/groups/${GROUPS.iknP2012}/training-tips` });
  await expect(page.getByTestId("tip-done")).toHaveCount(0);
  await sent.getByTestId("tip-remove-open").click();
  await sent.getByTestId("tip-remove").click();
  await expect(sent).toHaveCount(0);
});

test("one stops sharing, also without scripts, and the leader has nothing left", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await loginAs(page, PERSONAS.oskar, { returnTo: SHARING });
  await team(page).getByTestId("sharing-stop-open").click();
  await team(page).getByTestId("sharing-stop").click();
  await expect(page.getByTestId("notice")).toContainText("Inget delas längre");
  await expect(team(page).getByTestId("sharing-state")).toContainText("Inget delas");

  await loginAs(page, PERSONAS.ahmed, { returnTo: LEADER });
  await expect(page.getByTestId("shared-empty")).toBeVisible();

  await loginAs(page, PERSONAS.goran, { returnTo: CLUB });
  await page.getByTestId("club-sharing-turn").click();
  await expect(page.getByTestId("club-sharing-state")).toContainText("kan inte dela");
  await context.close();
});
