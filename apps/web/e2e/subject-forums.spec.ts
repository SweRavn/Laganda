// SPDX-License-Identifier: AGPL-3.0-only
// Forums on any subject (P3.42 part C1, docs/dpia-forum.md) on the demo data:
// Anna starts one, Sara says yes to moderate it too, Johan and Linnea ask to
// be let in. Linnea joins and writes without JavaScript. What she writes is
// reported and hidden with a reason, she objects, and the other moderator
// answers. Johan is taken away, a club is invited, and the operator closes a
// forum and opens it again. Anna closes hers at the end.
import { type Browser, expect, type Page, test } from "@playwright/test";

import { axe } from "./helpers.ts";
import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const PHONE = { width: 360, height: 740 };
const NAME = "Loppis och kiosk";
const TITLE = "Vad säljer ni på er loppis?";
const REASON = "Texten säger vem som har sålt vad.";
let forum = "";
let thread = "";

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
/** Nothing sticks out on a phone, and nothing is wrong for a screen reader. */
const looksRight = async (page: Page, name: string) => {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    name,
  ).toBeLessThanOrEqual(0);
  await axe(page);
  await shot(page, name);
};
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
        path: `${process.env.FORUM_SHOTS}/forums-${name}-${width}-${colorScheme}.png`,
        fullPage: true,
      });
    }
  }
  await page.emulateMedia({ colorScheme: null });
  if (before) await page.setViewportSize(before);
};
const notice = (page: Page) => page.getByTestId("notice");

test("Anna starts a forum, and sees those with a name like it first", async ({ browser }) => {
  const page = await as(browser, PERSONAS.anna, "/support", { phone: true });
  await page.getByTestId("help-support-forums").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Forum om olika ämnen");
  await expect(page.locator("meta[name=robots]")).toHaveAttribute("content", /noindex/);
  await looksRight(page, "list");
  await page.getByTestId("forums-start").click();
  await expect(page.getByTestId("forums-guide")).toContainText("Du och minst en till");
  await looksRight(page, "start-name");
  // A name like one that is there already.
  await page.locator("[name=name]").fill("Volleybolledare");
  await page.getByRole("button", { name: "Fortsätt" }).click();
  await expect(page.getByTestId("forums-alike-list")).toContainText("Volleybolledare i trakten");
  const form = page.getByTestId("forums-start-form");
  await form.locator("[name=name]").fill(NAME);
  await form.locator("[name=description]").fill("Vi som säljer saker för att få råd med läger.");
  await form.locator("[name=district]").fill("Strandviken");
  await form.getByRole("radio", { name: /Med godkännande/ }).check();
  await form.locator("[name=moderatorPersonId]").selectOption({ label: "Sara Ahmed" });
  await looksRight(page, "start");
  await form.getByRole("button", { name: "Starta forumet" }).click();
  await expect(notice(page)).toHaveText("Forumet är startat.");
  forum = new URL(page.url()).pathname;
  expect(forum).toMatch(/^\/forums\/[0-9a-f-]{36}$/);
  await expect(page.locator("main")).toContainText("när en moderator till har tackat ja");
  await looksRight(page, "waiting");
  await page.context().close();
});

test("Sara says yes to moderate it, and it opens", async ({ browser }) => {
  const page = await as(browser, PERSONAS.sara, "/forums");
  const own = page.getByTestId("forums-own");
  await expect(own.getByRole("listitem").filter({ hasText: NAME })).toContainText(
    "Du är tillfrågad att moderera",
  );
  await own.getByRole("link", { name: NAME }).click();
  await expect(page.getByTestId("forums-asked")).toContainText("tre dagar");
  await looksRight(page, "asked");
  await page.getByRole("button", { name: "Ja, jag modererar" }).click();
  await expect(notice(page)).toContainText("Du modererar nu forumet.");
  // A name and a club, and no way to anything else about them.
  await expect(page.getByTestId("forums-moderators")).toContainText("Anna Lindqvist, ");
  await expect(page.locator("main a[href*='/people/']")).toHaveCount(0);
  await page.context().close();
});

test("Johan finds it and asks to join, and Linnea does without JavaScript", async ({ browser }) => {
  const johan = await as(browser, PERSONAS.johan, "/forums", { phone: true });
  await johan.getByTestId("forums-query").fill("loppis");
  await johan.getByTestId("forums-query").press("Enter");
  await johan.getByRole("link", { name: NAME }).click();
  // Not a member: what it is about, and not what is written or how many read it.
  await expect(johan.getByTestId("forum-query")).toHaveCount(0);
  await expect(johan.locator("main")).not.toContainText("medlemmar ·");
  await looksRight(johan, "join");
  await johan.getByRole("button", { name: "Be att få vara med" }).click();
  await expect(johan.getByTestId("forums-request")).toContainText("Du har bett att få vara med.");
  await johan.context().close();

  const linnea = await as(browser, PERSONAS.linnea, forum, { javaScriptEnabled: false });
  await linnea.getByRole("button", { name: "Be att få vara med" }).click();
  await expect(notice(linnea)).toHaveText("Du har bett att få vara med.");
  await linnea.getByRole("button", { name: "Ta tillbaka" }).click();
  await linnea.getByRole("button", { name: "Be att få vara med" }).click();
  await expect(linnea.getByTestId("forums-request")).toBeVisible();
  await linnea.context().close();

  const anna = await as(browser, PERSONAS.anna, forum, { phone: true });
  await expect(anna.getByTestId("forums-moderate")).toHaveText("Ta hand om forumet (2)");
  await anna.getByTestId("forums-moderate").click();
  const requests = anna.getByTestId("forums-requests");
  await looksRight(anna, "requests");
  for (const name of ["Johan Nilsson", "Linnea Holm"]) {
    const row = requests.getByRole("listitem").filter({ hasText: name });
    await row.getByRole("button", { name: "Släpp in" }).click();
    await expect(row).toHaveCount(0);
  }
  await expect(notice(anna)).toHaveText("Personen är med i forumet.");
  await anna.context().close();
});

test("Linnea reads the rules and writes, without JavaScript", async ({ browser }) => {
  const page = await as(browser, PERSONAS.linnea, forum, { javaScriptEnabled: false });
  await expect(page.locator("main")).toContainText("4 medlemmar");
  await page.getByTestId("forum-new").click();
  await page.getByRole("radio", { name: "Börja ett samtal" }).check();
  await page.locator("[name=title]").fill(TITLE);
  await page.getByRole("button", { name: "Fortsätt" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Börja ett samtal");
  const form = page.getByTestId("forum-ask-form");
  // The rules of these forums, not those about the product.
  const rules = form.getByRole("group").filter({ hasText: "Regler för forumet" });
  await expect(rules).toContainText("Skriv om det som forumet handlar om");
  await expect(rules).toContainText("Skriv inget om enskilda barn");
  await expect(rules).toContainText("ta bort dig som medlem");
  await expect(rules).toContainText("Andra medlemmar ser hur många ni är.");
  await form.locator("[name=body]").fill("Vi säljer **kläder** och fika.");
  await form.getByTestId("forum-accept-rules").check();
  await form.locator("button[type=submit]").last().click();
  await expect(notice(page)).toContainText("Det du skrev finns nu i forumet.");
  thread = new URL(page.url()).pathname;
  await expect(page.getByTestId("forum-post").first()).toContainText("Linnea Holm, ");
  await page.getByRole("link", { name: NAME }).first().click();
  await expect(page.getByTestId("forum-thread")).toHaveText(TITLE);
  await page.context().close();
});

test("a post is reported, hidden with a reason, objected to and shown again", async ({
  browser,
}) => {
  const johan = await as(browser, PERSONAS.johan, thread, { phone: true });
  const post = johan.getByTestId("forum-post").first();
  await looksRight(johan, "thread");
  await post.getByTestId("forum-post-actions").locator("summary").first().click();
  // A member moderates nothing.
  await expect(post.getByTestId("forums-hide")).toHaveCount(0);
  await post.getByRole("button", { name: "Det handlar om en enskild person" }).click();
  await expect(notice(johan)).toHaveText("Tack. En moderator tittar på det.");
  await johan.context().close();

  const anna = await as(browser, PERSONAS.anna, `${forum}/moderate`, { phone: true });
  const report = anna.getByTestId("forums-report");
  await expect(report).toContainText("Det handlar om en enskild person");
  await expect(anna.locator("main")).not.toContainText("Johan Nilsson");
  await report.getByTestId("forums-hide").locator("summary").click();
  await looksRight(anna, "reports");
  await report.getByTestId("forums-hide").locator("[name=reason]").fill(REASON);
  await report.getByRole("button", { name: "Dölj nu" }).click();
  await expect(notice(anna)).toHaveText("Inlägget är dolt.");
  await expect(report).toHaveCount(0);

  const linnea = await as(browser, PERSONAS.linnea, "/forum/mine", { phone: true });
  const decision = linnea.getByTestId("forum-decision").first();
  await expect(decision).toContainText(NAME);
  await expect(decision).toContainText(REASON);
  await decision.getByTestId("forum-object").locator("summary").click();
  await decision.locator("[name=body]").fill("Jag nämner ingen.");
  // Which kind of thread it is, the API says of the forum about the product only.
  await expect(linnea.getByTestId("forum-own-posts")).not.toContainText("Fråga ·");
  await looksRight(linnea, "mine");
  await decision.locator("button[type=submit]").click();
  await expect(notice(linnea)).toContainText("Någon annan än den som bestämde");

  // Whoever decided does not answer; the other moderator does.
  await anna.goto(`${forum}/moderate/decisions`);
  await expect(anna.getByTestId("forums-decision")).toContainText("Någon annan svarar.");
  await expect(anna.getByTestId("forums-objection")).toHaveCount(0);
  await anna.context().close();
  const sara = await as(browser, PERSONAS.sara, `${forum}/moderate`, { phone: true });
  await sara.getByTestId("forums-part-decisions").click();
  await expect(sara.getByTestId("forums-decision")).toContainText("Jag nämner ingen.");
  await looksRight(sara, "decisions");
  await sara.locator("[name=answer]").fill("Du har rätt.");
  await sara.getByRole("button", { name: "Ändra beslutet" }).click();
  await expect(notice(sara)).toHaveText("Svaret är skickat.");
  await sara.context().close();

  await linnea.goto("/forum/mine");
  await expect(linnea.getByTestId("forum-decision").first()).toContainText("Du har rätt.");
  await linnea.goto(thread);
  await expect(linnea.locator("main")).toContainText("Vi säljer kläder och fika.");
  await linnea.context().close();
});

test("a member is taken away with a reason, and more can be asked to moderate", async ({
  browser,
}) => {
  const page = await as(browser, PERSONAS.anna, `${forum}/moderate/members`, { phone: true });
  const members = page.getByTestId("forums-member");
  // One moderator does not take away another.
  await expect(
    members.filter({ hasText: "Sara Ahmed" }).getByTestId("forums-take-away"),
  ).toHaveCount(0);
  const johan = members.filter({ hasText: "Johan Nilsson" });
  await johan.locator("summary").click();
  await looksRight(page, "members");
  await johan.locator("[name=ground]").selectOption("spam");
  await johan.locator("[name=reason]").fill("Du har bara gjort reklam.");
  await johan.getByRole("button", { name: "Ta bort från forumet" }).click();
  await expect(notice(page)).toHaveText("Personen är inte längre med.");
  await expect(members.filter({ hasText: "Johan Nilsson" })).toHaveCount(0);
  // Somebody in the club: looked for, asked, and the question taken back.
  await page.getByTestId("forums-ask-search").locator("[name=q]").fill("Mats");
  await page.getByTestId("forums-ask-search").getByRole("button").click();
  await page.getByTestId("forums-ask-found").getByRole("button", { name: "Fråga" }).click();
  await expect(page.getByTestId("forums-asked-list")).toContainText("Mats Berg");
  await page.getByRole("button", { name: "Ta tillbaka frågan" }).click();
  await expect(page.getByTestId("forums-asked-list")).toHaveCount(0);
  await page.context().close();

  const gone = await as(browser, PERSONAS.johan, "/forum/mine", { phone: true });
  await expect(gone.getByTestId("forum-decision").first()).toContainText(
    "tagit bort dig som medlem",
  );
  await expect(gone.getByTestId("forum-decision").first()).toContainText(NAME);
  await gone.goto(thread);
  await expect(gone.getByTestId("not-found")).toBeVisible();
  await gone.context().close();
});

/** The forums are open to the clubs that try them: one more, for a while. */
async function letTry(browser: Browser, tries: boolean) {
  const page = await as(browser, PERSONAS.operator, "/ops/forum/settings?q=Norrbacka", {
    mfa: true,
  });
  const club = page
    .getByTestId(tries ? "ops-forum-found" : "ops-forum-clubs")
    .getByRole("listitem")
    .filter({ hasText: "IK Norrbacka" });
  await club.locator("summary").click();
  await club.locator("button[type=submit]").click();
  await expect(notice(page)).toHaveText("Sparat.");
  await page.context().close();
}

test("a club is invited, also from the clubs nearby, and says no", async ({ browser }) => {
  await letTry(browser, true);
  const page = await as(browser, PERSONAS.anna, `${forum}/moderate/invitations`, { phone: true });
  await page.getByTestId("forums-club-query").fill("Norrbacka");
  await page.getByTestId("forums-club-query").press("Enter");
  const found = page.getByTestId("forums-clubs-found").getByRole("listitem");
  await expect(found).toHaveCount(1);
  await looksRight(page, "invite");
  await found.getByRole("button").click();
  await expect(notice(page)).toHaveText("Föreningen är inbjuden.");
  await expect(found).toContainText("Inbjuden");
  await expect(page.getByTestId("forums-invited")).toContainText("IK Norrbacka");
  // From the list of clubs: one that does not have the forums is said to be so.
  await page.goto(`/clubs/${CLUBS.svk}/nearby`);
  const invite = page.getByTestId("nearby-invite").first();
  await invite.locator("summary").click();
  await looksRight(page, "nearby");
  await invite.getByRole("button", { name: NAME }).click();
  await expect(page.getByTestId("form-error")).toContainText("går inte att bjuda in");
  await page.context().close();

  // Whoever leads there says no for the club, or joins at once.
  const karin = await as(browser, PERSONAS.karin, "/forums", { phone: true });
  await karin.getByTestId("forums-invited").getByRole("link", { name: NAME }).click();
  await expect(karin.getByRole("button", { name: "Gå med", exact: true })).toBeVisible();
  await looksRight(karin, "invited");
  await karin.getByTestId("forums-decline").getByRole("button").click();
  await expect(notice(karin)).toHaveText("Föreningen har tackat nej.");
  await karin.context().close();
  await letTry(browser, false);
});

test("the way in is changed with one tap, and the forum is closed", async ({ browser }) => {
  const page = await as(browser, PERSONAS.anna, `${forum}/moderate/settings`, { phone: true });
  const entry = page.getByTestId("forums-entry-invitation");
  await entry.click();
  await expect(entry).toHaveAttribute("aria-pressed", "true");
  // They wrote for the members: never open to everybody after that.
  await page.getByTestId("forums-entry-open").click();
  await expect(page.getByTestId("form-error")).toContainText("Därför kan forumet inte bli öppet");
  await page.getByTestId("forums-change-form").locator("[name=district]").fill("Hela länet");
  await page.getByRole("button", { name: "Spara" }).click();
  await expect(notice(page)).toHaveText("Sparat.");
  await looksRight(page, "settings");
  await expect(page.getByTestId("forums-delete")).toHaveCount(0);
  await page.getByRole("button", { name: "Stäng forumet" }).click();
  await expect(page.getByTestId("forums-state")).toContainText("har stängt forumet");
  await expect(page.getByRole("button", { name: "Öppna forumet igen" })).toBeVisible();
  await page.goto(forum);
  await expect(page.getByTestId("forum-new")).toHaveCount(0);
  await expect(page.getByTestId("forum-thread")).toHaveText(TITLE);
  await page.context().close();
});

test("the operator closes a forum with a reason and opens it again", async ({ browser }) => {
  const page = await as(browser, PERSONAS.operator, "/ops/forum/subjects", { mfa: true });
  await expect(page.locator("main")).toContainText("Forum om andra ämnen är på");
  const row = page
    .getByTestId("ops-forums-list")
    .getByRole("listitem")
    .filter({ hasText: "Volleybolledare i trakten" });
  await looksRight(page, "ops");
  await row.getByTestId("ops-forums-close").locator("summary").click();
  await row.locator("[name=reason]").fill("Vi tittar på något som har hänt.");
  await row.getByRole("button", { name: "Stäng forumet" }).click();
  await expect(row).toHaveAttribute("data-state", "closed_by_operator");
  await expect(row).toContainText("Vi tittar på något som har hänt.");
  await row.getByRole("button", { name: "Öppna forumet igen" }).click();
  await expect(row).toHaveAttribute("data-state", "open");
  await page.getByTestId("ops-forums-unmoderated").click();
  await expect(page.locator("main")).toContainText("Alla forum har någon som modererar.");
  // What is written in an open one they read and may hide, and do not answer.
  const reader = await as(browser, PERSONAS.johan, "/forums");
  await reader.getByRole("link", { name: "Volleybolledare i trakten" }).click();
  await reader.getByTestId("forum-thread").first().click();
  await expect(reader.getByTestId("forum-answer-form")).toBeVisible();
  await page.goto(new URL(reader.url()).pathname);
  await expect(page.getByTestId("forum-post").first()).toBeVisible();
  await expect(page.getByTestId("forum-answer-form")).toHaveCount(0);
  await reader.context().close();
  await page.context().close();
});

test("a parent joins an open forum and leaves it, and starts none", async ({ browser }) => {
  const page = await as(browser, PERSONAS.mikael, "/forums");
  const link = page.getByRole("link", { name: "Volleybolledare i trakten" });
  await link.click();
  // Open: read before one has joined; written in by its members.
  await expect(page.getByTestId("forum-thread").first()).toBeVisible();
  await expect(page.getByTestId("forum-new")).toHaveCount(0);
  await page.getByRole("button", { name: "Gå med", exact: true }).click();
  await expect(notice(page)).toHaveText("Du är med i forumet.");
  await expect(page.getByTestId("forum-new")).toBeVisible();
  await page.getByTestId("forums-leave").locator("summary").click();
  await page.getByTestId("forums-leave").getByRole("button").click();
  await expect(notice(page)).toHaveText("Du är inte längre med i forumet.");
  await expect(link).toBeVisible();
  await expect(page.getByTestId("forums-start")).toHaveCount(0);
  await page.goto("/forums/new");
  await expect(page.getByTestId("not-found")).toBeVisible();
  // Not a moderator of it, and not in it.
  await page.goto(`${forum}/moderate`);
  await expect(page.getByTestId("not-found")).toBeVisible();
  await page.context().close();
});

test("a child's account sees no sign that there are forums", async ({ browser }) => {
  const page = await as(browser, PERSONAS.oskar, `/clubs/${CLUBS.svk}/nearby`);
  await expect(page.locator("main")).not.toContainText(/forum/i);
  for (const path of ["/forums", "/forums/new", forum, `${forum}/moderate`, thread]) {
    await page.goto(path);
    await expect(page.getByTestId("not-found"), path).toBeVisible();
  }
  await page.context().close();
});
