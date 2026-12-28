// SPDX-License-Identifier: AGPL-3.0-only
// Film for the team's own learning (P4.1 part A) on the demo data: Erik is told
// what the film is for and gets it straight from the storage; Sara says no for
// Alva and the film waits until she takes it back; Mikael (a father) is not let
// in; the other club answers by the link without an account; somebody without
// one asks from the sign's page to have a film taken away, and Anna closes it.
import { type Browser, expect, type Page, test } from "@playwright/test";

import { axe, tap } from "./helpers.ts";
import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

/** docs/demodata, F2017's match that is always a few hours ahead. */
const MATCH = "/activities/0199a000-0000-7000-8022-000000000004/films";
const FILM = "0199a000-0000-7000-8041-000000000001";

async function as(
  browser: Browser,
  persona: { id: string; name: string },
  returnTo: string,
  mfa = false,
): Promise<Page> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: "sv-SE" });
  const page = await context.newPage();
  await loginAs(page, persona, { returnTo, mfa });
  return page;
}

/** The training of F2017 that has a film: found as a leader would, in the group's list. */
async function filmedTraining(page: Page): Promise<string> {
  const watch = await page.request.get(`/api/v1/films/${FILM}/watch`);
  expect(watch.status()).toBe(200);
  const past = await page.request.get(
    `/api/v1/groups/${GROUPS.svkF2017}/activities?from=${encodeURIComponent(
      new Date(Date.now() - 21 * 86_400_000).toISOString(),
    )}&to=${encodeURIComponent(new Date().toISOString())}`,
  );
  const { items } = (await past.json()) as { items: { id: string }[] };
  for (const { id } of items) {
    const res = await page.request.get(`/api/v1/activities/${id}/films`);
    if (res.ok() && (await res.text()).includes(FILM)) return `/activities/${id}/films`;
  }
  throw new Error("no training with the demo's film");
}

test("a no hides the film until it is taken back, and only the team sees it", async ({
  browser,
}) => {
  const erik = await as(browser, PERSONAS.erik, "/");
  const films = await filmedTraining(erik);
  await erik.goto(films);
  expect((await axe(erik)).violations).toEqual([]);
  await erik.getByTestId("film-watch").click();
  // What it is for, before the first film of the day.
  await expect(erik.getByTestId("film-before")).toBeVisible();
  const asked = erik.waitForResponse((r) => r.url().endsWith(`/films/${FILM}/watch`));
  await erik.getByTestId("film-before-ok").click();
  const { url } = (await (await asked).json()) as { url: string };
  expect(new URL(url).searchParams.get("X-Amz-Expires")).toBe("300");
  // Nothing of ours is between the film and whoever watches.
  expect(new URL(url).pathname).not.toContain("/api/");
  // A test browser without H.264 says that it cannot play it.
  await expect(erik.getByTestId("film-video").or(erik.getByTestId("film-failed"))).toBeVisible();

  const mikael = await as(browser, PERSONAS.mikael, "/");
  expect((await mikael.request.get(`/api/v1${films}`)).status()).toBe(403);
  // That there is a film is not told either.
  expect((await mikael.request.get(`/api/v1/films/${FILM}/watch`)).status()).toBe(404);

  const sara = await as(browser, PERSONAS.sara, "/me/film");
  expect((await axe(sara)).violations).toEqual([]);
  const notAlva = sara.getByTestId(`film-not-${PERSONAS.alva.id}`);
  await tap(sara, `film-not-${PERSONAS.alva.id}`);
  await expect(notAlva).toHaveAttribute("aria-pressed", "true");

  // The leader looks at it before anybody else does.
  await erik.goto(films);
  await expect(erik.getByTestId("film-look")).toContainText("Alva");
  await expect(erik.getByTestId("film-can")).toContainText("kan inte filmas");

  await tap(sara, `film-may-${PERSONAS.alva.id}`);
  await expect(notAlva).toHaveAttribute("aria-pressed", "false");
  await erik.reload();
  await expect(erik.getByTestId("films-page")).toBeVisible();
  await expect(erik.getByTestId("film-look")).toHaveCount(0);
});

test("a match waits for the other club, which answers by a link", async ({ browser }) => {
  const erik = await as(browser, PERSONAS.erik, MATCH);
  await expect(erik.getByTestId("film-check-opponent")).toBeVisible();
  await tap(erik, "film-link");
  const text = await erik.getByTestId("film-link-ready").innerText();
  const path = /\/film-answer\/[\w-]+/.exec(text)?.[0];
  expect(path).toBeTruthy();

  const visitor = await (
    await browser.newContext({ ignoreHTTPSErrors: true, locale: "sv-SE" })
  ).newPage();
  await visitor.goto(path!);
  await expect(visitor.getByTestId("film-answer-question")).toContainText("Strandviken");
  expect((await axe(visitor)).violations).toEqual([]);
  await visitor.locator('[name="name"]').fill("Tränaren Test");
  await visitor.locator('[name="role"]').fill("Tränare");
  await visitor.getByTestId("film-answer-yes").click();
  await expect(visitor.getByTestId("film-answer-given")).toBeVisible();
  // Wanting the match's films away later: only where to answer is needed.
  await visitor.locator('[name="contact"]').fill("coach@example.test");
  await visitor.getByTestId("film-removal-send").click();
  await expect(visitor.getByTestId("film-sent")).toBeVisible();
  expect(new URL(visitor.url()).pathname).toBe(path);
  await visitor.goto(`${path!.slice(0, -4)}AAAA`);
  await expect(visitor.getByTestId("film-answer-gone")).toBeVisible();

  await erik.goto(MATCH);
  await expect(erik.getByTestId("film-agreement")).toHaveAttribute("data-state", "yes");
  await expect(erik.getByTestId("film-check-opponent")).toHaveCount(0);
});

test("the sign's page takes a request to take a film away", async ({ browser }) => {
  const visitor = await (
    await browser.newContext({ ignoreHTTPSErrors: true, locale: "sv-SE" })
  ).newPage();
  await visitor.goto("/filming/strandvikens-vk");
  expect((await axe(visitor)).violations).toEqual([]);
  const about = `Matchen mot Norrby, ${Date.now()}`;
  await visitor.locator('[name="about"]').fill(about);
  await visitor.locator('[name="contact"]').fill("someone@example.test");
  await visitor.getByTestId("film-removal-send").click();
  await expect(visitor.getByTestId("film-sent")).toBeVisible();

  const requests = `/clubs/${CLUBS.svk}/film/requests`;
  const anna = await as(browser, PERSONAS.anna, requests, true);
  const request = anna.getByTestId("film-request").filter({ hasText: about });
  await expect(request).toContainText("someone@example.test");
  await request.locator('button[name="outcome"]').first().click();
  // Where to answer is gone once it is closed.
  await expect(anna.getByText("someone@example.test")).toHaveCount(0);
  await expect(anna.getByTestId("film-request-outcome").first()).toBeVisible();
});
