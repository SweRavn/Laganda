// SPDX-License-Identifier: AGPL-3.0-only
// Programmes that a leader gives (P3.38 part B) on the demo data, one step
// after the other: Ahmed gives IKN P2012 one, Oskar (14) puts it aside and
// adds it, Anna reads it and chooses nothing, Ahmed changes it and Oskar takes
// the new one. Then one for Oskar alone: Göran turns it on, Karin gives the
// coaches the permission, Oskar agrees, somebody reports it and Karin closes
// the case. In the end everything is as it was.

import { expect, type Page, test } from "@playwright/test";

import { axe } from "./helpers.ts";
import { CLUBS, GROUPS, loginAs, openInGroup, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const GROUP = `/groups/${GROUPS.iknP2012}`;
const LIST = `${GROUP}/given-programmes`;
const CLUB = `/clubs/${CLUBS.ikn}/workout-sharing`;
const PERMISSION = "Ge träningsprogram till en person";
const stamp = Date.now().toString(36);
const TEAM = `Hemma ${stamp}`;
const ONE = `Tillbaka ${stamp}`;
/** The leader's own page of each. */
let team = "";
let one = "";

const serious = async (page: Page) =>
  (await axe(page)).violations.filter((v) => v.impact === "serious" || v.impact === "critical");
const mine = (page: Page, title: string) =>
  page.getByTestId("given-to-me").filter({ hasText: title });
const listed = (page: Page, title: string) =>
  page.getByTestId("programmes").getByRole("listitem").filter({ hasText: title });
const pathOf = (page: Page) => new URL(page.url()).pathname;

async function write(page: Page, title: string): Promise<void> {
  await page.getByTestId("programme-title").fill(title);
  await page.getByTestId("session-title").first().fill("Ben");
  const exercise = page.getByTestId("exercise").first();
  await exercise.getByTestId("exercise-name").fill("Knäböj");
  await exercise.getByTestId("planned-count").fill("3");
  await exercise.getByTestId("planned-reps").fill("10");
}

/** Gives the coaches of IK Norrbacka the permission, or takes it away. */
async function coachesWriteToOne(page: Page, may: boolean): Promise<void> {
  await loginAs(page, PERSONAS.karin, { returnTo: `/clubs/${CLUBS.ikn}/roles`, mfa: true });
  await page.getByRole("link", { name: "Huvudtränare", exact: true }).click();
  const form = page.getByTestId("role-form");
  await form.getByLabel(PERMISSION).setChecked(may);
  await form.getByRole("button", { name: "Förhandsgranska ändringen" }).click();
  await page.getByTestId("role-preview").getByRole("button", { name: "Spara ändringen" }).click();
  await expect(page.getByText("Ändringen är sparad.")).toBeVisible();
}

test("a leader gives the group a programme, and is told no more than that", async ({ page }) => {
  await loginAs(page, PERSONAS.ahmed, { returnTo: GROUP });
  await openInGroup(page, "activities", "given-programmes");
  await expect(page.getByTestId("given-intro")).toContainText("aldrig vilka de är");
  // Nobody has let him write to one person.
  await expect(page.getByTestId("given-kinds")).toHaveCount(0);
  await page.getByTestId("given-new").click();
  await expect(page.getByTestId("given-whom")).toHaveCount(0);
  await write(page, TEAM);
  expect(await serious(page)).toEqual([]);
  await page.getByTestId("programme-save").click();
  await expect(page.getByTestId("notice")).toContainText("Programmet är givet");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(TEAM);
  await expect(page.getByTestId("given-not-care")).toContainText("inte sjukvård");
  await expect(page.getByTestId("programme-exercise")).toContainText("3 × 10 gånger");
  await expect(page.getByTestId("programme-start")).toHaveCount(0);
  await expect(page.getByTestId("given-added-by")).toHaveCount(0);
  expect(await serious(page)).toEqual([]);
  team = pathOf(page);
});

test("whoever gets it puts it aside, and adds it later as a copy of their own", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: "/me/training" });
  await expect(mine(page, TEAM)).toContainText("Program från Ahmed Yilmaz");
  await mine(page, TEAM).getByTestId("given-not-now").click();
  await expect(page.getByTestId("notice")).toContainText("Program till senare");
  await expect(page.getByTestId("given-put_aside")).toContainText(TEAM);
  await page.goto("/me/training/programmes");
  await page.getByTestId("given-put_aside").getByRole("link", { name: TEAM, exact: true }).click();
  await expect(page.getByTestId("given-free")).toContainText("ingen ledare får veta");
  await expect(page.getByTestId("given-consent")).toHaveCount(0);
  expect(await serious(page)).toEqual([]);
  await page.getByTestId("given-add").click();

  await expect(page.getByTestId("notice")).toContainText("ditt eget exemplar");
  await expect(page.getByTestId("given-author")).toContainText("Skrivet av Ahmed Yilmaz");
  await expect(page.getByTestId("programme-start")).toBeVisible();
  await expect(page.getByTestId("programme-edit")).toHaveCount(0);
  const copy = pathOf(page);
  await page.goto(`${copy}/edit`);
  await expect(page).toHaveURL(new RegExp(`${copy}$`));
  expect(await serious(page)).toEqual([]);
});

test("a guardian of somebody from 13 reads it, and chooses nothing", async ({ page }) => {
  const child = PERSONAS.oskar.id;
  await loginAs(page, PERSONAS.anna, { returnTo: `/me/training/programmes?person=${child}` });
  await expect(listed(page, TEAM)).toContainText("Skrivet av Ahmed Yilmaz");
  await expect(listed(page, TEAM)).not.toContainText("gjort");
  await listed(page, TEAM).getByRole("link").click();
  await expect(page.getByTestId("programme-exercise")).toContainText("Knäböj");
  await expect(page.getByRole("main")).not.toContainText("Inte gjort än");
  await expect(page.getByTestId("programme-start")).toHaveCount(0);
  await expect(page.getByTestId("programme-delete-open")).toHaveCount(0);
});

test("one who added it keeps theirs until they choose the new one", async ({ page }) => {
  await loginAs(page, PERSONAS.ahmed, { returnTo: team });
  // One has added it: too few to be said.
  await expect(page.getByTestId("given-added-by")).toHaveCount(0);
  await page.getByTestId("given-edit").click();
  await expect(page.getByTestId("change-about")).toContainText("behåller sitt");
  await page.getByTestId("exercise-name").first().fill("Utfall");
  await page.getByTestId("programme-save").click();
  await expect(page.getByTestId("notice")).toContainText("Programmet är ändrat");

  await loginAs(page, PERSONAS.oskar, { returnTo: "/me/training/programmes" });
  await expect(listed(page, TEAM).getByTestId("programme-newer")).toBeVisible();
  await listed(page, TEAM).getByRole("link").click();
  await expect(page.getByTestId("programme-exercise")).toContainText("Knäböj");
  await page.getByTestId("programme-newer-show").click();
  await expect(page.getByTestId("programme-exercise")).toContainText("Utfall");
  await page.getByTestId("given-add").click();
  await expect(page.getByTestId("notice")).toContainText("nya versionen");
  await expect(page.getByTestId("programme-exercise")).toContainText("Utfall");
  await expect(page.getByTestId("programme-newer")).toHaveCount(0);
});

test("the club lets leaders write to one person, with an assessment or a reason", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.goran, { returnTo: CLUB });
  const state = page.getByTestId("club-person-programmes-state");
  await expect(state).toContainText("kan inte ge program");
  await expect(page.getByTestId("club-person-programmes-role")).toContainText(PERMISSION);
  const gate = page.getByTestId("gate-person_programmes");
  await gate.locator("summary").click();
  await gate.getByTestId("gate-reason").fill("Vi gör bedömningen nästa vecka.");
  await gate.getByTestId("gate-anyway").click();
  await expect(state).toContainText("kan ge program till en person");
  expect(await serious(page)).toEqual([]);
  await coachesWriteToOne(page, true);
});

test("one for one person is added only with a yes, also without scripts", async ({
  browser,
  page,
}) => {
  await loginAs(page, PERSONAS.ahmed, { returnTo: LIST });
  await page.getByTestId("given-kinds").getByRole("link", { name: "Till en person" }).click();
  await expect(page.getByTestId("given-intro")).toContainText("Bara du och personen");
  await page.getByTestId("given-new").click();
  await expect(page.getByTestId("give-about")).toContainText("Skriv ingen diagnos");
  await page.getByTestId("given-whom").selectOption({ label: PERSONAS.oskar.name });
  await write(page, ONE);
  await page.getByTestId("programme-save").click();
  await expect(page.getByTestId("given-to")).toContainText("Till Oskar Lindqvist");
  await expect(page.getByTestId("given-added-by")).toHaveCount(0);
  one = pathOf(page);

  // To anybody else there is no such programme.
  await loginAs(page, PERSONAS.karin, { returnTo: "/" });
  expect((await page.goto(one))?.status()).toBe(404);

  const context = await browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  await loginAs(plain, PERSONAS.oskar, { returnTo: "/me/training" });
  await expect(mine(plain, ONE)).toContainText("Bara till dig");
  await mine(plain, ONE).getByRole("link", { name: ONE, exact: true }).click();
  await expect(plain.getByTestId("given-consent")).toContainText("Det är frivilligt");
  // The browser asks for the box itself; whatever is sent, the server does too.
  await plain.getByTestId("given-yes").check();
  await plain.getByTestId("given-add").click();
  await expect(plain.getByTestId("notice")).toContainText("ditt eget exemplar");
  await context.close();

  await loginAs(page, PERSONAS.ahmed, { returnTo: one });
  await expect(page.getByTestId("given-added-by")).toContainText("Oskar Lindqvist har lagt till");
});

test("a reported one is hidden for everybody until an officer has looked at it", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: "/me/training/programmes" });
  await listed(page, ONE).getByRole("link").click();
  await page.getByTestId("given-report-open").click();
  await page.getByRole("radio", { name: "Något annat" }).check();
  await page.getByTestId("given-report").click();
  await expect(page.getByTestId("notice")).toContainText("Tack");
  await expect(listed(page, ONE)).toHaveCount(0);
  await expect(page.getByTestId("programmes-under-review")).toContainText("visas inte just nu");

  await loginAs(page, PERSONAS.ahmed, { returnTo: "/" });
  expect((await page.goto(one))?.status()).toBe(404);

  await loginAs(page, PERSONAS.karin, {
    returnTo: `/clubs/${CLUBS.ikn}/safeguarding/given-programmes`,
    mfa: true,
  });
  await expect(page.getByTestId("given-reports")).not.toContainText(ONE);
  await page.getByTestId("given-report-row").first().getByRole("link").click();
  await expect(page.getByTestId("given-report-content")).toContainText(ONE);
  await expect(page.getByTestId("given-report-facts")).toContainText("Ahmed Yilmaz");
  expect(await serious(page)).toEqual([]);
  // What cannot be undone is asked about once more.
  await page.getByRole("radio", { name: "Hela programmet tas bort" }).check();
  await page.getByTestId("given-report-close").click();
  await expect(page.getByTestId("given-sure-needed")).toBeVisible();
  await page.getByRole("radio", { name: "Ingen åtgärd" }).check();
  await page.getByTestId("given-report-close").click();
  await expect(page.getByTestId("given-report-facts")).toContainText("Programmet visas igen");
  await expect(page.getByTestId("given-report-close")).toHaveCount(0);

  await loginAs(page, PERSONAS.ahmed, { returnTo: one });
  await expect(page.getByRole("heading", { level: 1 })).toContainText(ONE);
});

test("the copy goes, and with it what the leader read; the rest is taken back", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: "/me/training/programmes" });
  for (const [title, says] of [
    [ONE, "kan ledaren inte heller läsa"],
    [TEAM, "lägga till igen så länge"],
  ] as const) {
    await listed(page, title).getByRole("link").click();
    await page.getByTestId("programme-delete-open").click();
    await expect(page.locator("details[open]")).toContainText(says);
    await page.getByTestId("programme-delete-confirm").click();
    await expect(page.getByTestId("notice")).toContainText("borttaget");
  }
  await loginAs(page, PERSONAS.ahmed, { returnTo: team });
  await page.getByTestId("given-take-back-open").click();
  await page.getByTestId("given-take-back").click();
  await expect(page.getByTestId("notice")).toContainText("taget tillbaka");
  expect((await page.goto(one))?.status()).toBe(404);

  await coachesWriteToOne(page, false);
  await loginAs(page, PERSONAS.goran, { returnTo: CLUB });
  await page.getByTestId("club-person-programmes-turn").click();
  await expect(page.getByTestId("club-person-programmes-state")).toContainText("kan inte ge");
});
