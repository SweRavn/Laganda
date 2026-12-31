// SPDX-License-Identifier: AGPL-3.0-only
// Forums on any subject (P3.42 part C1, docs/dpia-forum.md) on the demo data:
// Anna starts one, Sara says yes to moderate it too, Johan and Linnea ask to
// be let in. Linnea joins and writes without JavaScript. What she writes is
// reported and hidden with a reason, she objects, and the other moderator
// answers. Johan is taken away, a club is invited, and the operator closes a
// forum and opens it again. The members get a chat (part C2), which Linnea
// joins and writes in without JavaScript, and Sara live. Anna closes the forum
// at the end.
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
  await expect(linnea.getByTestId("forum-own-posts")).toContainText(`Samtal · ${NAME}`);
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

// --- The chat for its members (part C2) ---------------------------------------------------------

const messages = (page: Page) => page.getByTestId("forum-chat-message");
const write = async (page: Page, text: string) => {
  await page.getByTestId("forum-chat-input").fill(text);
  await page.getByTestId("forum-chat-send").click();
};

test("Anna turns on the chat, which an open forum cannot have", async ({ browser }) => {
  const page = await as(browser, PERSONAS.anna, `${forum}/moderate/settings`, { phone: true });
  // They wrote for the members: never open to everybody after that.
  await page.getByTestId("forums-entry-open").click();
  await expect(page.getByTestId("form-error")).toContainText("Medlemmar har redan skrivit här");
  const chat = page.getByTestId("forums-chat-settings");
  await expect(chat).toContainText("Du ser inte vilka som är med");
  await looksRight(page, "chat-settings");
  await chat.getByRole("button", { name: "Slå på chatten" }).click();
  await expect(notice(page)).toHaveText("Chatten är på.");
  await expect(chat.getByRole("button", { name: "Stäng av chatten" })).toBeVisible();
  await page.getByTestId("forums-entry-open").click();
  await expect(page.getByTestId("form-error")).toContainText("Forumet har en chatt");
  // A moderator who has not joined it reads nothing there either.
  await page.goto(`${forum}/chat`);
  await expect(page.getByTestId("forum-chat-join")).toBeVisible();
  await expect(page.getByTestId("forum-chat-room")).toHaveCount(0);
  await page.goto("/forums");
  await page.getByRole("link", { name: "Volleybolledare i trakten" }).click();
  await expect(page.getByTestId("forum-chat-row")).toHaveCount(0);
  await page.context().close();
});

test("Linnea reads who sees what, joins and writes, without JavaScript", async ({ browser }) => {
  const page = await as(browser, PERSONAS.linnea, forum, { javaScriptEnabled: false });
  await page.getByRole("link", { name: "Chatten för medlemmarna" }).click();
  const join = page.getByTestId("forum-chat-join");
  for (const fact of [
    "Bara medlemmar i forumet som har gått med i chatten",
    "De ser ditt namn och din förening",
    "Ingen får veta att du går med",
    "läser bara det som är rapporterat",
    "tas bort efter 12 månader",
  ]) {
    await expect(join).toContainText(fact);
  }
  await shot(page, "chat-join");
  await join.getByRole("button", { name: "Gå med i chatten" }).click();
  await expect(notice(page)).toHaveText("Du är med i chatten.");
  await expect(page.locator("main")).not.toContainText(/\d+ (medlem|person|deltagare)/);
  await expect(page.getByTestId("forum-chat-notices-off")).toHaveAttribute("aria-pressed", "true");
  await write(page, "Hej! Har ni koll på **priserna**?");
  await expect(messages(page)).toHaveCount(1);
  await expect(messages(page)).toContainText("Linnea Holm, ");
  // Text and nothing else.
  await expect(messages(page)).toContainText("**priserna**");
  // One's own is changed, and taken back.
  await messages(page).getByTestId("forum-chat-more").click();
  await page.getByTestId("forum-edit").click();
  await page.locator("[name=body]").fill("Hej! Har ni koll på priserna?");
  await page.getByRole("button", { name: "Spara" }).click();
  await expect(notice(page)).toHaveText("Meddelandet är ändrat.");
  await expect(messages(page)).toContainText("ändrat");
  await write(page, "Fel fönster.");
  await expect(messages(page)).toHaveCount(2);
  await messages(page).last().getByTestId("forum-chat-more").click();
  await messages(page).last().getByRole("button", { name: "Ta bort meddelandet" }).click();
  await expect(notice(page)).toHaveText("Meddelandet är borttaget.");
  await expect(messages(page).last()).toHaveText("Ett borttaget meddelande");
  await page.context().close();
});

test("what is written shows at once, and what failed is sent again once", async ({ browser }) => {
  const sara = await as(browser, PERSONAS.sara, `${forum}/chat`, { phone: true });
  const linnea = await as(browser, PERSONAS.linnea, `${forum}/chat`);
  await expect(linnea.getByTestId("forum-chat-room")).toBeVisible();
  await sara.getByRole("button", { name: "Gå med i chatten" }).click();
  await write(sara, "Kaffe tio kronor.");
  await expect(messages(sara).last()).toContainText("Kaffe tio kronor.");
  await expect(sara.getByTestId("forum-chat-outgoing")).toHaveCount(0);
  // Without loading the page again.
  await expect(messages(linnea).last()).toContainText("Kaffe tio kronor.");
  await looksRight(sara, "chat");

  await linnea.route("**/chat/messages", (route) => route.abort());
  await write(linnea, "Vi tar femton.");
  const outgoing = linnea.getByTestId("forum-chat-outgoing");
  await expect(outgoing).toHaveAttribute("data-state", "waiting");
  await looksRight(linnea, "chat-waiting");
  await expect(linnea.getByTestId("forum-chat-retry")).toBeVisible();
  // It is tried again by itself.
  await linnea.unroute("**/chat/messages");
  await expect(messages(linnea).last()).toContainText("Vi tar femton.");
  await expect(outgoing).toHaveCount(0);
  await expect(messages(linnea).filter({ hasText: "Vi tar femton." })).toHaveCount(1);
  await expect(messages(sara).last()).toContainText("Vi tar femton.");

  // Notices are asked for with one tap; what is on the screen is read.
  await sara.getByTestId("forum-chat-notices-on").click();
  await expect(sara.getByTestId("forum-chat-notices-on")).toHaveAttribute("aria-pressed", "true");
  await sara.goto(forum);
  const row = sara.getByTestId("forum-chat-row");
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("Något nytt");
  await write(linnea, "Och bullar?");
  await expect(messages(linnea).last()).toContainText("Och bullar?");
  await sara.reload();
  await expect(row).toContainText("Något nytt");
  await looksRight(sara, "with-chat");
  await sara.context().close();
  await linnea.context().close();
});

test("a message is reported, hidden by a moderator who is not in the chat, and gone when the chat is off", async ({
  browser,
}) => {
  const linnea = await as(browser, PERSONAS.linnea, `${forum}/chat`, { phone: true });
  const sara = await as(browser, PERSONAS.sara, `${forum}/chat`, { phone: true });
  const about = messages(sara).filter({ hasText: "Vi tar femton." });
  // What is being written stays when one looks at what can be done with a message.
  await sara.getByTestId("forum-chat-input").fill("Halvskrivet");
  await about.getByTestId("forum-chat-more").click();
  await expect(about.getByTestId("forum-report")).toBeVisible();
  await expect(sara.getByTestId("forum-chat-input")).toHaveValue("Halvskrivet");
  await looksRight(sara, "chat-actions");
  await about.getByRole("button", { name: "Reklam eller skräp" }).click();
  await expect(notice(sara)).toHaveText("Tack. En moderator tittar på det.");

  const anna = await as(browser, PERSONAS.anna, `${forum}/moderate`, { phone: true });
  const report = anna.getByTestId("forums-report");
  await expect(report).toContainText("Vi tar femton.");
  await expect(report.getByTestId("forum-in-chat")).toHaveText("I chatten");
  await looksRight(anna, "chat-report");
  await report.getByTestId("forums-hide").locator("summary").click();
  await report.getByTestId("forums-hide").locator("[name=reason]").fill("Inga priser här.");
  await report.getByRole("button", { name: "Dölj nu" }).click();
  await expect(notice(anna)).toHaveText("Meddelandet är dolt.");
  // Seen at once by those who have it open.
  await expect(linnea.locator("main")).toContainText("Andra ser inte det här meddelandet.");
  await expect(sara.locator("main")).toContainText("En moderator har dolt meddelandet.");
  await anna.goto(`${forum}/moderate/decisions?all=1`);
  await expect(anna.getByTestId("forums-decision").first()).toContainText(
    "Ett dolt meddelande i chatten",
  );
  await looksRight(anna, "chat-decision");
  // Whoever is in the chat gets to the message among the others.
  await sara.goto(`${forum}/moderate/decisions?all=1`);
  await sara
    .getByTestId("forums-decision")
    .first()
    .getByRole("link", { name: "I chatten" })
    .click();
  await expect(messages(sara).last()).toContainText("Vi tar femton.");
  await sara.getByTestId("forum-chat-latest").click();
  await expect(messages(sara).last()).toContainText("Och bullar?");

  const mine = await linnea.context().newPage();
  await mine.goto("/forum/mine");
  await expect(mine.getByTestId("forum-decision").first()).toContainText(
    "dolt ett meddelande som du skrev i chatten",
  );
  await expect(mine.getByTestId("forum-own-posts")).toContainText(`I chatten · ${NAME}`);
  await looksRight(mine, "chat-mine");
  await mine.getByRole("link", { name: "Och bullar?" }).click();
  await looksRight(mine, "chat-own");
  await mine.close();

  await anna.goto(`${forum}/moderate/settings`);
  await anna.getByRole("button", { name: "Stäng av chatten" }).click();
  await expect(notice(anna)).toHaveText("Chatten är avstängd.");
  await expect(linnea.getByTestId("forum-chat-closed")).toContainText(
    "Du kan inte läsa chatten längre",
  );
  await expect(messages(linnea)).toHaveCount(0);
  await expect(linnea.getByTestId("forum-chat-leave")).toHaveCount(0);
  await looksRight(linnea, "chat-closed");
  await linnea.goto(`${forum}/chat`);
  await expect(linnea.getByTestId("forum-chat-stopped")).toHaveText(
    "Chatten är inte på i det här forumet.",
  );
  for (const page of [anna, sara, linnea]) await page.context().close();
});

test("somebody leaves the chat and stays in the forum", async ({ browser }) => {
  const page = await as(browser, PERSONAS.sara, "/forums");
  await page.getByRole("link", { name: "Cuper för små föreningar" }).click();
  await page.getByRole("link", { name: "Chatten för medlemmarna" }).click();
  await expect(messages(page).last()).toContainText("byta domare");
  await page.getByTestId("forum-chat-leave").locator("summary").click();
  await page.getByTestId("forum-chat-leave").getByRole("button").click();
  await expect(notice(page)).toHaveText("Du har lämnat chatten.");
  await expect(page.getByTestId("forum-new")).toBeVisible();
  await page.getByRole("link", { name: "Chatten för medlemmarna" }).click();
  await page.getByRole("button", { name: "Gå med i chatten" }).click();
  await expect(messages(page)).toHaveCount(3);
  await page.context().close();

  // Kari, who reads it in Norwegian, has written nothing in the forums: the rules come with the first message.
  const kari = await as(browser, PERSONAS.kari, "/forums", { phone: true });
  await kari.getByRole("link", { name: "Cuper för små föreningar" }).click();
  await kari.getByTestId("forum-chat-row").getByRole("link").click();
  await kari.getByRole("button", { name: "Bli med i chatten" }).click();
  await looksRight(kari, "chat-rules");
  await kari.getByTestId("forum-accept-rules").check();
  await write(kari, "Bra, tack!");
  const own = messages(kari).last();
  await expect(own).toContainText("Bra, tack!");
  await expect(kari.getByTestId("forum-accept-rules")).toHaveCount(0);
  await own.getByTestId("forum-chat-more").click();
  await own.getByRole("button", { name: "Slett meldingen" }).click();
  await expect(own).toHaveText("En slettet melding");
  await kari.getByTestId("forum-chat-leave").locator("summary").click();
  await kari.getByTestId("forum-chat-leave").getByRole("button").click();
  await expect(notice(kari)).toHaveText("Du har forlatt chatten.");
  await kari.context().close();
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
  const paths = ["/forums", "/forums/new", forum, `${forum}/chat`, `${forum}/moderate`, thread];
  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByTestId("not-found"), path).toBeVisible();
  }
  await page.context().close();
});
