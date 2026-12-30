// SPDX-License-Identifier: AGPL-3.0-only
// Families (P1.3) on the demo scenario: Anna merges the duplicate Elsa and
// undoes it; Sara gives Vera her own login, changes Gunilla's rights and
// links a contact person without login to Alva; Gunilla ends her own link;
// Tilde decides at the adult age; Johan records a contact person from a paper
// form; Emma links a helper to herself; an unknown invitation link says so.

import { expect, type Locator, type Page, test } from "@playwright/test";

import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test("Anna sees Elsa twice, merges and undoes it", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/family" });
  const pair = page.getByTestId("duplicate-pair");
  await expect(pair).toHaveCount(1);
  await expect(pair).toContainText(PERSONAS.elsa.name);
  await pair.getByTestId("merge").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("duplicate-pair")).toHaveCount(0);
  await page.getByTestId("undo-merge").getByTestId("undo").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("duplicate-pair")).toHaveCount(1);
});

test("Anna merges a member who was registered twice, and undoes it on the club's page", async ({
  page,
}) => {
  const duplicates = `/clubs/${CLUBS.svk}/duplicates`;
  const familyName = `Dubblett${Date.now() % 100_000}`;
  await loginAs(page, PERSONAS.anna, { returnTo: duplicates, mfa: true });
  for (const givenName of ["Moa", "Moa Lovisa"]) {
    await page.goto(`/clubs/${CLUBS.svk}/members/new`);
    const form = page.getByTestId("add-member-form");
    await form.locator('[name="givenName"]').fill(givenName);
    await form.locator('[name="familyName"]').fill(familyName);
    await form.locator('[name="birthDate"]').fill("1990-05-05");
    await form.getByTestId("add-member-submit").click();
    await page.waitForURL((url) => !url.pathname.endsWith("/members/new"));
  }
  await page.goto(duplicates);
  const pair = page.getByTestId("club-duplicate").filter({ hasText: familyName });
  await pair.getByTestId("club-merge").click();
  const merged = page.getByTestId("club-undo-merge").filter({ hasText: familyName });
  await expect(merged).toBeVisible();
  await expect(pair).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(duplicates));
  await merged.getByTestId("club-undo").click();
  await expect(pair).toHaveCount(1);
  await expect(merged).toHaveCount(0);
});

/** The page with what one seldom does for a child, from the child's card. */
async function openWard(page: Page, id: string): Promise<Locator> {
  await page.goto("/me/family");
  await page
    .locator(`[data-testid="ward"][data-person="${id}"]`)
    .getByTestId("ward-manage")
    .click();
  await expect(page).toHaveURL(new RegExp(`/me/family/${id}$`));
  return page.getByTestId("ward-page");
}

test("the card of a child shows the everyday; the rest is one row away (W18)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/family" });
  const elsa = page.locator(`[data-testid="ward"][data-person="${PERSONAS.elsa.id}"]`);
  await expect(elsa.getByTestId("ward-next")).toBeVisible();
  await expect(elsa.getByTestId("ward-group")).toHaveText(["F2017", "Strandcupen"]);
  await expect(elsa.getByTestId("ward-chats")).toBeVisible();
  // Forms for the uncommon are not among them.
  await expect(elsa.locator("form")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // Everything that could be done before is on the child's own page.
  const ward = await openWard(page, PERSONAS.elsa.id);
  for (const id of [
    "guardian",
    "open-invite",
    "ward-picture",
    "ward-protection",
    "carpool-age",
    "ward-privacy",
    "ward-leave",
    "open-ward-erasure",
  ]) {
    await expect(ward.getByTestId(id).first(), id).toBeVisible();
  }
  await ward.getByTestId("ward-leave").click();
  await expect(page).toHaveURL(new RegExp(`personId=${PERSONAS.elsa.id}`));
  // Somebody else's child does not exist here.
  await page.goto(`/me/family/${PERSONAS.vera.id}`);
  await expect(page.getByTestId("not-found")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Vera");
});

test("Sara gives Vera her own login, changes Gunilla's rights and links a neighbour to Alva", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.sara, { returnTo: "/me/family" });
  const vera = await openWard(page, PERSONAS.vera.id);
  await vera.getByTestId("open-own-login").click();
  await vera.getByTestId("own-login-email").fill("vera.ahmed@example.test");
  await vera.getByTestId("own-login-submit").click();
  await expect(page.getByTestId("notice")).toBeVisible();

  const alva = await openWard(page, PERSONAS.alva.id);
  const gunilla = alva.locator(`[data-testid="guardian"][data-person="${PERSONAS.gunilla.id}"]`);
  await gunilla.locator("summary").click();
  await gunilla.getByTestId("right-receive_messages").check();
  await gunilla.getByTestId("save-rights").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(gunilla.getByTestId("guardian-rights")).toContainText(/meddelanden/i);

  await alva.getByTestId("open-invite").click();
  const form = alva.getByTestId("link-form");
  await form.getByTestId("link-given").fill("Kim");
  await form.getByTestId("link-family").fill("Skjutsare");
  await form.getByTestId("link-submit").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(alva).toContainText("Kim Skjutsare");
});

test("Gunilla sees what is shared with her and ends her own link", async ({ page }) => {
  await loginAs(page, PERSONAS.gunilla, { returnTo: "/me/family" });
  const shared = page.getByTestId("shared-with-me");
  await expect(shared).toContainText(PERSONAS.alva.name);
  await shared.getByTestId("shared-ward").click();
  const ward = page.getByTestId("ward-page");
  await expect(ward).toContainText(PERSONAS.sara.name);
  await expect(ward.getByTestId("guardian")).toHaveCount(1);
  await ward.locator('input[name="confirm"]').check();
  await ward.getByTestId("end-guardianship").click();
  // The child's page is no longer hers to open: back to the family.
  await expect(page).toHaveURL(/\/me\/family\?ended=1$/);
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("shared-with-me")).toHaveCount(0);
});

test("Tilde keeps one guardian and ends the other at the adult age", async ({ page }) => {
  await loginAs(page, PERSONAS.tilde, { returnTo: "/me/family/adult" });
  const rows = page.getByTestId("adult-guardian");
  await expect(rows).toHaveCount(2);
  await rows.nth(0).getByTestId("adult-keep").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await page.getByTestId("adult-guardian").nth(1).getByTestId("adult-end").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("adult-guardian")).toHaveCount(1);
});

test("Johan records a contact person for Alva from a paper form", async ({ page }) => {
  await loginAs(page, PERSONAS.johan, {
    returnTo: `/people/${PERSONAS.alva.id}?clubId=${CLUBS.svk}`,
  });
  const section = page.getByTestId("club-guardians");
  await section.getByTestId("open-club-guardian").click();
  const form = section.getByTestId("club-guardian-form");
  await form.locator('input[name="givenName"]').fill("Pia");
  await form.locator('input[name="familyName"]').fill("Hämtar");
  await form.getByTestId("consent-note").fill("Blankett underskriven av Sara 2026-10-01");
  await form.getByTestId("club-guardian-submit").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("club-guardians")).toContainText("Pia Hämtar");
  await expect(page.getByTestId("club-guardians")).toContainText("Blankett underskriven");
});

test("Emma links a contact person to herself", async ({ page }) => {
  await loginAs(page, PERSONAS.emma, { returnTo: "/me/family" });
  const helpers = page.getByTestId("trusted-people");
  await expect(helpers).toContainText("Bo Stöd");
  await helpers.getByTestId("open-helper").click();
  const form = helpers.getByTestId("link-form");
  await form.getByTestId("link-given").fill("Ulla");
  await form.getByTestId("link-family").fill("Stödperson");
  await form.getByTestId("link-submit").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("trusted-people")).toContainText("Ulla Stödperson");
});

test("an unknown invitation link says it is not valid", async ({ page }) => {
  await page.goto("/guardian-invitations/this-is-not-a-real-invitation-token-at-all");
  await expect(page.getByTestId("guardian-invitation-invalid")).toBeVisible();
});
