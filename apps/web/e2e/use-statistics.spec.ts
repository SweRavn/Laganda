// SPDX-License-Identifier: AGPL-3.0-only
// What a page counts for the statistics of use (P3.48 part B, ADR 0109):
// that its function was opened, and a control pressed again and again without
// anything happening. Only behind the login, only as sums, and never from a
// browser that asks not to be followed; nothing is kept in the browser. What
// would be sent is caught here, so the demo's figures stay as they are.
import { expect, type Page, test } from "@playwright/test";

import { loginAs, PERSONAS } from "./personas.ts";

const SEND = "**/api/v1/statistics/use";

/** Catches what is sent. `leave` is what the browser does when the page is left. */
async function catching(page: Page) {
  const sent: { body: unknown; platform: string | undefined }[] = [];
  await page.route(SEND, async (route) => {
    sent.push({
      body: route.request().postDataJSON() as unknown,
      platform: route.request().headers()["x-client-platform"],
    });
    await route.fulfill({ status: 204 });
  });
  const ready = async (path: string) => {
    // The page before sends as it is left; this is the next one's.
    const loaded = page.waitForResponse((r) => /use-statistics/.test(r.url()), { timeout: 20_000 });
    await page.goto(path);
    await loaded.catch(() => undefined);
    await page.waitForTimeout(1500);
    sent.length = 0;
  };
  const leave = async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await page.waitForTimeout(200);
    return sent.splice(0).map((s) => s.body as { opened: unknown[]; presses: unknown[] });
  };
  return { ready, leave };
}

/** Puts a button in the page that does `what` when it is pressed. */
const put = (page: Page, testId: string, what: "nothing" | "counts" | "asks" | "late") =>
  page.evaluate(
    ([id, does]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Ring Maja Lind";
      button.dataset.testid = id;
      let times = 0;
      if (does === "counts") button.onclick = () => (button.title = String(++times));
      if (does === "asks") button.onclick = () => void fetch("/held-up").catch(() => undefined);
      if (does === "late")
        button.onclick = () => setTimeout(() => (button.title = String(++times)), 900);
      document.getElementById("main")!.prepend(button);
    },
    [testId, what] as const,
  );
const pressAgain = async (page: Page, testId: string, times = 4) => {
  const button = page.getByTestId(testId).first();
  for (let i = 0; i < times; i++) await button.click({ delay: 10 });
  await page.waitForTimeout(1800);
};

test("a page counts that it was opened and a dead button, and nothing of who or what it says", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.anna);
  const { ready, leave } = await catching(page);
  await ready("/me/profile");
  const kept = async () => ({
    cookies: (await page.context().cookies()).map((c) => c.name).sort(),
    stored: await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)]),
  });
  const before = await kept();
  expect(await leave()).toEqual([
    { opened: [{ topic: "account.profile", times: 1 }], presses: [] },
  ]);

  await put(page, "chat-send", "nothing");
  await pressAgain(page, "chat-send");
  expect(await leave()).toEqual([
    {
      opened: [],
      presses: [{ topic: "account.profile", control: "chat-send", times: 1 }],
    },
  ]);
  // Nothing more to send, nothing kept for it.
  expect(await leave()).toEqual([]);
  expect(await kept()).toEqual(before);
});

test("presses that do something are not counted", async ({ page }) => {
  await loginAs(page, PERSONAS.anna);
  const { ready, leave } = await catching(page);
  await page.route("**/held-up", () => undefined);
  await ready("/me/profile");
  await leave();

  await put(page, "plus", "counts");
  await pressAgain(page, "plus");
  await put(page, "slow", "late");
  await pressAgain(page, "slow");
  await put(page, "double", "nothing");
  await page.getByTestId("double").dblclick();
  await page.waitForTimeout(1800);
  // Three clicks in a field select its text.
  await page.locator("#main input[type=text], #main input[type=tel]").first().click({
    clickCount: 3,
  });
  await page.waitForTimeout(1800);
  // A section that opens and closes, and a menu.
  await page.getByTestId("user-menu").click();
  await page.keyboard.press("Escape");
  await pressAgain(page, "user-menu");
  expect(await leave()).toEqual([]);

  // A request that is waited for: last, as it is never answered.
  await put(page, "asks", "asks");
  await pressAgain(page, "asks");
  await put(page, "waiting", "nothing");
  await pressAgain(page, "waiting");
  expect(await leave()).toEqual([]);
});

test("a browser that asks not to be followed is not counted, and fetches nothing for it", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true }),
  );
  await loginAs(page, PERSONAS.anna);
  // What sends, or the script that would.
  const asked: string[] = [];
  const reading: Promise<void>[] = [];
  page.on("response", (r) => {
    if (r.url().includes("statistics/use")) asked.push(r.url());
    if (!/\.js(\?|$)/.test(r.url())) return;
    reading.push(
      r.text().then(
        (text) => void (text.includes("/api/v1/statistics/use") && asked.push(r.url())),
        () => undefined,
      ),
    );
  });
  await page.goto("/me/profile");
  await expect(page.locator("#main[data-use]")).toBeVisible();
  await page.waitForTimeout(7000);
  await Promise.all(reading);
  await page.goto("/");
  expect(reading.length).toBeGreaterThan(0);
  expect(asked).toEqual([]);
});

test("the operators' pages, and pages for anybody, are never counted", async ({ page }) => {
  for (const path of ["/help/sv", "/privacy", "/about"]) {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.locator("[data-use]")).toHaveCount(0);
  }
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/statistics", mfa: true });
  await expect(page.getByTestId("ops-statistics")).toBeVisible();
  await expect(page.locator("[data-use]")).toHaveCount(0);
  for (const path of ["/privacy", "/about"]) {
    await page.goto(path);
    await expect(page.locator("[data-use]")).toHaveCount(0);
  }
  await page.goto("/me/profile");
  await expect(page.locator("[data-use]")).toHaveCount(1);
});
