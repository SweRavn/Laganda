// SPDX-License-Identifier: AGPL-3.0-only
// Moving a match between clubs (P3.42 part D) on the demo data: Vera, who leads
// Bergby's team, asks SVK's F2017 for a new time; Erik answers for it and points
// out the match in their calendar; Vera chooses, and both matches move. Then,
// without JavaScript, Erik asks a team outside, which answers by its link, and
// he confirms who it was. The match he makes for it is taken away again.
import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";

import { axe } from "./helpers.ts";
import { GROUPS, openInGroup, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

/** Bergby's match in the demo, and its leader, who is on no list to log in from. */
const MATCH = "0199a000-0000-7000-8042-000000000001";
const VERA = "0199a000-0000-7000-8016-000000000001";
const DAY = 86_400_000;
/** Links of the second test, for the third. */
const dead: string[] = [];

async function as(browser: Browser, personId: string, javaScriptEnabled = true): Promise<Page> {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: "sv-SE",
    javaScriptEnabled,
  });
  const page = await context.newPage();
  await page.goto("/login");
  const res = await context.request.post("/auth/dev-login", {
    form: { personId, returnTo: "/" },
    headers: { origin: new URL(page.url()).origin },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(303);
  return page;
}

async function send<T>(
  context: BrowserContext,
  method: "POST" | "DELETE",
  path: string,
  data?: object,
): Promise<T | null> {
  const csrf = (await context.cookies()).find((c) => c.name === "__Host-csrf")?.value ?? "";
  const res = await context.request.fetch(`/api/v1${path}`, {
    method,
    headers: { "x-csrf-token": csrf, origin: new URL(context.pages()[0]!.url()).origin },
    ...(data ? { data } : {}),
  });
  expect(res.ok(), `${method} ${path}: ${res.status()}`).toBe(true);
  return res.status() === 204 ? null : ((await res.json()) as T);
}
const startOf = async (page: Page, activityId: string) =>
  Date.parse(
    (
      (await (await page.request.get(`/api/v1/activities/${activityId}`)).json()) as {
        startsAt: string;
      }
    ).startsAt,
  );
/** The day in the club's zone, for a date field. */
const day = (at: number) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(at);

test("a team asks, the other answers, and both matches move", async ({ browser }) => {
  const vera = await as(browser, VERA);
  await vera.goto(`/activities/${MATCH}/move`);
  // The demo's request is taken back, for one with other times (run again, there is none).
  const request = vera.getByTestId("move-request");
  if ((await request.getAttribute("data-state")) === "open") {
    await vera.goto(`/activities/${MATCH}`);
    await vera.getByTestId("activity-move-state").getByRole("link").click();
    await vera.getByTestId("move-withdraw").locator("summary").click();
    await vera.getByTestId("move-withdraw-confirm").click();
    await expect(request).toHaveAttribute("data-state", "withdrawn");
  }

  const was = await startOf(vera, MATCH);
  await vera.getByTestId("move-ask").locator("input[name=q]").fill("Strandvikens");
  await vera.getByTestId("move-search").click();
  await vera.getByTestId("move-hits").getByRole("checkbox", { name: /F2017/ }).check();
  await vera.getByTestId("move-date-0").fill(day(was + 2 * DAY));
  await vera.getByTestId("move-start-0").fill("18:00");
  // What the team has then is said without a button; nothing is asked yet.
  await expect(vera.getByTestId("in-the-way-live").first()).toContainText("kalendern");
  await vera.getByTestId("move-date-1").fill(day(was + 3 * DAY));
  await vera.getByTestId("move-start-1").fill("10:00");
  await vera.getByTestId("move-reason-place").check();
  await vera.getByTestId("move-words").fill("Hallen är stängd den dagen.");
  expect((await axe(vera)).violations).toEqual([]);
  await vera.getByTestId("move-send").click();
  await expect(vera.getByTestId("move-request")).toHaveAttribute("data-state", "open");
  await expect(vera.getByTestId("move-answer").first()).toContainText("Har inte svarat");
  await expect(vera.getByTestId("move-choose")).toHaveCount(0);

  const erik = await as(browser, PERSONAS.erik.id);
  await erik.goto(`/groups/${GROUPS.svkF2017}`);
  await openInGroup(erik, "activities", "match-moves");
  await expect(erik.getByTestId("asked-moves-page")).toBeVisible();
  expect((await axe(erik)).violations).toEqual([]);
  await erik
    .locator('[data-testid="asked-move"][data-status="unanswered"]')
    .first()
    .getByRole("link")
    .click();
  await expect(erik.getByTestId("asked-move-page")).toContainText("Hallen är stängd den dagen.");
  // The match that begins just then is chosen already.
  await expect(erik.getByTestId("asked-candidate").first()).toBeChecked();
  await erik.getByTestId("asked-time").nth(0).getByTestId("move-cannot").check();
  await erik.getByTestId("asked-time").nth(1).getByTestId("move-can").check();
  expect((await axe(erik)).violations).toEqual([]);
  await erik.getByTestId("asked-send").click();
  await expect(erik.getByTestId("asked-answered")).toContainText("Kan inte");

  await vera.reload();
  await expect(vera.getByTestId("move-asked-team")).toContainText("Erik");
  await expect(vera.getByTestId("move-choose")).toHaveCount(1);
  await vera.locator('[data-testid="move-time"][data-agreed="true"]').getByRole("button").click();
  await expect(vera.getByTestId("move-moved")).toBeVisible();
  expect(new Date(await startOf(vera, MATCH)).toISOString().slice(0, 10)).toBe(day(was + 3 * DAY));
  // The rules are always said, and never that the move is approved.
  await expect(vera.getByTestId("move-request")).toContainText("anmälas till förbundet");

  // Theirs moves in a job of its own.
  await expect(async () => {
    await erik.reload();
    await expect(erik.getByTestId("asked-ended")).toHaveAttribute("data-outcome", "moved", {
      timeout: 1000,
    });
  }).toPass({ timeout: 30_000 });
});

test("a team outside answers by its link, without JavaScript", async ({ browser }) => {
  const erik = await as(browser, PERSONAS.erik.id, false);
  const starts = Date.parse(`${day(Date.now() + 20 * DAY)}T12:00:00Z`);
  const made = await send<{ id: string }>(
    erik.context(),
    "POST",
    `/groups/${GROUPS.svkF2017}/activities`,
    {
      kind: "match",
      title: "Match att flytta",
      opponent: "Utanför BK",
      startsAt: new Date(starts).toISOString(),
      endsAt: new Date(starts + 2 * 3_600_000).toISOString(),
    },
  );
  const id = made!.id;
  const page = `/activities/${id}/move`;
  try {
    await erik.goto(page);
    // One more row and what is in the way: the form comes back as it was typed.
    await erik.getByTestId("move-link-0").fill("Utanför BK F12");
    await erik.getByTestId("move-date-0").fill(day(starts + DAY));
    await erik.getByTestId("move-start-0").fill("15:00");
    await erik.getByTestId("move-more-times").click();
    await expect(erik.getByTestId("move-date-2")).toBeVisible();
    await expect(erik.getByTestId("move-link-0")).toHaveValue("Utanför BK F12");
    // The match itself, two hours later the same day, is not in its own way.
    await erik.getByTestId("move-check").click();
    await expect(erik.getByTestId("move-start-0")).toHaveValue("15:00");
    await expect(
      erik.getByText("Ni har inget annat i kalendern då.").or(erik.getByTestId("in-the-way")),
    ).toHaveCount(1);
    // A reason is needed; the browser says so before the form is sent.
    await erik.getByTestId("move-reason-few_players").check();
    await erik.getByTestId("move-send").click();
    const ready = erik.getByTestId("move-link-ready");
    const linkOf = async () => /\/match-move\/[\w-]{43}/.exec(await ready.innerText())![0];
    const first = await linkOf();
    // Shown once: not on the page when it is opened again.
    await erik.goto(page);
    await expect(ready).toHaveCount(0);
    await erik.getByTestId("move-new-link").click();
    const link = await linkOf();
    expect(link).not.toBe(first);

    const outside = await browser.newContext({
      ignoreHTTPSErrors: true,
      locale: "sv-SE",
      javaScriptEnabled: false,
    });
    const visitor = await outside.newPage();
    const foreign: string[] = [];
    visitor.on("request", (r) => {
      if (new URL(r.url()).origin !== new URL(erik.url()).origin) foreign.push(r.url());
    });
    expect((await visitor.goto(link))!.status()).toBe(200);
    await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(visitor.getByTestId("match-move-question")).toContainText("F2017");
    await visitor.getByTestId("move-can").check();
    await visitor.getByLabel("Ditt namn").fill("Tränare Utanför");
    await visitor.getByLabel(/Din uppgift/).fill("tränare");
    await visitor.getByTestId("match-move-send").click();
    await expect(visitor.getByTestId("match-move-answered")).toContainText("Tack!");
    // The page never says who has answered.
    await expect(visitor.getByRole("main")).not.toContainText("Tränare Utanför");
    expect(foreign).toEqual([]);
    expect(await outside.cookies()).toEqual([]);

    // The answer counts only when Erik knows who it was.
    await erik.goto(page);
    await expect(erik.getByTestId("move-choose")).toHaveCount(0);
    await expect(erik.getByTestId("move-answered-by")).toContainText("Tränare Utanför, tränare");
    await erik.getByTestId("move-confirm").click();
    await erik.getByTestId("move-choose").click();
    await expect(erik.getByTestId("move-moved")).toBeVisible();
    expect((await visitor.goto(link))!.status()).toBe(404);
    dead.push(first, link);
  } finally {
    await send(erik.context(), "DELETE", `/activities/${id}`);
  }
});

test("every link that does not work says the same", async ({ page }) => {
  // Replaced, ended with the choice, never made, and not even a key.
  const said: string[] = [];
  for (const path of [...dead, `/match-move/${"x".repeat(43)}`, "/match-move/kort"]) {
    expect((await page.goto(path))!.status()).toBe(404);
    said.push(await page.getByRole("main").innerText());
  }
  expect(said).toHaveLength(4);
  expect(new Set(said).size).toBe(1);
  expect(said[0]).toContain("Länken gäller inte längre");
  expect((await axe(page)).violations).toEqual([]);
});
