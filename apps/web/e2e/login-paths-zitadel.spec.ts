// SPDX-License-Identifier: AGPL-3.0-only
// The ways through login and sign-up that go wrong for people (ADR 0005,
// "Every way in ends somewhere"): a step back, an old address, two tabs, the
// link in the email opened elsewhere. Every one leads on, or says in our words
// what happened. In the project "zitadel": through Caddy and Zitadel's pages.

import { type BrowserContext, expect, type Page, test } from "@playwright/test";

import { AUTH_URL, createUser, uniqueEmail, waitForMail } from "./helpers.ts";

const PASSWORD = "ett langt testlosen";
const TECHNICAL = /React error|react\.dev|Internal server error|COMMAND-|failed_precondition/;

/** The login pages reset their fields when they come alive: wait for that. */
const ready = (page: Page) => page.waitForLoadState("networkidle");
const next = (page: Page) => page.getByRole("button", { name: "Fortsätt" }).click();

/** From the email address on, until the login pages are left. */
async function finish(page: Page, address: string): Promise<void> {
  await ready(page);
  const other = page.getByText("Lägg till ett konto till");
  const field = page.getByLabel(/^E-postadress/);
  await expect(other.or(field)).toBeVisible();
  if (await other.isVisible()) {
    await other.click();
    await page.waitForURL("**/loginname**");
    await ready(page);
  }
  await field.fill(address);
  await next(page);
  await page.waitForURL("**/ui/v2/login/password**");
  await ready(page);
  await page.getByLabel(/^Lösenord/).fill(PASSWORD);
  await next(page);
  await leave(page);
}

/** Zitadel may offer a second factor before it lets go. */
async function leave(page: Page): Promise<void> {
  const left = (url: URL) => !url.pathname.startsWith("/ui/v2/login");
  await page.waitForURL((url) => left(url) || url.pathname.endsWith("/mfa/set"));
  if (!left(new URL(page.url()))) await page.getByRole("button", { name: "Hoppa över" }).click();
  await page.waitForURL(left);
}

const begin = (page: Page, returnTo: string) =>
  page.goto(`/auth/login/start?returnTo=${encodeURIComponent(returnTo)}`);

async function person(): Promise<string> {
  const address = uniqueEmail("vagar");
  await createUser(address, PASSWORD);
  return address;
}

test("the address of a login that is over starts a new one", async ({ page }) => {
  const over = `${AUTH_URL}/ui/v2/login/login?authRequest=V2_1`;
  // With nothing begun in this browser (the app's, perhaps) it is only said.
  await page.goto(over);
  await page.waitForURL((url) => url.pathname === "/login");
  await expect(page.getByTestId("login-notice")).toContainText("börja om");
  await begin(page, "/me/profile");
  await page.goto(over);
  await page.waitForURL("**/ui/v2/login/loginname**");
  await ready(page);
  await expect(page.getByLabel(/^E-postadress/)).toBeVisible();
  // Once: the next time it is said, with the button to start again.
  await page.goto(over);
  await page.waitForURL((url) => url.pathname === "/login");
  await expect(page.getByTestId("login-error")).toContainText("fick vänta för länge");
  await expect(page.getByTestId("real-login")).toBeVisible();
});

test("two tabs both finish, and land where each was going", async ({ context }) => {
  const address = await person();
  const [first, second] = [await context.newPage(), await context.newPage()];
  await begin(first, "/me/profile");
  await begin(second, "/me/notifications");
  await finish(first, address);
  await first.waitForURL("**/me/profile");
  await ready(second);
  // The page of the second tab is from before the login.
  await second.reload();
  await finish(second, address);
  await second.waitForURL("**/me/notifications");
});

test("a step back after the login leads on again", async ({ page }) => {
  await begin(page, "/me/profile");
  await finish(page, await person());
  await page.waitForURL("**/me/profile");
  // What the browser may open again: our own address, used.
  await page.goto("/auth/callback?code=used&state=used");
  await page.waitForURL((url) => url.pathname === "/");
  await page.goto("/login?returnTo=%2Fme%2Fprofile");
  await page.getByTestId("already-logged-in").getByRole("link").click();
  await page.waitForURL("**/me/profile");
});

test("the link in the email, opened in another browser, says what to do next", async ({
  browser,
}) => {
  const address = uniqueEmail("annan");
  const open = (): Promise<BrowserContext> => browser.newContext({ ignoreHTTPSErrors: true });
  const [here, there] = [await open(), await open()];
  const page = await here.newPage();
  await page.goto("/auth/login/start?signup=1&returnTo=%2Fme%2Fprofile");
  await page.waitForURL("**/ui/v2/login/register**");
  await ready(page);
  await page.getByLabel(/^Förnamn/).fill("Emma");
  await page.getByLabel(/^Efternamn/).fill("Svensson");
  await page.getByLabel(/^E-postadress/).fill(address);
  await page.getByRole("radio", { name: /Lösenord/ }).click();
  await next(page);
  await page.waitForURL("**/register/password**");
  await ready(page);
  await page.getByLabel(/^Lösenord/).fill(PASSWORD);
  await page.getByLabel(/^Upprepa lösenordet/).fill(PASSWORD);
  await next(page);
  const mail = (await waitForMail(address)).replaceAll("&amp;", "&");
  const link = /https?:\/\/[^\s"'<>()]*[?&]code=[^\s"'<>()]*/.exec(mail)?.[0];
  const phone = await there.newPage();
  await phone.goto(link!);
  await ready(phone);
  await next(phone);
  await phone.waitForURL((url) => url.pathname === "/login");
  await expect(phone.getByTestId("login-notice")).toContainText("Din e-postadress är bekräftad");
  // The browser it began in goes on where it was going.
  await begin(page, "/me/profile");
  await ready(page);
  await leave(page);
  await page.waitForURL("**/me/profile");
  await Promise.all([here.close(), there.close()]);
});

test("no reason in an address is shown as it stands, and each leads to help", async ({ page }) => {
  for (const error of ["state", "unavailable", "cookies", "email_taken", "api_418"]) {
    await page.goto(`/login?error=${error}&returnTo=%2Fme`);
    await expect(page.getByTestId("login-error")).not.toContainText(error);
    await expect(page.getByTestId("real-login")).toHaveAttribute("href", /returnTo=%2Fme/);
  }
  await page.getByTestId("login-solution").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Jag kan inte logga in eller skapa konto",
  );
});

test("an error in the login pages is said in our words, with a way on", async ({ page }) => {
  await page.goto(`${AUTH_URL}/ui/v2/login/loginname`);
  await ready(page);
  // infra/zitadel/login-image/pages: in the image that compose.yml pins from then on.
  test.skip(
    (await page.locator("[data-start-again]").count()) === 0,
    "the pinned login image is from before our own error pages",
  );
  // An account that does not exist (any more): upstream fails on the server.
  await page.goto(`${AUTH_URL}/ui/v2/login/verify?userId=1&code=ABC123`);
  await expect(page.getByTestId("login-page-error")).toContainText("Inloggningen kom av sig");
  await expect(page.locator("body")).not.toContainText(TECHNICAL);
  await page.getByRole("link", { name: "Börja om inloggningen" }).click();
  await page.waitForURL((url) => url.pathname === "/login");
  await expect(page.getByTestId("login-notice")).toBeVisible();
});
