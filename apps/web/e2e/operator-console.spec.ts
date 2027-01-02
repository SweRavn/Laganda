// SPDX-License-Identifier: AGPL-3.0-only
// The operator console (P3.26 part B, ADR 0084) on the demo data: the first
// page, a failed job dropped with a reason, what the service costs (D.1),
// known vulnerabilities (S.8), statistics (P3.48), how much room films may take (P3.38), a function turned
// off and on (P3.46), who may start a club (ADR 0018), a key typed in and taken back (P3.47), a club made read
// only and opened again, and a volunteer with support only, who sees no club.
import { expect, type Page, test } from "@playwright/test";

import { axe } from "./helpers.ts";
import { loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const seriousOrWorse = async (page: Page) =>
  (await axe(page)).violations.filter((v) => v.impact === "serious" || v.impact === "critical");

test("the first page leads to the failed job, which is dropped with a reason", async ({ page }) => {
  await loginAs(page, PERSONAS.operator, { returnTo: "/", mfa: true });
  await page.getByTestId("user-menu").click();
  await page.getByRole("menuitem", { name: "Operatörskonsolen" }).click();
  await expect(page.getByTestId("ops-overview")).toBeVisible();
  const nav = page.getByTestId("ops-nav");
  await nav.getByRole("link", { name: "Drift", exact: true }).click();
  await expect(page).toHaveURL(/\/ops\/jobs$/);
  await expect(nav.locator("[aria-current]")).toHaveText(["Drift", "Jobb"]);
  const job = page.getByTestId("ops-failed-job").filter({ hasText: "members:purge_imports" });
  await expect(job).toContainText("det gick inte att nå en tjänst");
  // The error itself is never shown.
  await expect(page.getByTestId("ops-jobs")).not.toContainText("ECONNREFUSED");
  await job.getByLabel("Intern anledning").fill("Kördes för hand på servern");
  await job.getByRole("button", { name: "Ta bort" }).click();
  await expect(page.getByTestId("notice")).toHaveText("Jobben är borttagna.");
  await expect(job).toHaveCount(0);
});

test("what the service costs: a buffer, a cost each month, and how long it lasts", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/costs", mfa: true });
  const costs = page.getByTestId("ops-costs");
  await costs.getByText("Lägg till pengar som har satts in").click();
  const paidIn = page.getByTestId("cost-paid-in");
  await paidIn.getByLabel("Belopp i SEK").fill("1 200");
  await paidIn.getByRole("button", { name: "Lägg till" }).click();
  await expect(page.getByTestId("notice")).toHaveText("Tillagt.");
  await expect(page.getByTestId("costs-standing")).toContainText("Det går inte att räkna ut än");

  await costs.getByText("Lägg till en kostnad").click();
  const cost = page.getByTestId("cost-add");
  await cost.getByLabel("Belopp i SEK").fill("100");
  await cost.getByLabel("Kommer varje månad").check();
  await cost.getByRole("button", { name: "Lägg till" }).click();
  await expect(page.getByTestId("costs-margin")).toHaveText("Ungefär 11 månader");

  // One tap when the bill has come; the form stays where it is.
  await page.getByRole("button", { name: /^Servrar i .*: beloppet stämmer$/ }).click();
  await expect(page.getByTestId("notice")).toHaveText("Sparat.");
  await expect(page.getByRole("button", { name: /beloppet stämmer$/ })).toHaveCount(0);

  // As it was before, for the tests after this one.
  const month = page.getByTestId(`cost-month-${new Date().toISOString().slice(0, 7)}`);
  for (const [line, name] of [
    ["Servrar", "Ta bort kostnaden för alla månader"],
    ["Insättning", "Ta bort"],
  ] as const) {
    const own = month.getByTestId("cost-line").filter({ hasText: line });
    await own.getByText("Ändra", { exact: true }).click();
    await own.getByRole("button", { name, exact: true }).click();
    await expect(page.getByTestId("notice")).toHaveText("Borttaget.");
  }
  await expect(page.getByTestId("cost-line")).toHaveCount(0);
});

test("known vulnerabilities: what may matter first, the rest folded, each with its judgement", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/jobs", mfa: true });
  await page.getByTestId("ops-nav").getByRole("link", { name: "Kända sårbarheter" }).click();
  await expect(page).toHaveURL(/\/ops\/vulnerabilities$/);
  const found = page.getByTestId("ops-vulnerabilities");
  await expect(page.getByTestId("ops-nav").locator("[aria-current]")).toHaveText([
    "Drift",
    "Kända sårbarheter",
  ]);
  // When it last looked. (That the source has no list is said only before a look got through.)
  await expect(page.getByTestId("look-succeeded")).toContainText("235 096 kända sårbarheter");
  await expect(page.getByTestId("look-no-list")).toHaveCount(0);
  await expect(page.getByTestId("look-failed")).toHaveCount(0);

  // What may matter: serious, on the server, not judged.
  await expect(page.getByTestId("matter-count")).toHaveText("1");
  const matters = page.getByTestId("matter-list").getByTestId("vulnerability");
  await expect(matters).toHaveCount(1);
  await expect(matters).toContainText("example-web-server 4.2.0");
  await expect(matters).toContainText("Allvarlig · på servern");
  await expect(matters).toContainText("Rättad i version 4.2.1.");
  await expect(matters.getByRole("link", { name: "Läs mer om DEMO-2027-0001" })).toHaveAttribute(
    "href",
    "https://osv.dev/vulnerability/DEMO-2027-0001",
  );
  await expect(
    page.getByTestId("matter").getByRole("link", { name: "Se om det finns en ny version" }),
  ).toHaveAttribute("href", "/ops/updates");

  // The rest is folded, and opens without JavaScript's help.
  await expect(page.getByTestId("rest-count")).toHaveText("4");
  const rest = page.getByTestId("rest-list").getByTestId("vulnerability");
  await expect(rest.first()).toBeHidden();
  await page.getByTestId("rest-open").click();
  await expect(rest).toHaveCount(4);
  // Judged harmless: never called dangerous, and the reason is there.
  const judged = rest.filter({ hasText: "example-template" });
  await expect(judged).toContainText("Kritisk · på servern, i appen");
  await expect(judged.getByTestId("judgement")).toContainText("Så här har vi bedömt den");
  await expect(judged.getByTestId("judgement")).toContainText(
    "renders only the templates that come with the product",
  );
  await expect(judged.getByTestId("judgement")).toContainText("Bedömningen gäller till");
  await expect(rest.filter({ hasText: "example-image-tool" })).toContainText(
    "Det finns ingen rättad version än.",
  );
  await expect(rest.filter({ hasText: "example-app-widget" })).toContainText("Låg · i appen");
  // A judgement whose day has passed says so.
  const lapsed = rest.filter({ hasText: "example-test-runner" });
  await expect(lapsed).toContainText("bara i verktyg som vi bygger och testar med");
  await expect(lapsed.getByTestId("judgement")).toContainText("räknas inte längre");
  expect(await found.locator("[style]").count()).toBe(0);
  expect(await seriousOrWorse(page)).toEqual([]);

  // The help is about this page.
  await page.getByTestId("help-button").click();
  await expect(page.getByTestId("help-text")).toContainText("vilka som kan spela roll");
  await expect(page.getByTestId("help-more")).toHaveAttribute(
    "href",
    /keep-it-running#vulnerabilities$/,
  );
});

test("statistics: the server now and over time, as pictures and as tables, without a person in them", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/statistics", mfa: true });
  const statistics = page.getByTestId("ops-statistics");
  await expect(page.getByTestId("ops-nav").locator("[aria-current]")).toHaveText([
    "Drift",
    "Statistik",
  ]);
  // Where the newest figures come from is always said; they are only "now" for a
  // quarter of an hour after the seed or the worker wrote them.
  await expect(page.getByTestId("statistics-now")).toBeVisible();
  await expect(page.getByTestId("statistics-source")).not.toBeEmpty();
  await expect(statistics.locator("[aria-current]")).toHaveText("24 timmar");
  const cpu = page.getByTestId("chart-cpu");
  await expect(cpu.getByRole("img", { name: /^Processor\. I snitt arbetade/ })).toBeVisible();
  // The same figures as a table, when it is asked for: a link, so no JavaScript is needed.
  await expect(page.getByTestId("statistics-table")).toHaveCount(0);
  await cpu.getByRole("link", { name: "Visa som tabell: Processor" }).click();
  await expect(page).toHaveURL(/period=day&table=cpu#chart-cpu$/);
  await expect(cpu.getByRole("columnheader")).toHaveText(["Tid", "I snitt", "Som mest"]);
  expect(await cpu.getByRole("row").count()).toBeGreaterThan(20);
  // Nothing is drawn by a style in the page, which production's policy would drop.
  expect(await statistics.locator("[style]").count()).toBe(0);
  expect(await seriousOrWorse(page)).toEqual([]);
  await cpu.getByRole("link", { name: "Dölj tabellen: Processor" }).click();
  await expect(page.getByTestId("statistics-table")).toHaveCount(0);

  // What is used (part B): the help's own names, the most and the least, and all when asked for.
  const use = page.getByTestId("statistics-use");
  await expect(use.getByRole("table", { name: "Mest använda" }).getByRole("row")).toHaveCount(6);
  await expect(use.getByRole("table", { name: "Minst använda" })).toBeVisible();
  await expect(page.getByTestId("statistics-use-few")).toContainText("färre än 5 gånger");
  await use.getByRole("link", { name: "Visa alla funktioner" }).click();
  await expect(page).toHaveURL(/table=use#statistics-use$/);
  // All of them, in a view without the charts, a hundred at a time.
  await expect(use.getByRole("row")).toHaveCount(101);
  await expect(page.getByTestId("chart-cpu")).toHaveCount(0);
  for (const from of [100, 200]) {
    await use.getByRole("link", { name: "Visa fler" }).click();
    await expect(page).toHaveURL(new RegExp(`from=${from}#`));
  }
  await expect(use.getByRole("link", { name: "Visa fler" })).toHaveCount(0);
  await expect(use.getByRole("row").last()).toContainText("färre än 5");
  expect(await seriousOrWorse(page)).toEqual([]);
  await use.getByRole("link", { name: "Visa bara några" }).click();
  await expect(page.getByTestId("chart-cpu")).toBeVisible();
  const again = page.getByTestId("statistics-presses").getByRole("table");
  await expect(again).toContainText("chat-send");
  await expect(again).toContainText("Svara");
  expect(await seriousOrWorse(page)).toEqual([]);

  // Three years: the first month had fewer than five clubs, which is all that is said of it.
  await statistics.getByRole("link", { name: "3 år" }).click();
  await expect(page).toHaveURL(/period=years$/);
  await expect(statistics.locator("[aria-current]")).toHaveText("3 år");
  const clubs = page.getByTestId("chart-clubs");
  await expect(clubs).toContainText("Månader med färre än 5 syns inte i bilden");
  await clubs.getByRole("link", { name: "Visa som tabell: Föreningar" }).click();
  await expect(clubs.getByRole("row").nth(1)).toContainText("färre än 5");
  await expect(page.getByTestId("share-android")).toContainText("%");
  // The second line of a picture is dashed and named beside it: nothing is told by colour.
  await expect(page.getByTestId("chart-network").getByRole("listitem")).toHaveText(["In", "Ut"]);
});

test("how much room films may take: a limit is changed, and a wrong one is not", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/storage", mfa: true });
  await expect(page.getByTestId("ops-nav").locator("[aria-current]")).toHaveText([
    "Drift",
    "Lagring",
  ]);
  const form = page.getByTestId("storage-form");
  const person = form.getByLabel("En persons bilder och filmer, i MB");
  const save = form.getByRole("button", { name: "Spara" });
  const before = await person.inputValue();
  expect(await seriousOrWorse(page)).toEqual([]);
  // Less than one film: said at the field, and what was typed stays.
  await form.getByLabel("En film på två minuter, i MB").fill("100");
  await person.fill("60");
  await save.click();
  await expect(form).toContainText("minst en hel film");
  await expect(person).toHaveValue("60");
  await page.reload();
  for (const value of ["300", before]) {
    await person.fill(value);
    await save.click();
    await expect(page.getByTestId("notice")).toHaveText("Gränserna är sparade.");
    await expect(person).toHaveValue(value);
  }
});

test("a function is turned off and on for the whole server, without a restart", async ({
  page,
  browser,
}) => {
  // What a member meets, all the while logged in.
  const member = await (await browser.newContext()).newPage();
  await loginAs(member, PERSONAS.anna, { returnTo: "/" });
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/features", mfa: true });
  const forum = page.getByTestId("feature-forum");
  const state = page.getByTestId("feature-forum-state");
  const nav = page.getByTestId("ops-nav");
  // By its address: the tab also holds the friends' pages, which stay.
  const forumLink = nav.locator('a[href="/ops/forum"]');
  const forums = () => member.evaluate(async () => (await fetch("/forums")).status);
  await expect(nav.locator("[aria-current]")).toHaveText("Funktioner");
  await expect(state).toHaveText("På");
  await expect(forumLink).toBeVisible();
  expect(await seriousOrWorse(page)).toEqual([]);

  await forum.getByTestId("feature-forum-off").click();
  await expect(state).toHaveText("Av");
  await expect(forumLink).toHaveCount(0);
  await expect.poll(forums).toBe(404);

  // It has conditions: they are read and confirmed first.
  await forum.getByTestId("feature-forum-open").click();
  await expect(forum).toContainText("En jurist har läst");
  await forum.getByLabel(/^Jag har läst det här/).check();
  await forum.getByTestId("feature-forum-on").click();
  await expect(state).toHaveText("På");
  await expect(forumLink).toBeVisible();
  await expect.poll(forums).toBe(200);
  // It is on already: letting `.env` decide again asks for nothing.
  await forum.getByTestId("feature-forum-env").click();
  await expect(forum).toContainText("Som i .env");
  await expect(state).toHaveText("På");
  await member.context().close();
});

test("who may start a club is chosen with one tap, and `.env` counts when it is taken back", async ({
  page,
  browser,
}) => {
  // What a member of a club has in the menu, all the while logged in.
  const member = await (await browser.newContext()).newPage();
  await loginAs(member, PERSONAS.anna, { returnTo: "/" });
  const newClub = async () => {
    await member.goto("/");
    await member.getByTestId("user-menu").click();
    await expect(member.getByRole("menuitem", { name: "Min profil" })).toBeVisible();
    return member.getByRole("menuitem", { name: "Ny förening" }).count();
  };
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/creation-requests", mfa: true });
  const section = page.getByTestId("club-creation");
  const now = page.getByTestId("club-creation-now");
  const choice = (name: string) => page.getByTestId(`club-creation-${name}`);
  await expect(section).toContainText("Vem får starta en förening?");
  await expect(choice("env")).toHaveAttribute("aria-pressed", "true");
  const before = await now.innerText();

  await choice("approval").click();
  await expect(now).toHaveText("Alla som har ett konto, efter att en operatör har godkänt");
  await expect(choice("approval")).toHaveAttribute("aria-pressed", "true");
  await expect(section).toContainText("Valt av");
  // It is there for who has to ask, too, and the page says which.
  expect(await newClub()).toBe(1);
  await member.goto("/clubs/new");
  await expect(member.getByTestId("create-club-form")).toContainText("Skicka ansökan");
  await choice("operators_only").click();
  await expect(now).toHaveText("Bara operatörer");
  await expect(choice("approval")).toHaveAttribute("aria-pressed", "false");
  expect(await newClub()).toBe(0);
  await expect(member.getByTestId("nav-new-club")).toHaveCount(0);
  await member.goto("/clubs/new");
  await expect(member.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(member.getByTestId("create-club-form")).toHaveCount(0);
  await member.context().close();
  // It is kept, and is not only shown.
  await page.reload();
  await expect(now).toHaveText("Bara operatörer");
  expect(await seriousOrWorse(page)).toEqual([]);

  // From what age: 18 until somebody chooses, and the other choice stays.
  await expect(choice("age-18")).toHaveAttribute("aria-pressed", "true");
  await choice("age-16").click();
  await expect(choice("age-16")).toHaveAttribute("aria-pressed", "true");
  await expect(now).toHaveText("Bara operatörer");
  await choice("age-18").click();
  await expect(choice("age-18")).toHaveAttribute("aria-pressed", "true");

  await choice("env").click();
  await expect(now).toHaveText(before);
  await expect(section).toContainText("Som i .env");
});

test("a key is typed in and never shown again, and `.env` counts when it is taken back", async ({
  page,
}) => {
  const planted = "e2e-planted-4Kd9wT";
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/secrets", mfa: true });
  await expect(page.getByTestId("ops-nav").locator("[aria-current]")).toHaveText(
    "Nycklar och mejl",
  );
  const key = page.getByTestId("secret-RIKSBANK_API_KEY");
  const field = key.getByLabel("Ny nyckel till Riksbankens valutakurser");
  await key.getByTestId("secret-RIKSBANK_API_KEY-open").click();
  await expect(field).toHaveAttribute("type", "password");
  await expect(field).toHaveAttribute("autocomplete", "new-password");

  // Refused: the message is at the field, and what was typed is nowhere on the page.
  await field.fill(`${planted} with spaces`);
  await key.getByRole("button", { name: "Spara nyckeln" }).click();
  await expect(page.getByTestId("form-error")).toBeVisible();
  await expect(field).toHaveValue("");
  expect(page.url()).not.toContain(planted);

  await field.fill(planted);
  await key.getByRole("button", { name: "Spara nyckeln" }).click();
  await expect(key.getByTestId("notice")).toContainText("Ändringen är sparad");
  await expect(key.getByTestId("secret-RIKSBANK_API_KEY-state")).toContainText("Ändrad här av");
  await key.getByTestId("secret-RIKSBANK_API_KEY-open").click();
  await expect(field).toHaveValue("");
  expect(await page.content()).not.toContain(planted);
  expect(await seriousOrWorse(page)).toEqual([]);

  // The mail server: where there is a login service, the host changes its copy, and here there is no host.
  const open = page.getByTestId("mail-open");
  await expect(open.or(page.getByTestId("mail-blocked"))).toBeVisible();
  if (await open.isVisible()) {
    await open.click();
    const form = page.getByTestId("mail-form");
    await form.getByLabel("Serverns namn").fill("127.0.0.1");
    await form.getByLabel("Användarnamn").fill("klubben");
    await form.getByLabel("Lösenord").fill(planted);
    await form.getByLabel("Avsändarens e-postadress").fill("klubben@example.org");
    await form.getByRole("button", { name: "Skicka provmejl" }).click();
    await expect(page.getByTestId("form-error")).toBeVisible();
    await expect(form.getByLabel("Lösenord")).toHaveValue("");
    expect(await page.content()).not.toContain(planted);
  }

  await key.getByTestId("secret-RIKSBANK_API_KEY-env").click();
  await expect(key.getByTestId("secret-RIKSBANK_API_KEY-state")).toContainText("Från .env sedan");
  // What stays on the server is named, with why.
  await expect(page.getByTestId("secrets-stay")).toContainText("ENCRYPTION_MASTER_KEYS");
});

test("a key is typed in without JavaScript too", async ({ browser }) => {
  const page = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/secrets", mfa: true });
  const key = page.getByTestId("secret-RIKSBANK_API_KEY");
  await key.getByTestId("secret-RIKSBANK_API_KEY-open").click();
  await key.getByLabel("Ny nyckel till Riksbankens valutakurser").fill("e2e-planted-7Hs2mQ");
  await key.getByRole("button", { name: "Spara nyckeln" }).click();
  await expect(page).toHaveURL(/saved=RIKSBANK_API_KEY#RIKSBANK_API_KEY$/);
  expect(await page.content()).not.toContain("e2e-planted");
  await key.getByTestId("secret-RIKSBANK_API_KEY-env").click();
  await expect(key.getByTestId("secret-RIKSBANK_API_KEY-state")).toContainText("Från .env sedan");
  await page.context().close();
});

test("a club is made read only and opened again; both are in the log", async ({ page }) => {
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/clubs", mfa: true });
  await page.getByTestId("ops-club").filter({ hasText: "Fjordvik" }).getByRole("link").click();
  await expect(page.getByTestId("ops-club-page")).toBeVisible();
  // How many, never who.
  await expect(page.getByTestId("ops-club-page")).not.toContainText("Haugen");
  const access = page.getByTestId("ops-club-access");
  await access.getByLabel("Intern anledning").fill("Kassören ringde i går");
  await access.getByLabel("Förklaring till föreningen").fill("Styrelsen bad om det");
  await access.getByRole("button", { name: "Tillåt bara läsning" }).click();
  await expect(page.getByTestId("notice")).toHaveText("Åtkomsten är ändrad.");
  await access.getByLabel("Intern anledning").fill("Klart igen");
  await access.getByLabel("Förklaring till föreningen").fill("Ni kan arbeta som vanligt");
  await access.getByRole("button", { name: "Öppna föreningen" }).click();
  await expect(access.getByRole("button", { name: "Tillåt bara läsning" })).toBeVisible();
  await expect(page.getByTestId("operator-actions")).toContainText("Styrelsen bad om det");
  await page.goto("/ops/operators/log");
  await expect(page.getByTestId("operator-actions")).toContainText("Klart igen");
  await expect(page.getByTestId("operator-actions")).toContainText("Ni kan arbeta som vanligt");
});

test("the club reads the explanation in its log, never the internal reason", async ({ page }) => {
  await loginAs(page, PERSONAS.kari, { returnTo: "/", mfa: true });
  const club = await page.getByTestId("nav-club").getAttribute("href");
  await page.goto(`${club}/audit`);
  const log = page.getByTestId("audit-page");
  await expect(log).toContainText("Styrelsen bad om det");
  await expect(log).not.toContainText("Kassören ringde");
});

// Asking for one is tested in the API: here the seeded host soon counts as silent.
test("the servers' versions and the newer releases are shown", async ({ page }) => {
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/updates", mfa: true });
  const updates = page.getByTestId("ops-updates");
  await expect(updates).toContainText("Kör sha-4be1c0d2a977");
  await expect(updates.getByTestId("ops-release")).toHaveCount(2);
  await expect(updates.getByTestId("ops-release").last()).toContainText(
    "Testad i en vecka och klar att använda.",
  );
});

test("a volunteer has support only and reaches no other page", async ({ page }) => {
  await loginAs(page, PERSONAS.volunteer, { returnTo: "/ops", mfa: true });
  await expect(page.getByTestId("ops-overview")).toContainText("Du har support.");
  await expect(page.getByTestId("ops-nav").getByRole("link")).toHaveText(["Läget nu", "Support"]);
  for (const path of ["clubs", "jobs", "updates", "database", "operators", "sessions"]) {
    await page.goto(`/ops/${path}`);
    await expect(page.getByTestId("forbidden"), path).toBeVisible();
  }
});

test("a club manager never gets in", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: "/", mfa: true });
  await page.getByTestId("user-menu").click();
  await expect(page.getByRole("menuitem", { name: "Operatörskonsolen" })).toHaveCount(0);
  expect((await page.goto("/ops"))?.status()).toBe(403);
  await expect(page.getByTestId("forbidden")).toBeVisible();
});
