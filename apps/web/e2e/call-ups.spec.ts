// SPDX-License-Identifier: AGPL-3.0-only
// Call-ups across groups (P2.10) on the demo data in SVK F2017: Sara sees
// that Alva's call-up to the practice match was taken back, with the
// reason; Erik sees the guests, the revocation and calls up one more
// player from Minivolley; the Tuesday series has its own call-up with Elsa
// left out of next week's session; "Lägg till gästspelare" picks the guest role.

import { expect, test } from "@playwright/test";

import { GROUPS, loginAs, PERSONAS } from "./personas.ts";

const FRIENDLY_MATCH = "0199a000-0000-7000-8015-000000000015";
const F2017_SERIES = "0199a000-0000-7000-8014-000000000001";
const REASON = "Vi är för många till matchen";

test("a guardian sees the call-up taken back, with the reason", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: "/?weeks=4" });
  await expect(page.getByTestId("agenda-revoked").first()).toContainText(REASON);
  await page.goto(`/activities/${FRIENDLY_MATCH}`);
  const revoked = page.getByTestId("activity-revoked");
  await expect(revoked).toContainText("Kallelsen återkallades");
  await expect(revoked).toContainText(REASON);
  await expect(revoked).toContainText("Erik");
});

test("the leader calls up a player from another group after the call-up went out", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/activities/${FRIENDLY_MATCH}/invitees` });
  await expect(page.getByTestId("invitees-sent")).toContainText("Kallelsen gick ut");
  await expect(page.getByTestId("invitee-guest").first()).toContainText("Minivolley");
  await expect(page.getByTestId("invitees-revocations")).toContainText(REASON);
  // Removing someone now asks for a reason.
  await expect(page.getByTestId("invitees-reason")).toBeVisible();

  await page.getByTestId("invitees-q").fill("a");
  await page.getByTestId("invitees-search").getByRole("button").click();
  const other = page.getByTestId("invitees-other").filter({ hasText: "Minivolley" }).first();
  await expect(other).toBeVisible();
  const guests = await page.getByTestId("invitee-guest").count();
  await other.getByTestId("invitees-call").click();
  await expect(page.getByTestId("notice")).toContainText("Kallelsen sparades");
  await expect(page.getByTestId("invitee-guest")).toHaveCount(guests + 1);
});

test("the Tuesday series has its own call-up with an exception next week", async ({ page }) => {
  // The series itself (before Christmas or a holiday the group's coming
  // weeks may have no Tuesday session to start from).
  await loginAs(page, PERSONAS.erik, { returnTo: `/activity-series/${F2017_SERIES}` });
  await page.getByTestId("series-invitees-link").click();
  await expect(page.getByTestId("call-up-follows")).toBeChecked();
  await expect(page.getByTestId("series-invite-guest").first()).toBeChecked();
  const grid = page.getByTestId("series-grid");
  await expect(grid).toBeVisible();
  await expect(grid.getByRole("row", { name: /Elsa/ })).toContainText("–");
});

test("somebody else in the club is found and called up in the form, without JavaScript", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}/activities/new` });
  const inTwoWeeks = new Date(Date.now() + 12 * 86_400_000).toISOString().slice(0, 10);
  await page.getByTestId("activity-date").fill(inTwoWeeks);
  await page.getByTestId("activity-startTime").fill("10:00");
  await page.getByTestId("activity-endTime").fill("11:00");
  const elsa = page
    .getByTestId("call-up-list")
    .locator("label", { hasText: PERSONAS.elsa.name })
    .getByTestId("call-up");
  if (!(await elsa.isVisible())) {
    await page.getByTestId("activity-more").locator("summary").first().click();
  }
  await elsa.uncheck();
  await page.getByTestId("call-up-q").fill("a");
  await page.getByTestId("call-up-search").click();
  const other = page.getByTestId("call-up-other").first();
  await expect(other).toBeVisible();
  // What was typed and unticked before the search is still there.
  await expect(page.getByTestId("activity-date")).toHaveValue(inTwoWeeks);
  await expect(elsa).not.toBeChecked();
  const id = await other.getAttribute("value");
  await other.check();
  await page.getByTestId("activity-create").click();
  await page.waitForURL(/\/activities\/.*saved=1/);
  // The leader sees when the call-up goes out, with the way to change it.
  await expect(page.getByTestId("activity-goes-out")).toContainText("Kallelsen går ut");
  await expect(page.getByTestId("activity-change-when")).toBeVisible();
  await page.goto(`${new URL(page.url()).pathname}/invitees`);
  const boxes = page.getByTestId("invitees-form");
  await expect(boxes.locator(`input[name="invite"][value="${id}"]`)).toBeChecked();
  await expect(
    boxes.locator("label", { hasText: PERSONAS.elsa.name }).getByTestId("invite"),
  ).not.toBeChecked();
  await context.close();
});

test("adding a guest to the team picks the guest role", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await page.getByTestId("group-tab-members").click();
  await page.getByTestId("group-add-guest").click();
  await expect(page.getByTestId("member-role").locator("option:checked")).toHaveText("Gästspelare");
});

test("a section's leader plans for one of its groups, without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await loginAs(page, PERSONAS.mats, { returnTo: `/groups/${GROUPS.svkF2017}` });
  // The team is two levels below the section.
  await page.getByRole("main").getByRole("link", { name: "Volleyboll ungdom" }).first().click();
  await page.getByTestId("new-activity").click();
  const day = new Date(Date.now() + 26 * 86_400_000).toISOString().slice(0, 10);
  await page.getByTestId("activity-date").fill(day);
  await page.getByTestId("activity-startTime").fill("10:00");
  await page.getByTestId("activity-endTime").fill("11:00");
  // The groups are seen once "Some of the groups" is chosen.
  await expect(page.getByTestId("section-groups")).toBeHidden();
  await page.getByTestId("reach-chosen").check();
  const groups = page.getByTestId("section-groups");
  await expect(groups).toBeVisible();
  await groups.getByLabel("Minivolley").check();
  await page.getByTestId("activity-create").click();
  await page.waitForURL(/\/activities\/.*saved=1/);
  await expect(page.getByTestId("section-audience")).toHaveText("Minivolley");
  await context.close();
});
