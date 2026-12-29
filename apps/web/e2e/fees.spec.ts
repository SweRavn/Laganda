// SPDX-License-Identifier: AGPL-3.0-only
// Member fees in the web app (P3.7) on the demo data: SVK invoiced the
// year's membership fees six weeks ago and F2017's training fee ten days
// ago, and takes payments with the fake provider (no real money). Anna
// pays Elsa's training fee from "Avgifter och betalningar"; Sara (SVK's
// treasurer) adds a fee, sees its run worked out and sends it, fetches the
// invoices as a file, sends the reminders
// that are due, registers a bank payment and credits an invoice with a
// second factor; Erik (F2017's head coach) sees which players have paid.
import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, openInGroup, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

test("a parent pays a child's training fee", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/payments" });
  const invoice = page
    .getByTestId("fees-to-pay")
    .getByTestId("fee-invoice")
    .filter({ hasText: PERSONAS.elsa.name });
  await expect(invoice).toContainText("1 200,00");
  await invoice.getByTestId("fee-invoice-open").click();

  await page.waitForURL(/\/me\/fees\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("fee-invoice-line")).toContainText("Träningsavgift F2017");
  await expect(page.getByTestId("fee-bank-account")).toHaveText("5050-1055");
  await expect(page.getByTestId("fee-reference")).toHaveText(/^\d+$/);
  await page.getByTestId("fee-pay").click();

  await page.waitForURL(/\/me\/payments\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("payment-amount")).toContainText("1 200,00");
  await page.getByTestId("pay-submit").click();
  await expect(page.getByTestId("payment-state")).toHaveAttribute("data-status", "paid", {
    timeout: 20_000,
  });

  await page.goto("/me/payments");
  await expect(
    page
      .getByTestId("fees-settled")
      .getByTestId("fee-invoice")
      .filter({ hasText: PERSONAS.elsa.name }),
  ).toContainText("Betald");
  await expect(page.getByTestId("fees-to-pay")).toHaveCount(0);
});

test("a tap on what is overdue shows who it is, with the reminders beside (P3.33 F)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/fees` });
  for (const sum of ["paid", "open", "overdue"]) {
    await page.goto(`/clubs/${CLUBS.svk}/fees`);
    const row = page.getByRole("listitem").filter({ has: page.getByTestId(`fees-summary-${sum}`) });
    const count = Number(/(\d+) faktur/.exec(await row.innerText())![1]);
    const minor = (text: string) => Number(text.replace(/[^\d,]/g, "").replace(",", ""));
    const amount = minor(await page.getByTestId(`fees-amount-${sum}`).innerText());
    await page.getByTestId(`fees-summary-${sum}`).click();
    await page.waitForURL(new RegExp(`sum=${sum}`));
    await expect(page.getByTestId(`fee-sum-${sum}`)).toHaveAttribute("aria-current", "page");
    // The number and the list say the same.
    await expect(page.getByTestId("club-fee-invoice")).toHaveCount(count);
    const listed = await page.getByTestId("club-fee-invoice-amount").allInnerTexts();
    expect(listed.map(minor).reduce((a, b) => a + b, 0)).toBe(amount);
  }
  await expect(
    page.getByTestId("club-fee-invoice").filter({ hasText: PERSONAS.erik.name }).first(),
  ).toContainText("Förfallen");
  // Nothing scrolls sideways on a phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.getByTestId("fee-to-reminders").click();
  await expect(page.getByTestId("fee-reminders")).toBeVisible();
});

for (const javaScriptEnabled of [true, false]) {
  test.describe(javaScriptEnabled ? "a fee on a phone" : "a fee without JavaScript", () => {
    test.use({ javaScriptEnabled, viewport: { width: 360, height: 740 } });

    test("is made with check boxes; the uncommon waits under More choices (P3.33 F)", async ({
      page,
    }) => {
      await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/fees/plans`, mfa: true });
      const form = page.getByTestId("fee-plan-form");
      await expect(form.locator("select[multiple]")).toHaveCount(0);
      await expect(page.getByTestId("fee-plan-sibling")).toBeHidden();
      await expect(page.getByTestId("fee-plan-dates")).toBeHidden();
      await page.getByTestId("fee-plan-period").selectOption("dates");
      await expect(page.getByTestId("fee-plan-dates")).toBeVisible();
      await page.getByTestId("fee-plan-period").selectOption("calendar_year");
      const name = `Tröjavgift ${javaScriptEnabled ? "A" : "B"}`;
      await page.getByTestId("fee-plan-name").fill(name);
      await page.getByTestId("fee-plan-amount").fill("150");
      const groups = page.getByTestId("fee-plan-groups");
      await groups.getByLabel("F2017", { exact: true }).check();
      const search = page.getByTestId("check-list-search");
      if (javaScriptEnabled) {
        await search.fill("herr");
        await expect(groups.getByLabel("Herr senior")).toBeVisible();
        // What is ticked stays in view; the rest is out of the way.
        await expect(groups.getByLabel("F2017", { exact: true })).toBeVisible();
        expect(await groups.getByRole("checkbox").count()).toBeLessThan(
          await groups.locator("input[type=checkbox]").count(),
        );
      } else {
        await expect(search).toBeHidden();
      }
      await groups.getByLabel("Herr senior").check();
      await page.getByTestId("fee-plan-more").locator("summary").click();
      await page.getByTestId("fee-plan-sibling").fill("10");
      await page.getByTestId("fee-plan-submit").click();
      await expect(page.getByTestId("notice")).toBeVisible();
      const plan = page
        .getByTestId("fee-plan")
        .filter({ has: page.locator(`input[name="name"][value="${name}"]`) });
      await expect(plan).toContainText("Herr senior");
      await expect(plan).toContainText("F2017");
      await expect(plan).toContainText("10 % syskonrabatt");
      // Not in use afterwards: the next test's run is of its own fee.
      await plan.locator('input[name="active"]').uncheck();
      await plan.getByRole("button").click();
      await expect(plan.locator('input[name="active"]')).not.toBeChecked();
    });
  });
}

test("the treasurer adds a fee and sends its invoices", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/fees`, mfa: true });
  await expect(page.getByTestId("fees-summary-paid")).toBeVisible();
  await page.getByTestId("fees-tab-plans").click();

  await page.getByTestId("fee-plan-name").fill("Materialavgift");
  await page.getByTestId("fee-plan-kind").selectOption("other");
  await page.getByTestId("fee-plan-amount").fill("100");
  await page.getByTestId("fee-plan-type-active").check();
  await page.getByTestId("fee-plan-submit").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(
    page.getByTestId("fee-plan").filter({ has: page.locator('input[value="Materialavgift"]') }),
  ).toContainText("Annan avgift");

  await page.getByTestId("fees-tab-runs").click();
  await page.getByTestId("fee-run-name").fill("Materialavgift");
  await page.locator('[data-testid="fee-run-plan"][data-plan-name="Materialavgift"]').check();
  await page.getByTestId("fee-run-start").click();

  // The server works the invoices out; the page follows by itself (P3.10).
  await page.waitForURL(/\/fees\/runs\/[0-9a-f-]{36}/);
  const run = page.getByTestId("fee-run-page");
  await expect(run).toHaveAttribute("data-status", "previewed", { timeout: 30_000 });
  await expect(page.getByTestId("fee-run-counts")).toContainText("fakturor");
  await expect(page.getByTestId("fee-run-without-payer")).toBeVisible();
  await expect(page.getByTestId("fee-run-invoice").first()).toBeVisible();
  await page.getByTestId("fee-run-send").click();
  await expect(run).toHaveAttribute("data-status", "confirmed", { timeout: 30_000 });
  await page.getByTestId("fee-run-to-invoices").click();
  await expect(page.getByTestId("club-fee-invoice").first()).toBeVisible();

  await page.getByTestId("fees-tab-runs").click();
  await expect(page.getByTestId("fee-run").filter({ hasText: "Materialavgift" })).toHaveCount(1);
  // Nor is it among those that wait (the demo's own preview is).
  await expect(page.getByTestId("fee-run-open").filter({ hasText: "Materialavgift" })).toHaveCount(
    0,
  );
});

test("the preview asks about who seldom comes, a leader answers and they are left out", async ({
  browser,
}) => {
  // Without scripts and on a small phone (P3.40 B).
  const open = async (persona: (typeof PERSONAS)["sara" | "erik"], returnTo: string) => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 360, height: 740 },
    });
    const page = await context.newPage();
    await loginAs(page, persona, { returnTo });
    return page;
  };
  const sara = await open(PERSONAS.sara, `/clubs/${CLUBS.svk}/fees/runs`);
  await sara
    .getByTestId("fee-run-open")
    .filter({ hasText: "Avgifter för nya i F2017" })
    .getByRole("link")
    .click();
  const run = sara.getByTestId("fee-run-page");
  await expect(run).toHaveAttribute("data-status", "previewed");
  const person = sara.getByTestId("fee-run-below").getByTestId("fee-run-person");
  await expect(person).toHaveCount(1);
  await expect(person).toContainText("F2017");
  // Never how often they came, nor since when.
  await expect(person).not.toContainText(/%|\d+ av \d+|\d{4}-\d\d/);
  await expect(person.getByTestId("fee-run-ask")).toHaveCount(0);

  const erik = await open(PERSONAS.erik, `/groups/${GROUPS.svkF2017}/attendance`);
  await erik.getByRole("main").locator('a[href$="/member-questions"]').click();
  await expect(erik.getByTestId("member-question")).toHaveCount(1);
  await expect(erik.getByRole("main")).not.toContainText(/avgift|faktur|%/i);
  await erik.getByTestId("member-question-has_stopped").click();
  await expect(erik.getByTestId("member-question-has_stopped")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await sara.reload();
  await expect(person.getByTestId("fee-run-person-stopped")).toBeVisible();
  await person.getByTestId("fee-run-leave-out").click();
  await expect(async () => {
    await sara.reload();
    await expect(run).toHaveAttribute("data-status", "previewed", { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expect(sara.getByTestId("fee-run-below")).toHaveCount(0);
  await expect(sara.getByTestId("fee-run-left-out").getByTestId("fee-run-person")).toHaveCount(1);
  for (const page of [sara, erik]) {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(wide).toBeLessThanOrEqual(360);
    await page.context().close();
  }
});

test("the treasurer fetches the invoices as a file, without names", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/fees/invoices` });
  const download = page.waitForEvent("download");
  await page.getByTestId("fee-export-submit").click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^invoices-.*\.csv$/);
  const csv = await readFile(await file.path(), "utf8");
  expect(csv.split("\n").length).toBeGreaterThan(5);
  expect(csv).not.toContain("Lindqvist");
});

test("the treasurer sends the reminders that are due", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, {
    returnTo: `/clubs/${CLUBS.svk}/fees/reminders`,
    mfa: true,
  });
  // The membership invoices went out six weeks ago: the unpaid ones are due their first reminder.
  const candidates = page.getByTestId("fee-reminder-candidate");
  await expect(candidates.first()).toBeVisible();
  // Erik had his first reminder already, with a new last day to pay.
  await expect(candidates.filter({ hasText: PERSONAS.erik.name })).toHaveCount(0);
  await page.getByTestId("fee-reminders-send").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("fee-reminders-empty")).toBeVisible();
});

test("the treasurer registers a bank payment and credits an invoice", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, {
    returnTo: `/clubs/${CLUBS.svk}/fees/invoices?status=open`,
    mfa: true,
  });
  const peter = page
    .getByTestId("club-fee-invoice")
    .filter({ hasText: PERSONAS.peter.name })
    .filter({ hasText: "300,00" });
  await peter.getByRole("link").first().click();
  await page.waitForURL(/\/fees\/invoices\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("fee-invoice-reminder")).toHaveCount(1);
  await expect(page.getByTestId("fee-register-amount")).toHaveValue("300");
  await page.getByTestId("fee-register-submit").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("club-fee-invoice")).toHaveAttribute("data-status", "paid");
  await expect(page.getByTestId("fee-invoice-payment")).toContainText("Registrerad för hand");

  await page.goto(`/clubs/${CLUBS.svk}/fees/invoices?status=open`);
  await page
    .getByTestId("club-fee-invoice")
    .filter({ hasText: PERSONAS.mats.name })
    .filter({ hasText: "300,00" })
    .getByRole("link")
    .first()
    .click();
  await page.waitForURL(/\/fees\/invoices\/[0-9a-f-]{36}$/);
  await page.getByTestId("fee-credit-reason").fill("Hedersmedlem sedan i våras");
  await page.getByTestId("fee-credit-submit").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("club-fee-invoice")).toHaveAttribute("data-status", "credited");
  await expect(page.getByTestId("fee-credit-notes")).toContainText("Kreditfaktura");
});

test("the head coach sees who has paid, without amounts", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await openInGroup(page, "money", "fees");
  await expect(page.getByTestId("group-fees-counts")).toContainText("Betalda:");
  await expect(
    page.getByTestId("group-fee").filter({ hasText: PERSONAS.elsa.name }),
  ).toHaveAttribute("data-state", "paid");
  await expect(
    page.getByTestId("group-fee").filter({ hasText: PERSONAS.maja.name }),
  ).toHaveAttribute("data-state", "open");
  await expect(page.getByTestId("group-fees-page")).not.toContainText("kr");
});

test("the member register shows who has paid this year's membership fee", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/members` });
  const fee = async (person: { id: string; name: string }) => {
    await page.goto(`/clubs/${CLUBS.svk}/members?q=${encodeURIComponent(person.name)}`);
    return page.locator(`[data-person="${person.id}"]`).getByTestId("register-fee");
  };
  const anna = await fee(PERSONAS.anna);
  await expect(anna).toHaveAttribute("data-state", "paid");
  await expect(anna).toContainText("Betald");
  await expect(await fee(PERSONAS.erik)).toHaveAttribute("data-state", "overdue");
});
