// SPDX-License-Identifier: AGPL-3.0-only
// Association work (P3.35, ADR 0093) on the demo data: what Karin sees in
// Styrelsen and Cupkommittén, that a volleyball team looks as it did, what
// the form for a new group asks, and a function turned on for boards.
import { expect, test } from "@playwright/test";

import { tap } from "./helpers.ts";
import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

const BOARD = `/groups/${GROUPS.iknStyrelsen}`;
const TEAM_ONLY = ["waitlist", "sizes", "parts", "consents", "duties", "carpools", "programmes"];

test("a board has meetings and members with assignments, and nothing for a team", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.karin, { returnTo: BOARD, mfa: true });
  const tabs = page.getByRole("navigation").filter({ hasText: "Översikt" });
  await expect(tabs).toContainText("Möten");
  await expect(tabs).toContainText("Ledamöter");
  await expect(tabs).toContainText("Dokument och protokoll");
  await expect(tabs).not.toContainText("Match");
  await expect(
    page.getByTestId("new-activity-link").or(page.getByText("Nytt möte")).first(),
  ).toBeVisible();

  // No empty list of events: making the first is under "More".
  await expect(page.locator("#group-events")).toHaveCount(0);
  await expect(page.getByTestId("group-new-event")).toHaveCount(1);

  for (const path of ["members", "activities", "settings"]) {
    await page.goto(`${BOARD}/${path}`);
    for (const key of TEAM_ONLY) await expect(page.getByTestId(`group-row-${key}`)).toHaveCount(0);
  }
  await page.goto(`${BOARD}/members`);
  // By assignment: the chair first.
  await expect(page.getByTestId("member-assignment")).toHaveText([
    "Ordförande",
    "Sekreterare",
    "Kassör",
  ]);

  await page.goto(`${BOARD}/activities/new`);
  const kind = page.getByTestId("activity-kind");
  await expect(kind).toHaveValue("meeting");
  await expect(kind.locator("option")).toHaveText(["Möte", "Övrigt"]);

  await page.goto(`${BOARD}/documents`);
  await expect(page.getByTestId("group-minutes")).toContainText("Styrelsemöte");

  await page.goto(`${BOARD}/edit`);
  for (const name of ["birthYearFrom", "level", "capacity", "admissionMode", "genderCategory"]) {
    await expect(page.locator(`[name="${name}"]`)).toHaveCount(0);
  }
});

test("an assignment is given with one tap, and taken away with another", async ({ page }) => {
  await loginAs(page, PERSONAS.karin, {
    returnTo: `/groups/${GROUPS.iknCupkommitten}/member-details`,
    mfa: true,
  });
  const row = page.getByTestId("member-details-row").filter({ hasText: PERSONAS.tilde.name });
  const deputy = row.getByTestId("assignment-deputy_member");
  const member = row.getByTestId("assignment-ordinary_member");
  await deputy.click();
  await expect(deputy).toHaveAttribute("aria-pressed", "true");
  await expect(member).toHaveAttribute("aria-pressed", "false");
  // Saved: the next tap takes it away.
  await expect(deputy).toHaveAttribute("value", "");
  await deputy.click();
  await expect(deputy).toHaveAttribute("aria-pressed", "false");
  await expect(deputy).toHaveAttribute("value", "deputy_member");
  await member.click();
  await expect(member).toHaveAttribute("aria-pressed", "true");
});

test("a volleyball team has what it had", async ({ page }) => {
  const team = `/groups/${GROUPS.svkF2017}`;
  await loginAs(page, PERSONAS.anna, { returnTo: `${team}/members`, mfa: true });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Spelare");
  for (const key of ["waitlist", "sizes", "parts", "consents"]) {
    await expect(page.getByTestId(`group-row-${key}`)).toBeVisible();
  }
  await page.goto(`${team}/activities/new`);
  await expect(page.getByTestId("activity-kind").locator('option[value="training"]')).toHaveCount(
    1,
  );
  await expect(page.getByTestId("activity-kind").locator('option[value="match"]')).toHaveCount(1);
});

test("a new group is asked what suits its kind, and a board is made without a queue", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.karin, { returnTo: `/clubs/${CLUBS.ikn}/groups/new`, mfa: true });
  const kind = page.getByTestId("group-kind");
  const queue = page.locator('[name="admissionMode"]');
  const birth = page.locator('[name="birthYearFrom"]');
  const does = page.getByTestId("group-activity");
  await kind.selectOption("team");
  await does.selectOption("key:football");
  await expect(queue).toBeVisible();
  await expect(birth).toBeVisible();
  await kind.selectOption("board");
  await does.selectOption("");
  await expect(queue).toBeHidden();
  await expect(birth).toBeHidden();
  await expect(page.getByTestId("group-kind-gives")).toBeVisible();
  // What it does decides before the kind.
  await does.selectOption("key:football");
  await expect(queue).toBeVisible();
  await does.selectOption("");
  await expect(queue).toBeHidden();
});

test("a club turns a function on for its committees, and off again", async ({ page }) => {
  await loginAs(page, PERSONAS.goran, {
    returnTo: `/clubs/${CLUBS.ikn}/activity-profiles?shows=key%3Acommittee`,
    mfa: true,
  });
  const duties = page.getByTestId("shows-duties");
  await tap(page, "shows-duties");
  await expect(duties).toHaveAttribute("aria-pressed", "true");
  await page.goto(`/groups/${GROUPS.iknCupkommitten}/activities`);
  await expect(page.getByTestId("group-row-attendance")).toBeVisible();
  await page.goto(`/clubs/${CLUBS.ikn}/activity-profiles?shows=key%3Acommittee`);
  await tap(page, "shows-duties");
  await expect(duties).toHaveAttribute("aria-pressed", "false");
});
