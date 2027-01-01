// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E) on the demo data, one step after the
// other: Oskar and Liam (14, IKN P2012) say yes, Liam asks, Oskar answers and
// shows a workout, they cheer and write, Oskar reports and Karin closes it;
// Anna reads and changes nothing; Johan and Lars, both grown up, become
// friends by a code and a report between them goes to the operators. Between
// both pairs programmes are given (P3.38 part C): put aside, added, newer,
// taken back and reported. Last, without scripts, it all ends, and everything
// is as it was.

import { type Browser, expect, type Page, test } from "@playwright/test";

import { axe, scanQrCode } from "./helpers.ts";
import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const FRIENDS = "/me/training/friends";
const FEED = `${FRIENDS}/workouts`;
const [HELLO, ANSWER, RUDE] = ["Nice run!", "Tack! Kör vi på lördag?", "You are so slow."];

const PROGRAMMES = "/me/training/programmes";
const SHARED = `${FRIENDS}/programmes`;
const stamp = Date.now().toString(36);
const [HOME, OUTSIDE] = [`Hemma ${stamp}`, `Ute ${stamp}`];
/** Oskar's own programme, and Johan's. */
let home = "";
let outside = "";

const serious = async (page: Page) =>
  (await axe(page)).violations.filter((v) => v.impact === "serious" || v.impact === "critical");
const writeProgramme = async (page: Page, title: string) => {
  await page.goto(`${PROGRAMMES}/new`);
  await page.getByTestId("programme-title").fill(title);
  await page.getByTestId("session-title").first().fill("Ben");
  await page.getByTestId("exercise-name").first().fill("Knäböj");
  await page.getByTestId("programme-save").click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
  return new URL(page.url()).pathname;
};
const reportProgramme = async (page: Page) => {
  await page.getByTestId("friend-programme-report-open").click();
  await page.locator('input[name="reason"]').first().check();
  await page.getByTestId("friend-programme-report").click();
  await expect(page.getByTestId("notice")).toBeVisible();
};

const latest = async (page: Page) => {
  await page.goto("/me/training?unit=month");
  if ((await page.getByTestId("training-workout").count()) === 0) {
    await page.getByTestId("training-earlier").click();
  }
  await page.getByTestId("training-workout").first().getByRole("link").click();
  await expect(page.getByTestId("workout-audience")).toBeVisible();
};
const write = async (page: Page, text: string) => {
  await page.getByTestId("friend-comment-open").first().click();
  await page.getByTestId("friend-comment-text").first().fill(text);
  await page.getByTestId("friend-comment-send").first().click();
  await expect(page.getByTestId("friend-comment").filter({ hasText: text })).toBeVisible();
};
const report = async (page: Page, text: string) => {
  const comment = page.getByTestId("friend-comment").filter({ hasText: text });
  await comment.getByTestId("friend-comment-report-open").click();
  await comment.getByRole("radio").first().check();
  await comment.getByTestId("friend-comment-report").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(comment).toHaveCount(0);
};
/** Removes the comment and closes the case. */
const close = async (page: Page, text: string) => {
  const reported = page.getByTestId("friend-report").filter({ hasText: text });
  await reported.getByTestId("friend-report-open").click();
  await reported.locator('input[value="comment_removed"]').check();
  await reported.getByTestId("friend-report-close").click();
  await expect(reported).toHaveCount(0);
};
const withoutScripts = async (browser: Browser) =>
  (await browser.newContext({ javaScriptEnabled: false })).newPage();

test("the consent comes first, and shows nothing by itself", async ({ page }) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: "/me/training" });
  await page.getByTestId("training-friends").click();
  await expect(page.getByTestId("friends-consent")).toContainText("samma lag");
  await expect(page.getByTestId("friends-consent")).toContainText("vårdnadshavare");
  await expect(page.getByTestId("friend-code-show")).toHaveCount(0);
  await page.getByTestId("friends-consent-give").click();
  await expect(page.getByTestId("notice")).toContainText("förrän du väljer det");
  await expect(page.getByTestId("friends-scope-none")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("friends-look")).toContainText("puls");
  await expect(page.getByTestId("friends-none")).toBeVisible();
});

test("somebody in the team is asked, and answers", async ({ page }) => {
  await loginAs(page, PERSONAS.liam, { returnTo: FRIENDS });
  await expect(page.getByTestId("friends-needs-training")).toBeVisible();
  await page.goto("/me/training");
  await page.getByTestId("training-consent-give").click();
  await expect(page.getByTestId("training-title")).toBeVisible();
  await page.goto(FRIENDS);
  await page.getByTestId("friends-consent-give").click();
  await page.getByTestId("friends-ask").click();
  // Named after the year they were born, which moves with the demo data.
  await page
    .getByTestId("friend-teams")
    .getByRole("link", { name: /^P\d{4}/ })
    .click();
  const oskar = page.getByTestId("friend-candidate").filter({ hasText: "Oskar Lindqvist" });
  await oskar.getByTestId("friend-ask").click();
  await expect(oskar.getByTestId("friend-candidate-state")).toBeVisible();
  await page.goto(FRIENDS);
  await expect(page.getByTestId("friend-sent")).toContainText("Oskar Lindqvist");

  await loginAs(page, PERSONAS.oskar, { returnTo: FRIENDS });
  await expect(page.getByTestId("friend-question")).toContainText("Liam Yilmaz");
  await page.getByTestId("friend-answer-yes").click();
  await expect(page.getByTestId("friend")).toContainText("Liam Yilmaz");
  await expect(page.getByTestId("friend-question")).toHaveCount(0);
});

test("a workout is shown to friends with one tap", async ({ page }) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: "/me/training" });
  await latest(page);
  await expect(page.getByTestId("workout-friends-shown")).toContainText("ser inte");
  await page.getByTestId("workout-to-friends").click();
  await page.getByTestId("friends-scope-chosen").click();
  await expect(page.getByTestId("friends-scope-chosen")).toHaveAttribute("aria-pressed", "true");
  await latest(page);
  await page.getByTestId("workout-friends-shared").click();
  await expect(page.getByTestId("workout-friends-shown")).toContainText("Dina vänner ser");
  await expect(page.getByTestId("workout-audience")).toContainText("dina vänner");
});

test("a friend reads, cheers and writes, and is told nothing of what is not there", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.liam, { returnTo: FEED });
  const row = page.getByTestId("friend-feed-workout");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Oskar Lindqvist");
  await row.getByRole("link").click();
  const cheer = page.getByTestId("friend-cheer");
  await cheer.click();
  await expect(cheer).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("main")).not.toContainText("Pulse");
  // Who reads is said where one writes, before anything is written.
  await page.getByTestId("friend-comment-open").click();
  await expect(page.getByTestId("friend-comment-reads")).toContainText("guardians");
  await page.getByTestId("friend-comment-open").click();
  await write(page, HELLO);
  await write(page, RUDE);
});

test("the person sees who cheered, answers and reports; an officer closes the case", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: "/me/training" });
  await latest(page);
  await expect(page.getByTestId("workout-cheers")).toContainText("Liam Yilmaz");
  await expect(page.getByTestId("friend-thread")).toContainText(HELLO);
  await write(page, ANSWER);
  await report(page, RUDE);

  await loginAs(page, PERSONAS.karin, {
    returnTo: `/clubs/${CLUBS.ikn}/safeguarding/friend-comments`,
    mfa: true,
  });
  await expect(page.getByTestId("friend-report")).toContainText("Liam Yilmaz");
  await close(page, RUDE);
});

test("a guardian reads all of it, and can only report", async ({ page }) => {
  const child = `person=${PERSONAS.oskar.id}`;
  await loginAs(page, PERSONAS.anna, { returnTo: `${FRIENDS}?${child}` });
  await expect(page.getByTestId("friends-intro")).toContainText("Oskar Lindqvist bestämmer själv");
  await expect(page.getByTestId("friend")).toContainText("Liam Yilmaz");
  await expect(page.getByTestId("friends-scope")).toContainText("ett i taget");
  for (const change of [
    "friend-end-open",
    "friends-scope-all",
    "friend-code-show",
    "friends-ask",
    "friends-withdraw-open",
  ]) {
    await expect(page.getByTestId(change)).toHaveCount(0);
  }
  await page.goto(`/me/training?${child}&unit=month`);
  if ((await page.getByTestId("training-workout").count()) === 0) {
    await page.getByTestId("training-earlier").click();
  }
  await page.getByTestId("training-workout").first().getByRole("link").click();
  const thread = page.getByTestId("friend-thread");
  await expect(thread).toContainText(HELLO);
  await expect(thread).toContainText(ANSWER);
  await expect(page.getByTestId("friend-comment-open")).toHaveCount(0);
  await expect(page.getByTestId("friend-comment-remove-open")).toHaveCount(0);
  await expect(page.getByTestId("workout-friends-left_out")).toHaveCount(0);
  await expect(thread.getByTestId("friend-comment-report-open").first()).toBeVisible();
});

test("two grown-ups become friends by a code that no address keeps", async ({ page }) => {
  await loginAs(page, PERSONAS.johan, { returnTo: "/me/training" });
  await page.getByTestId("training-consent-give").click();
  await expect(page.getByTestId("training-title")).toBeVisible();
  await page.goto("/me/training/new?form=run");
  await page.getByTestId("workout-distance").fill("5,2");
  await page.getByTestId("workout-minutes").fill("28");
  await page.getByTestId("workout-save").click();
  await expect(page.getByTestId("notice")).toContainText("sparat");
  await page.goto(FRIENDS);
  await page.getByTestId("friends-consent-give").click();
  await page.getByTestId("friends-scope-all").click();
  await expect(page.getByTestId("friends-scope-all")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("friend-code-name")).toContainText("ser ditt namn");
  await page.getByTestId("friend-code-show").click();
  const link = (await page.getByTestId("friend-code-link").textContent())!.trim();
  expect(await scanQrCode(page)).toBe(link);
  // Shown once: after this nobody can read it again.
  await page.reload();
  await expect(page.getByTestId("friend-code-until")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(link);

  await loginAs(page, PERSONAS.lars, { returnTo: "/me/training" });
  await page.getByTestId("training-consent-give").click();
  await expect(page.getByTestId("training-title")).toBeVisible();
  const { pathname, hash } = new URL(link);
  await page.goto(`${pathname}${hash}`);
  // Gone from the address, and here still when the text has been agreed to.
  await expect(page.getByTestId("friend-code-waits")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await page.getByTestId("friends-consent-give").click();
  await expect(page.getByTestId("friend-code-means")).toBeVisible();
  await expect(page.getByTestId("friend-code-field")).toHaveValue(hash.slice(1));
  await page.getByTestId("friend-code-use").click();
  await expect(page.getByTestId("friend")).toContainText("Johan Nilsson");
  expect(page.url()).not.toContain(hash.slice(1));

  await page.getByTestId("friend-workouts").click();
  await page.getByTestId("friend-feed-workout").getByRole("link").click();
  await expect(page.getByTestId("friend-workout-facts")).toContainText("5,2 km");
  await write(page, "Var det alt?");
});

test("between grown-ups a report goes to the operators", async ({ page }) => {
  await loginAs(page, PERSONAS.johan, { returnTo: "/me/training" });
  await latest(page);
  await report(page, "Var det alt?");
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/training-friends", mfa: true });
  const reported = page.getByTestId("friend-report");
  await expect(reported).toContainText("Lars Haugen");
  await expect(page.getByTestId("ops-friend-comments")).not.toContainText("Johan Nilsson");
  await close(page, "Var det alt?");
});

test("a programme is given to a friend, and what follows is said before", async ({ page }) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: PROGRAMMES });
  home = await writeProgramme(page, HOME);
  await page.getByTestId("programme-give").click();
  await expect(page.getByTestId("give-guardians")).toContainText("vårdnadshavare läser");
  await expect(page.getByTestId("give-about")).toContainText("Bilder och filmer stannar hos dig");
  await expect(page.getByTestId("give-about")).toContainText("Du får inte veta");
  expect(await serious(page)).toEqual([]);
  await page.getByTestId("friend-programme-give").click();
  await expect(page.getByTestId("give-nobody")).toBeVisible();
  await page.getByLabel("Liam Yilmaz").check();
  await page.getByTestId("friend-programme-give").click();
  await expect(page.getByTestId("notice")).toContainText("Du har gett programmet");
  await expect(page.getByTestId("given-to-friend")).toContainText("Liam Yilmaz");
  await expect(page.getByTestId("friend-programme-newest")).toHaveCount(0);
  await page.getByTestId("give-all").click();
  await expect(page.getByTestId("given-to-friend")).toContainText(HOME);
  expect(await serious(page)).toEqual([]);
});

test("the friend puts it aside, adds it and cannot change it or give it further", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.liam, { returnTo: PROGRAMMES });
  const offer = page.getByTestId("from-friend").filter({ hasText: HOME });
  await expect(offer).toContainText("Programme from Oskar Lindqvist");
  await offer.getByTestId("friend-programme-not-now").click();
  await expect(page.getByTestId("notice")).toContainText("Programmes from friends for later");
  await page.goto(SHARED);
  await page.getByTestId("from-friends-put_aside").getByRole("link", { name: HOME }).last().click();
  await expect(page.getByTestId("friend-programme-free")).toContainText("is not told");
  await expect(page.getByTestId("friend-programme-not-now")).toHaveCount(0);
  await expect(page.getByTestId("programme-exercise")).toContainText("Knäböj");
  expect(await serious(page)).toEqual([]);
  await page.getByTestId("friend-programme-add").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("programme-from-friend")).toContainText(
    "Programme from Oskar Lindqvist",
  );
  await expect(page.getByTestId("programme-start")).toBeVisible();
  await expect(page.getByTestId("programme-edit")).toHaveCount(0);
  await expect(page.getByTestId("programme-give")).toHaveCount(0);
  const copy = new URL(page.url()).pathname;
  for (const way of ["edit", "give"]) {
    await page.goto(`${copy}/${way}`);
    await expect(page).toHaveURL(new RegExp(`${copy}$`));
  }
});

test("the giver is told nothing, and gives the newest version", async ({ page }) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: home });
  await page.getByTestId("programme-edit").click();
  await page.getByTestId("exercise-name").first().fill("Utfall");
  await page.getByTestId("programme-save").click();
  await expect(page.getByTestId("programme-exercise")).toContainText("Utfall");
  await page.goto(`${home}/give`);
  await expect(page.getByTestId("given-to-friend")).not.toContainText("har lagt till");
  await page.getByTestId("friend-programme-newest").click();
  await expect(page.getByTestId("notice")).toContainText("nyaste versionen");
  await expect(page.getByTestId("friend-programme-newest")).toHaveCount(0);

  await loginAs(page, PERSONAS.liam, { returnTo: PROGRAMMES });
  await page.getByTestId("programmes").getByRole("link", { name: HOME }).click();
  await expect(page.getByTestId("programme-exercise")).toContainText("Knäböj");
  await page.getByTestId("programme-newer-show").click();
  await expect(page.getByTestId("programme-exercise")).toContainText("Utfall");
  await page.getByTestId("friend-programme-add").click();
  await expect(page.getByTestId("notice")).toContainText("new version");
  await expect(page.getByTestId("programme-exercise")).toContainText("Utfall");
});

test("a guardian reads what is given and what is got", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: `${SHARED}?person=${PERSONAS.oskar.id}` });
  await page.getByTestId("given-to-friend").getByRole("link", { name: HOME }).click();
  await expect(page.getByTestId("friend-programme-facts")).toContainText("Oskar Lindqvist");
  await expect(page.getByTestId("programme-exercise")).toContainText("Utfall");
  await expect(page.getByTestId("friend-programme-take-back-open")).toHaveCount(0);
  await expect(page.getByTestId("friend-programme-report-open")).toHaveCount(0);

  await loginAs(page, PERSONAS.ahmed, {
    returnTo: `${PROGRAMMES}?person=${PERSONAS.liam.id}`,
  });
  await page.getByTestId("programmes").getByRole("link", { name: HOME }).click();
  await expect(page.getByTestId("programme-exercise")).toContainText("Utfall");
  await expect(page.getByTestId("programme-start")).toHaveCount(0);
  await expect(page.getByTestId("programme-delete-open")).toHaveCount(0);
  await expect(page.getByTestId("friend-programme-report-open")).toBeVisible();
});

test("a copy is reported, and an officer takes it away", async ({ page }) => {
  await loginAs(page, PERSONAS.liam, { returnTo: PROGRAMMES });
  await page.getByTestId("programmes").getByRole("link", { name: HOME }).click();
  await reportProgramme(page);
  await expect(page.getByRole("main")).not.toContainText(HOME);

  await loginAs(page, PERSONAS.karin, {
    returnTo: `/clubs/${CLUBS.ikn}/safeguarding/friend-programmes`,
    mfa: true,
  });
  await page.getByTestId("friend-programme-report-row").getByRole("link").click();
  await expect(page.getByTestId("friend-programme-case-facts")).toContainText("Oskar Lindqvist");
  await expect(page.getByTestId("friend-programme-case-content")).toContainText("Utfall");
  expect(await serious(page)).toEqual([]);
  await page.locator('input[value="programme_removed"]').check();
  await page.getByTestId("friend-programme-report-close").click();
  await expect(page.getByTestId("friend-sure-needed")).toBeVisible();
  await page.locator('input[value="programme_removed"]').check();
  await page.getByTestId("friend-programme-sure").check();
  await page.getByTestId("friend-programme-report-close").click();
  await expect(page.getByTestId("friend-programme-report-close")).toHaveCount(0);

  // Whoever gave it has theirs, and is told nothing.
  await loginAs(page, PERSONAS.oskar, { returnTo: `${home}/give` });
  await expect(page.getByTestId("given-to-friend")).toContainText("Liam Yilmaz");
  await expect(page.getByRole("main")).not.toContainText("anmäl");
  await page.goto(home);
  await page.getByTestId("programme-delete-open").click();
  await page.getByTestId("programme-delete-confirm").click();
  await expect(page.getByTestId("notice")).toBeVisible();
});

test("between grown-ups it works without scripts, and the operators judge", async ({
  page,
  browser,
}) => {
  await loginAs(page, PERSONAS.johan, { returnTo: PROGRAMMES });
  outside = await writeProgramme(page, OUTSIDE);
  const plain = await withoutScripts(browser);
  await loginAs(plain, PERSONAS.johan, { returnTo: `${outside}/give` });
  await expect(plain.getByTestId("give-guardians")).toHaveCount(0);
  await expect(plain.getByTestId("give-about")).toContainText("Bilder och filmer följer med");
  await plain.getByLabel("Lars Haugen").check();
  await plain.getByTestId("friend-programme-give").click();
  await expect(plain.getByTestId("given-to-friend")).toContainText("Lars Haugen");

  await loginAs(plain, PERSONAS.lars, { returnTo: SHARED });
  await plain.getByTestId("from-friend-open").click();
  await expect(plain.getByTestId("friend-programme-add")).toBeVisible();
  await reportProgramme(plain);
  await expect(plain.getByTestId("friend-programmes-none")).toBeVisible();

  await loginAs(plain, PERSONAS.operator, { returnTo: "/ops/training-friends", mfa: true });
  await plain.getByTestId("ops-programmes-waiting").getByRole("link").click();
  await plain.getByTestId("friend-programme-report-row").getByRole("link").click();
  await expect(plain.getByTestId("ops-friend-programme")).toContainText("Johan Nilsson");
  await expect(plain.getByTestId("ops-friend-programme")).not.toContainText("Lars Haugen");
  await plain.locator('input[value="no_action"]').check();
  await plain.getByTestId("friend-programme-report-close").click();
  await expect(plain.getByTestId("friend-programme-report-close")).toHaveCount(0);

  await loginAs(plain, PERSONAS.lars, { returnTo: SHARED });
  await expect(plain.getByTestId("from-friend")).toContainText(OUTSIDE);
  await loginAs(plain, PERSONAS.johan, { returnTo: `${outside}/give` });
  await plain.getByTestId("friend-programme-take-back-open").click();
  await plain.getByTestId("friend-programme-take-back").click();
  await expect(plain.getByTestId("given-to-friend")).toHaveCount(0);
  await loginAs(plain, PERSONAS.lars, { returnTo: SHARED });
  await expect(plain.getByTestId("friend-programmes-none")).toBeVisible();
  await plain.context().close();
});

test("without scripts a code is pasted, a friendship ends and the consent is taken back", async ({
  browser,
}) => {
  const page = await withoutScripts(browser);
  await loginAs(page, PERSONAS.lars, { returnTo: `${FRIENDS}/code` });
  await page.getByTestId("friend-code-field").fill("not-a-code");
  await page.getByTestId("friend-code-use").click();
  await expect(page.getByTestId("form-error")).toBeVisible();
  await page.goto(FRIENDS);
  await expect(page.getByTestId("friend-code-show")).toBeHidden();
  await page.getByTestId("friend-end-open").click();
  await page.getByTestId("friend-end").click();
  await expect(page.getByTestId("friends-none")).toBeVisible();

  await loginAs(page, PERSONAS.oskar, { returnTo: FRIENDS });
  const written = page.getByTestId("friend-written").filter({ hasText: ANSWER });
  await written.getByTestId("friend-comment-remove-open").click();
  await written.getByTestId("friend-comment-remove").click();
  await expect(written).toHaveCount(0);
  await page.getByTestId("friends-withdraw-open").click();
  await page.getByTestId("friends-withdraw").click();
  await expect(page.getByTestId("friends-consent")).toBeVisible();

  // Liam's friend is not here, and nothing says why.
  await loginAs(page, PERSONAS.liam, { returnTo: FRIENDS });
  await expect(page.getByTestId("friends-none")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("Oskar");
  for (const person of [PERSONAS.liam, PERSONAS.johan, PERSONAS.lars]) {
    await loginAs(page, person, { returnTo: "/me/training" });
    await page.getByTestId("training-stop-open").click();
    await page.getByTestId("training-stop-confirm").click();
    await expect(page.getByTestId("training-consent-give")).toBeVisible();
  }
  await page.context().close();
});
