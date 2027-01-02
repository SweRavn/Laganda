// SPDX-License-Identifier: AGPL-3.0-only
// What is new in the product (P3.49, ADR 0112): the star beside the bell
// opens a menu of what has come, for this reader; opening it is what marks
// it as seen; without JavaScript it is the page /news; and it has room on a
// narrow phone. The demo's accounts are made when the data is, so nothing is
// new to them: where the test can reach the database (psql and
// DATABASE_ADMIN_URL, .env.local) it makes Sara's account older first.

import { execFileSync } from "node:child_process";

import {
  type Browser,
  type BrowserContextOptions,
  expect,
  type Page,
  test,
} from "@playwright/test";

import { axe } from "./helpers.ts";
import { loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const admin = process.env.DATABASE_ADMIN_URL;

/** Sara's account is from before the first news and has seen none. The password never on a command line. */
function older(): void {
  const url = new URL(admin!);
  execFileSync(
    "psql",
    ["-XqAt", "-v", "ON_ERROR_STOP=1", "-v", `a=${PERSONAS.sara.id}`, "-f", "-"],
    {
      input:
        "UPDATE public.accounts SET created_at = '2026-06-01T00:00:00Z', news_seen = 0 WHERE person_id = :'a';\n",
      encoding: "utf8",
      env: {
        ...process.env,
        PGHOST: url.hostname,
        PGPORT: url.port || "5432",
        PGUSER: decodeURIComponent(url.username),
        PGPASSWORD: decodeURIComponent(url.password),
        PGDATABASE: url.pathname.slice(1),
      },
    },
  );
}

/** One login for the file: Sara is a parent and a member, and runs nothing. */
let session: Exclude<BrowserContextOptions["storageState"], string | undefined>;

async function sara(browser: Browser, options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: "sv-SE",
    timezoneId: "Europe/Stockholm",
    ...options,
    ...(session ? { storageState: session } : {}),
  });
  const page = await context.newPage();
  if (!session) {
    await loginAs(page, PERSONAS.sara);
    session = await context.storageState();
  }
  return page;
}

const star = (page: Page) => page.getByTestId("news-button");
const badge = (page: Page) => page.getByTestId("news-badge");
const menu = (page: Page) => page.getByRole("dialog", { name: "Nytt i Laganda" });
const OWN = "Här ser du vad som är nytt";
const OPERATORS = "Uppdatera servern från webben";

test("the star beside the bell opens what is new, for this reader", async ({ browser }) => {
  const page = await sara(browser);
  await page.goto("/");
  await expect(star(page)).toHaveAccessibleName(/^Nytt i Laganda/);
  // Beside the bell: the next thing in the top bar.
  expect(
    await star(page).evaluate(
      (el) => (el.previousElementSibling as HTMLElement | null)?.dataset.testid,
    ),
  ).toBe("notifications-bell");

  await star(page).click();
  await expect(menu(page)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(star(page)).toHaveAttribute("aria-expanded", "true");
  await expect(menu(page).getByRole("heading", { name: OWN })).toBeVisible();
  // The newest first, ten at most, and nothing that is for those who run the server.
  await expect(menu(page).getByRole("listitem").first()).toContainText(OWN);
  expect(await menu(page).getByRole("listitem").count()).toBeLessThanOrEqual(10);
  await expect(menu(page)).not.toContainText(OPERATORS);
  expect((await axe(page)).violations).toEqual([]);

  // A press on the star closes it, and the next opens it again.
  await star(page).click();
  await expect(menu(page)).toBeHidden();
  await star(page).click();
  await expect(menu(page)).toBeVisible();

  // Escape closes it; the keyboard opens it again and reaches its links.
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(star(page)).toHaveAttribute("aria-expanded", "false");
  await star(page).focus();
  await page.keyboard.press("Enter");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Tab");
  const link = menu(page).getByRole("link", { name: `Läs mer i hjälpen: ${OWN}` });
  await expect(link).toBeFocused();
  await expect(link).toHaveText("Läs mer i hjälpen");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/help\/sv\/whats-new$/);
  await expect(page.getByRole("heading", { level: 1, name: "Se vad som är nytt" })).toBeVisible();
  await page.context().close();

  // Whoever runs the server is told of what is theirs.
  const operators = await browser.newContext({ ignoreHTTPSErrors: true, locale: "sv-SE" });
  const operator = await operators.newPage();
  await loginAs(operator, PERSONAS.operator, { returnTo: "/", mfa: true });
  await star(operator).click();
  await expect(menu(operator)).toContainText(OPERATORS);
  await operators.close();
});

test("a number says how many are new, until they have been seen once", async ({ browser }) => {
  test.skip(!admin, "needs DATABASE_ADMIN_URL: the demo's accounts are as new as the news");
  older();
  const page = await sara(browser);
  await page.goto("/");
  await expect(badge(page)).toHaveText(/^[1-9]\d?$/);
  const count = Number(await badge(page).textContent());
  await expect(star(page)).toHaveAccessibleName(
    new RegExp(`^Nytt i Laganda, ${count} nyhet(er)? som du inte har sett$`),
  );

  await star(page).click();
  await expect(menu(page)).toBeVisible();
  // Marked in the list, and the number is gone at once.
  await expect(menu(page).getByRole("listitem").filter({ hasText: /^Ny/ })).toHaveCount(count);
  await expect(badge(page)).toHaveCount(0);
  await expect(star(page)).toHaveAccessibleName("Nytt i Laganda");

  // Seen on the account: another page, another device.
  await page.goto("/me/profile");
  await expect(star(page)).toBeVisible();
  await expect(badge(page)).toHaveCount(0);
  await star(page).click();
  await expect(menu(page).getByRole("listitem").first()).toContainText(OWN);
  await expect(menu(page).getByRole("listitem").filter({ hasText: /^Ny/ })).toHaveCount(0);

  // The page with the same list.
  await page.goto("/news");
  await expect(page.getByTestId("news").getByRole("listitem").first()).toContainText(OWN);
  expect((await axe(page)).violations).toEqual([]);
  await page.context().close();
});

test("without JavaScript the star leads to the page, which marks them as seen", async ({
  browser,
}) => {
  if (admin) older();
  // The login itself needs no script, but the session is the file's.
  await (await sara(browser)).context().close();
  const page = await sara(browser, { javaScriptEnabled: false });
  await page.goto("/");
  if (admin) await expect(badge(page)).toHaveText(/^[1-9]\d?$/);
  await star(page).click();
  await expect(page).toHaveURL(/\/news$/);
  await expect(page.getByRole("heading", { level: 1, name: "Nytt i Laganda" })).toBeVisible();
  const items = page.getByTestId("news").getByRole("listitem");
  await expect(items.first()).toContainText(OWN);
  await expect(page.getByTestId("news")).not.toContainText(OPERATORS);
  await expect(
    items.first().getByRole("link", { name: `Läs mer i hjälpen: ${OWN}` }),
  ).toHaveAttribute("href", "/help/sv/whats-new");
  // The page shows them, so the star has no number here.
  await expect(star(page)).toHaveAttribute("aria-current", "page");
  await expect(badge(page)).toHaveCount(0);
  if (admin) await expect(page.locator("[data-new]")).not.toHaveCount(0);

  await page.goto("/news");
  await expect(items.first()).toContainText(OWN);
  await expect(page.locator("[data-new]")).toHaveCount(0);
  await page.goto("/");
  await expect(badge(page)).toHaveCount(0);
  await page.context().close();
});

test("the top row has room for the star on a narrow phone", async ({ browser }) => {
  if (admin) older();
  const page = await sara(browser, { viewport: { width: 320, height: 640 } });
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 640 });
    await page.goto("/");
    // One row: the star, the bell and the account at the same height, nothing outside the screen.
    const boxes = await Promise.all(
      [star(page), page.getByTestId("notifications-bell"), page.getByTestId("user-menu")].map(
        (part) => part.boundingBox(),
      ),
    );
    for (const box of boxes) {
      expect(box, `${width}`).not.toBeNull();
      expect(box!.y, `${width}`).toBe(boxes[0]!.y);
      expect(box!.x, `${width}`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${width}`).toBeLessThanOrEqual(width);
    }
    expect(boxes[0]!.width, `${width}`).toBeGreaterThanOrEqual(44);
    expect(boxes[0]!.height, `${width}`).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      `${width}`,
    ).toBeLessThanOrEqual(0);

    await star(page).click();
    await expect(menu(page)).toBeVisible();
    const sheet = (await menu(page).boundingBox())!;
    expect(sheet.x, `${width}`).toBeGreaterThanOrEqual(0);
    expect(sheet.x + sheet.width, `${width}`).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
  }
  await page.context().close();
});
