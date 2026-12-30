// SPDX-License-Identifier: AGPL-3.0-only
// A plan for one person's development (P3.41, ADR 0103) on the demo data, one
// step after the other: Anna, Elsa (9) and Sara in Elsa's plan with F2017,
// the plan's conversation, Erik's yes and end of a plan for Maja, the team's
// switch and the club's.

import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, openInGroup, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const MINE = "/me/development";
const TEAM = `/groups/${GROUPS.svkF2017}/development-plans`;
const CLUB = `/clubs/${CLUBS.svk}/development-plans`;
const PROPOSAL = "Ropa ”min” när bollen är din";
const WORDS = "Nu ropar du före passningen. Prova att göra det högre.";

async function openElsasPlan(page: Page): Promise<string> {
  await page.getByTestId("development-open").click();
  await expect(page.getByTestId("development-plan")).toBeVisible();
  return new URL(page.url()).pathname;
}
let plan = "";

test("a guardian finds the child's plan, sees who reads it and says yes to a goal", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/profile" });
  await page.getByTestId("my-pages").getByRole("link", { name: "Min utveckling" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Elsa Lindqvist");
  await expect(page.getByTestId("development-free")).toContainText("Ingen måste ha en plan");
  plan = await openElsasPlan(page);

  await page.getByTestId("plan-readers-open").click();
  const readers = page.getByTestId("plan-readers");
  for (const name of ["Elsa Lindqvist", "Anna Lindqvist", "Sara Ahmed", "Erik Johansson"]) {
    await expect(readers).toContainText(name);
  }
  await expect(page.getByTestId("goal-active-card")).toHaveCount(1);
  const proposal = page.getByTestId("goal-proposed-card").filter({ hasText: PROPOSAL });
  await expect(proposal).toContainText("Föreslaget av Sara Ahmed");
  await proposal.getByTestId("goal-active").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("goal-active-card")).toHaveCount(2);
  await expect(page.getByTestId("goal-proposed-card")).toHaveCount(0);
});

test("the child reads the same plan, writes and changes her words, and proposes", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.elsa, { returnTo: MINE });
  expect(await openElsasPlan(page)).toBe(plan);
  await expect(page.getByTestId("plan-before").first()).toContainText("Dina vårdnadshavare läser");
  await page.getByTestId("plan-talk").click();
  await expect(page.getByRole("main")).toContainText("116 111");
  // Under 13 a guardian says yes; she proposes.
  await expect(page.getByTestId("goal-reached")).toHaveCount(0);
  await expect(page.getByTestId("plan-end-open")).toHaveCount(0);

  await page.getByTestId("followup-open").click();
  await page.getByTestId("followup-text").fill("Jag ropade i går");
  await page.getByTestId("followup-save").click();
  const mine = page.getByTestId("followup").filter({ hasText: "Jag ropade i går" });
  await expect(mine).toHaveCount(1);
  await mine.getByTestId("followup-change-open").click();
  await mine.getByTestId("followup-change-text").fill("Jag ropade i går och i dag");
  await mine.getByTestId("followup-change").click();
  await expect(page.getByTestId("followups")).toContainText("i går och i dag");

  await page.getByTestId("goal-new").click();
  await page.getByTestId("goal-text").fill("Serva över nätet");
  await page.getByTestId("goal-save").click();
  await expect(page.getByTestId("goal-proposed-card")).toContainText("Föreslaget av dig");
});

test("a leader opens the team's plans, keeps a draft and gives it", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await openInGroup(page, "members", "development-plans");
  await expect(page.getByTestId("team-plans-rule")).toContainText("frivilligt");
  await page.getByTestId("team-plan").getByRole("link", { name: "Elsa Lindqvist" }).click();
  await expect(page.getByTestId("plan-before").first()).toContainText("vårdnadshavarna läser");
  // What the leader may not do is not there.
  for (const id of ["goal-active", "plan-teams", "plan-download", "plan-end-open"]) {
    await expect(page.getByTestId(id)).toHaveCount(0);
  }
  await page.getByTestId("followup-open").click();
  await page.getByTestId("followup-text").fill(WORDS);
  await page.getByTestId("followup-save-draft").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  // Opened again, also by somebody who comes back to it later.
  await page.goto(plan);
  await expect(page.getByTestId("followup-draft")).toContainText("Bara du ser utkastet");
  await expect(page.getByTestId("followups")).not.toContainText(WORDS);
  await page.getByTestId("followup-save").click();
  await expect(page.getByTestId("followups")).toContainText(WORDS);
  await expect(page.getByTestId("followup-draft")).toHaveCount(0);
});

test("an exercise of the training library is put under a goal and read there", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: plan });
  await page.getByTestId("goal-new").click();
  await page.getByTestId("goal-text").fill("Röra sig till bollen");
  await page.getByTestId("goal-exercise").selectOption({ index: 1 });
  await page.getByTestId("goal-save").click();
  const goal = page.getByTestId("goal-proposed-card").filter({ hasText: "Röra sig till bollen" });
  await goal.locator('a[href*="/exercises/"]').click();
  await expect(page.getByTestId("goal-exercise")).toBeVisible();
  await page.goto(plan);
  await goal.getByTestId("goal-remove").click();
  await expect(goal).toHaveCount(0);
});

test("whoever does not read the plan gets the page that does not exist", async ({ page }) => {
  await loginAs(page, PERSONAS.karin);
  expect((await page.goto(plan))?.status()).toBe(404);
  expect((await page.goto(MINE))?.status()).toBe(404);
  await page.goto("/me/profile");
  await expect(page.getByRole("link", { name: "Min utveckling" })).toHaveCount(0);
});

test("the conversation is read and written in by all who read the plan, and new is said", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.elsa, { returnTo: plan });
  await expect(page.getByTestId("plan-conversation-new")).toContainText("2 nya");
  await page.getByTestId("plan-conversation").click();
  await expect(page.getByTestId("development-conversation")).toBeVisible();
  await expect(page.getByTestId("message").first()).toContainText("Sara Ahmed");
  await expect(page.getByTestId("plan-before")).toContainText("Dina vårdnadshavare läser");
  await page.getByTestId("message-text").fill("Hur övar jag hemma?");
  await page.getByTestId("message-goal").selectOption({ index: 1 });
  await page.getByTestId("message-send").click();
  const mine = page.getByTestId("message").filter({ hasText: "Hur övar jag hemma?" });
  await expect(mine).toContainText("Om målet:");
  await expect(mine.getByTestId("message-report-open")).toHaveCount(0);

  await mine.getByTestId("message-change-open").click();
  await mine.getByTestId("message-change-text").fill("Hur övar jag hemma utan nät?");
  await mine.getByTestId("message-change").click();
  await expect(page.getByTestId("notice")).toContainText("ändrat");
  const changed = page.getByTestId("message").filter({ hasText: "utan nät?" });
  await expect(changed).toContainText("redigerat");
  await changed.getByTestId("message-earlier").click();
  await expect(changed).toContainText("Hur övar jag hemma?");

  await page.goto(plan);
  await expect(page.getByTestId("plan-conversation-new")).toContainText("Skriv med dem");
});

test("a leader answers, takes back a message, and another's can be reported", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `${plan}/conversation` });
  await expect(page.getByTestId("plan-before")).toContainText("vårdnadshavarna läser");
  for (const words of ["Kasta mot en vägg", "Fel ruta"]) {
    await page.getByTestId("message-text").fill(words);
    await page.getByTestId("message-send").click();
    await expect(page.getByTestId("message").first()).toContainText(words);
  }
  const wrong = page.getByTestId("message").first();
  await wrong.getByTestId("message-remove-open").click();
  await wrong.getByTestId("message-remove").click();
  await expect(page.getByTestId("notice")).toContainText("borttaget");
  await expect(page.getByTestId("messages")).not.toContainText("Fel ruta");

  await loginAs(page, PERSONAS.anna, { returnTo: `${plan}/conversation` });
  await expect(page.getByTestId("messages")).not.toContainText("Fel ruta");
  const saras = page.getByTestId("message").filter({ hasText: "Kasta mot en vägg" });
  await saras.getByTestId("message-report-open").click();
  await saras.getByTestId("message-report-reason").selectOption("other");
  await saras.getByTestId("message-report").click();
  await expect(page.getByTestId("notice")).toContainText("trygghetsansvariga har fått");

  await loginAs(page, PERSONAS.karin);
  expect((await page.goto(`${plan}/conversation`))?.status()).toBe(404);
});

test("a yes to an offer needs the whole text read and the child asked; the end is one step", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.erik, { returnTo: MINE });
  await expect(page.getByTestId("development-offer")).toContainText("Maja Johansson");
  await page.getByTestId("offer-read").click();
  await expect(page.getByTestId("plan-consent")).not.toBeEmpty();
  await page.getByTestId("plan-child-asked").check();
  await page.getByTestId("plan-yes").click();
  await expect(page.getByTestId("development-plan")).toBeVisible();
  await expect(page.getByTestId("plan-team")).toContainText("F2017");

  const downloading = page.waitForEvent("download");
  await page.getByTestId("plan-download").click();
  expect((await downloading).suggestedFilename()).toMatch(/^plan-.*\.txt$/);

  await page.getByTestId("team-remove-open").click();
  await page.getByTestId("team-remove").click();
  await expect(page.getByTestId("plan-team")).toHaveCount(0);
  await page.getByTestId("team-add-open").click();
  await page.getByTestId("team-add").click();
  await expect(page.getByTestId("plan-team")).toHaveCount(1);

  await page.getByTestId("plan-end-open").click();
  await page.getByTestId("plan-end").click();
  await expect(page.getByTestId("plan-read-only")).toContainText("Ingen ledare kan läsa den");
  await expect(page.getByTestId("plan-start-again")).toBeVisible();
  await expect(page.getByTestId("followup-open")).toHaveCount(0);
});

test("an offer is sent, and nothing tells how it was answered", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: TEAM });
  await page.getByTestId("offer-person").selectOption({ index: 1 });
  await page.getByTestId("offer-send").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("sent-offers")).toBeVisible();
  await expect(page.getByRole("main")).toContainText("Du får inte veta om någon har tackat nej");
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("the plan can be read and written in", async ({ page }) => {
    await loginAs(page, PERSONAS.anna, { returnTo: MINE });
    await openElsasPlan(page);
    await page.getByTestId("followup-open").click();
    await page.getByTestId("followup-text").fill("Skrivet utan skript");
    await page.getByTestId("followup-save").click();
    await expect(page.getByTestId("followups")).toContainText("Skrivet utan skript");

    await page.getByTestId("plan-conversation").click();
    await page.getByTestId("message-text").fill("Också utan skript");
    await page.getByTestId("message-send").click();
    const mine = page.getByTestId("message").filter({ hasText: "Också utan skript" });
    await mine.getByTestId("message-remove-open").click();
    await mine.getByTestId("message-remove").click();
    await expect(page.getByTestId("message").first()).toContainText("Meddelandet togs bort");
  });
});

test("the team turns it off and on: the leaders stop reading, the family does not", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.sara, { returnTo: TEAM });
  await page.getByTestId("team-plans-off-open").click();
  await page.getByTestId("team-plans-off").click();
  await expect(page.getByTestId("team-plans-state")).toContainText("använder inte");
  await expect(page.getByTestId("team-plan")).toHaveCount(0);
  expect((await page.goto(plan))?.status()).toBe(404);

  await loginAs(page, PERSONAS.anna, { returnTo: plan });
  await expect(page.getByTestId("plan-read-only")).toBeVisible();
  await expect(page.getByTestId("followup-open")).toHaveCount(0);

  await loginAs(page, PERSONAS.sara, { returnTo: TEAM });
  await page.getByTestId("team-plans-on").click();
  await expect(page.getByTestId("team-plan").first()).toBeVisible();
});

test("the club's switch hides it all from the team, and asks for an assessment", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.anna, { returnTo: CLUB });
  await expect(page.getByTestId("club-plans-state")).toContainText("Lagen får använda");
  await page.getByTestId("club-plans-off-open").click();
  await page.getByTestId("club-plans-off").click();
  await expect(page.getByTestId("club-plans-state")).toContainText("använder inte");
  await loginAs(page, PERSONAS.sara, { returnTo: `/groups/${GROUPS.svkF2017}/members` });
  await expect(page.getByTestId("group-row-development-plans")).toHaveCount(0);
  expect((await page.goto(TEAM))?.status()).toBe(404);

  await loginAs(page, PERSONAS.anna, { returnTo: CLUB });
  const gate = page.getByTestId("gate-development_plans");
  await gate.locator("summary").click();
  await gate.getByTestId("gate-reason").fill("Styrelsen gör bedömningen i januari.");
  await gate.getByTestId("gate-anyway").click();
  await expect(page.getByTestId("club-plans-state")).toContainText("Lagen får använda");
});
