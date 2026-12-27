// SPDX-License-Identifier: AGPL-3.0-only
// Notifications (P1.7) on the demo data: Anna's bell shows her unread
// notices; opening the cancelled F2017 training marks it read and goes to
// the activity; she changes her settings; Liam reads his inbox in English;
// a broken unsubscribe link says so. The one-click unsubscribe from an
// email is covered by the API and worker integration tests.

import { expect, test } from "@playwright/test";

import { loginAs, PERSONAS } from "./personas.ts";

test("the bell counts unread notices; opening one marks it read and follows its link", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.anna);
  const bell = page.getByTestId("notifications-bell");
  // The seed's two unread notices, and the answer requests the worker's
  // five-minute job (notifications:response_requests) sent since the seed:
  // how many depends on the time of day (a series asks at 18:00 local time).
  const badge = page.getByTestId("notifications-badge");
  await expect(badge).toHaveText(/^([2-9]|[1-9]\d+)\+?$/);
  await bell.click();
  await expect(page).toHaveURL(/\/me\/notifications$/);
  const list = page.getByTestId("notifications");
  const cancelled = list.locator("li", { hasText: "Inställt:" }).first();
  await expect(cancelled).toHaveAttribute("data-unread", "true");
  await expect(cancelled).toContainText("Elsa Lindqvist");
  await cancelled.getByRole("button").click();
  await expect(page).toHaveURL(/\/activities\/[0-9a-f-]{36}$/);
  // Read now: no longer among the unread. (No count is compared: the worker
  // may send answer requests at any time during the test.)

  await page.goto("/me/notifications?unread=true");
  await expect(
    page.getByTestId("notifications").locator("li", { hasText: "Inställt:" }),
  ).toHaveCount(0);
  await page.getByTestId("notifications-mark-all").click();
  await expect(page.getByTestId("notifications-empty")).toBeVisible();
  await expect(page.getByTestId("notifications-badge")).toHaveCount(0);
});

test("settings per category are saved; mandatory emails say so", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/notifications/settings" });
  const form = page.getByTestId("notification-settings");
  await expect(form.locator('tr[data-category="club_admin"]')).toContainText(
    "En del av dessa e-postmeddelanden skickas alltid.",
  );
  // The table by category is under "Välj själv" (P3.33).
  await page.getByTestId("choose-myself").locator("summary").click();
  await page.getByTestId("email-events").selectOption("never");
  await page.getByTestId("save-notification-settings").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("email-events")).toHaveValue("never");
  // Her own choice is no level, and says so.
  await expect(page.getByTestId("chosen-myself")).toBeVisible();
  await expect(page.locator('[data-testid^="level-"][aria-pressed="true"]')).toHaveCount(0);
});

test("one tap chooses a level: it writes the choices per category (B9)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await loginAs(page, PERSONAS.erik, { returnTo: "/me/notifications/settings" });
  const level = (key: string) => page.getByTestId(`level-${key}`);
  // Nothing chosen: everything, as it was. The table is folded.
  await expect(level("everything")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("email-chat")).toBeHidden();
  const quiet = page.getByTestId("quiet-hours").locator('input[name="quiet"]');
  await expect(quiet).toBeChecked();

  await page.evaluate(() => Object.assign(window, { sameDocument: true }));
  await level("necessary").click();
  await expect(level("necessary")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("notice")).toBeVisible();
  expect(await page.evaluate(() => "sameDocument" in window)).toBe(true);

  // The table shows what the level chose; what is not about it stays.
  await page.reload();
  await expect(level("necessary")).toHaveAttribute("aria-pressed", "true");
  await expect(quiet).toBeChecked();
  await page.getByTestId("choose-myself").locator("summary").click();
  await expect(page.getByTestId("email-announcements")).toHaveValue("never");
  await expect(page.getByTestId("email-schedule")).toHaveValue("no_app");

  // With the table open it follows the next tap.
  await level("everything").click();
  await expect(level("everything")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("email-announcements")).toHaveValue("no_app");
  await expect(page.getByTestId("chosen-myself")).toHaveCount(0);
});

test("a reader in English, and a broken unsubscribe link", async ({ page }) => {
  await loginAs(page, PERSONAS.liam, { returnTo: "/me/notifications" });
  await expect(page.getByTestId("notifications")).toContainText("No longer called up");

  await page.goto("/unsubscribe?token=not-a-real-token-at-all-0000");
  await expect(page.getByTestId("unsubscribe-invalid")).toBeVisible();
});
