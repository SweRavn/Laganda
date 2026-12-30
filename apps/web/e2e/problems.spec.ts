// SPDX-License-Identifier: AGPL-3.0-only
// Problems and solutions where they happen (P3.45): read by anybody, found by
// the search, reached from a "?" and an error and back again, also without
// JavaScript. Reads only.

import { expect, type Page, test } from "@playwright/test";

import { axe } from "./helpers.ts";
import { loginAs, PERSONAS } from "./personas.ts";

const accessible = async (page: Page) => {
  const { violations } = await axe(page);
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
};

test("the login page leads there", async ({ page }) => {
  await page.goto("/login");
  await page.getByTestId("login-problems").click();
  await expect(page).toHaveURL(/\/help\/\w\w\/problems$/);
});

test("whoever is not logged in reads every solution, without any cookie", async ({ page }) => {
  for (const locale of ["sv", "en", "nb"]) {
    await page.goto(`/help/${locale}/problems`);
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    const links = page.getByTestId("problem-list").getByRole("link");
    const addresses = await links.evaluateAll((all) => all.map((a) => a.getAttribute("href")!));
    expect(addresses.length).toBeGreaterThanOrEqual(12);
    for (const address of addresses) {
      const response = await page.request.get(address);
      expect(response.status(), address).toBe(200);
      expect(response.headers()["set-cookie"], address).toBeUndefined();
    }
  }
  await page.goto("/help/sv/problems");
  await accessible(page);
  await page.getByTestId("help-query").fill("lösenordshanterare");
  await page.getByTestId("help-hits").getByRole("link").first().click();
  await expect(page.getByTestId("solution")).toHaveAttribute(
    "data-solution",
    "android-password-manager",
  );
  await accessible(page);
  await expect(page.getByTestId("solution-support")).toHaveAttribute("href", "/support");
  await page.getByTestId("solution-help").click();
  await expect(page.getByTestId("help-page")).toHaveAttribute("data-help-page", "log-in-safely");
  await expect(page.getByTestId("help-page-problems")).toContainText("lösenordshanterare");
  expect(await page.context().cookies()).toEqual([]);
});

test("a code in the address chooses, and one nobody knows is not repeated", async ({ page }) => {
  await page.goto("/help/sv/problems?error=forbidden");
  await expect(page.getByTestId("problem-list").getByRole("link")).toHaveCount(1);
  await page.getByTestId("all-problems").click();
  await expect(page).toHaveURL(/\/problems$/);
  await page.goto("/help/sv/problems?error=nobody-knows-this");
  expect(await page.getByTestId("problem-list").getByRole("link").count()).toBeGreaterThan(11);
  expect(await page.getByRole("main").innerText()).not.toContain("nobody-knows-this");
  expect((await page.goto("/help/sv/problems/nowhere"))!.status()).toBe(404);
});

test("the question mark leads there by the keyboard, and back again", async ({ page }) => {
  await loginAs(page, PERSONAS.erik);
  await page.goto("/me/profile");
  const button = page.getByTestId("help-button").first();
  await button.focus();
  await page.keyboard.press("Enter");
  const text = page.getByTestId("help-text").first();
  await expect(text.getByTestId("help-problem").first()).toBeVisible();
  expect(await text.getByTestId("help-problem").count()).toBeLessThanOrEqual(3);
  await accessible(page);
  await page.keyboard.press("Escape");
  await expect(text).toBeHidden();
  await expect(button).toBeFocused();

  await button.click();
  await text.getByTestId("help-problem").first().click();
  await expect(page.getByTestId("solution")).toBeVisible();
  await page.getByTestId("problems-back").click();
  await expect(page).toHaveURL(/\/me\/profile$/);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the question mark and an error lead to what to do", async ({ page }) => {
    await loginAs(page, PERSONAS.erik);
    await page.goto("/me/profile?error=picture_too_large");
    const error = page.getByTestId("form-error").first();
    await error.getByTestId("error-solution").click();
    await expect(page.getByTestId("solution")).toHaveAttribute(
      "data-solution",
      "picture-not-accepted",
    );
    // An error without a solution has no such link.
    await page.goto("/me/profile?error=picture_upload_failed");
    await expect(page.getByTestId("form-error").first()).toBeVisible();
    await expect(page.getByTestId("error-solution")).toHaveCount(0);

    await page.getByTestId("help-button").first().click();
    await page.getByTestId("help-all-problems").first().click();
    await expect(page.getByTestId("problem-list").getByRole("link").first()).toBeVisible();
    await expect(page.getByTestId("problems-back")).toHaveCount(0);
  });
});
