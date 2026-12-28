// SPDX-License-Identifier: AGPL-3.0-only
// Facility booking on the web (P3.15 part A) on the demo data: Erik asks for
// a court for F2017 and Sara approves it; a colliding time is explained with
// free ones beside it; Anna rents for herself and other members see only
// that the time is let; the setup says what it affects before it saves. An
// activity books its place (part C): the form says whether it is free, and it
// is saved also when it is not.
import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const FACILITIES = `/clubs/${CLUBS.svk}/facilities`;
const HALL = "0199a000-0000-7000-8079-000000000001";
/** A Sunday (groups are not confirmed at once then) or a Saturday, weeks from now. */
const dayIn = (weeks: number, weekday: 0 | 6) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + weeks * 7 + weekday - date.getUTCDay());
  return date.toISOString().slice(0, 10);
};
const SUNDAY = dayIn(15, 0);
const SATURDAY = dayIn(15, 6);

async function check(page: Page, values: Record<string, string>) {
  const form = page.getByTestId("booking-check-form");
  for (const [name, value] of Object.entries(values)) {
    const field = form.locator(`[name="${name}"]`);
    if (name === "who" || name === "spaceId") await field.selectOption({ label: value });
    else await field.fill(value);
  }
  await form.getByTestId("booking-check").click();
}

let request = "";
let rental = "";
const activities: string[] = [];

test("a leader asks for a court for the team", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}/bookings` });
  // The demo's Sundays wait; the trainings are booked.
  await expect(page.getByTestId("booking-requests")).toContainText("Väntar på svar");
  await page.getByTestId("group-book-link").click();
  await expect(page.getByTestId("booking-day")).toBeVisible();
  await check(page, {
    who: "F2017",
    spaceId: "Bana 1",
    date: SUNDAY,
    start: "14:00",
    end: "15:30",
  });
  await expect(page.getByTestId("booking-check-result")).toContainText("Tiden är ledig.");
  await page.getByTestId("booking-send").click();
  await expect(page.getByTestId("booking-status")).toHaveText("Väntar på svar");
  await expect(page.getByTestId("notice")).toBeVisible();
  // A leader does not decide.
  await expect(page.getByTestId("booking-decide-form")).toHaveCount(0);
  request = new URL(page.url()).pathname;
});

test("someone who decides finds it and approves it", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: FACILITIES });
  await page.getByTestId("booking-requests-link").click();
  await expect(page.getByTestId("booking-request").first()).toBeVisible();
  await page.goto(request);
  // Declining needs a reason.
  await page.getByTestId("booking-decline").click();
  await expect(page.getByTestId("form-error")).toBeVisible();
  await expect(page.getByTestId("booking-status")).toHaveText("Väntar på svar");
  await page.getByTestId("booking-approve").click();
  await expect(page.getByTestId("booking-status")).toHaveText("Bokad");
});

test("a time that is taken is explained, with free ones beside it", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, {
    returnTo: `${FACILITIES}?placeId=${HALL}&date=${SUNDAY}`,
  });
  await expect(page.getByTestId("booking-day")).toContainText("F2017");
  // Half A has court 1's units.
  await check(page, { who: "F2017", spaceId: "Halva A", start: "14:30", end: "15:30" });
  await expect(page.getByTestId("booking-taken")).toContainText("Upptaget: F2017 (Bana 1)");
  await page.getByTestId("booking-suggestions").getByRole("link").first().click();
  await expect(page.getByTestId("booking-check-result")).toContainText("Tiden är ledig.");
});

test("a member rents for herself", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, {
    returnTo: `${FACILITIES}?placeId=${HALL}&date=${SATURDAY}`,
  });
  await check(page, {
    who: "Mig själv",
    spaceId: "Bana 3",
    start: "13:00",
    end: "15:00",
  });
  await expect(page.getByTestId("booking-check-result")).toContainText("Tiden är ledig.");
  await page.getByTestId("booking-request-form").locator("[name=purpose]").selectOption("party");
  await page.getByTestId("booking-send").click();
  await expect(page.getByTestId("booking-status")).toHaveText("Väntar på svar");
  rental = new URL(page.url()).pathname;
  await page.goto("/me/bookings");
  await expect(page.getByTestId("booking-request").first()).toContainText("Bana 3");

  await loginAs(page, PERSONAS.sara, { returnTo: rental });
  await expect(page.getByTestId("booking-request-page")).toContainText("Anna Lindqvist");
  await page.getByTestId("booking-approve").click();
  await expect(page.getByTestId("booking-status")).toHaveText("Bokad");
});

test("an activity books its place, and is saved also when it is taken", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}/activities/new` });
  const time = async (start: string, end: string) => {
    await page.getByTestId("activity-date").fill(SATURDAY);
    await page.getByTestId("activity-startTime").fill(start);
    await page.getByTestId("activity-endTime").fill(end);
  };
  const place = page.locator("[name=locationId]");
  const check = page.getByTestId("place-check");
  await place.selectOption({ label: "Strandvikens sporthall · Bana 1" });
  await time("08:00", "09:00");
  await expect(check).toContainText("Ledigt. Platsen bokas när du sparar.");
  await page.getByTestId("activity-create").click();
  await page.waitForURL(/\/activities\/.*saved=1/);
  await expect(page.getByTestId("activity-place-booking")).toHaveText("Bokad: Bana 1");
  activities.push(new URL(page.url()).pathname);

  // Halva A has court 1's units: taken by the activity above, with free times beside it.
  await page.goto(`/groups/${GROUPS.svkF2017}/activities/new`);
  await place.selectOption({ label: "Strandvikens sporthall · Halva A" });
  await time("08:30", "09:30");
  await expect(check).toContainText("Upptaget. Du kan spara ändå");
  await expect(page.getByTestId("place-check-taken")).toContainText("F2017 (Bana 1)");
  await expect(
    page.getByTestId("place-check-suggestions").getByRole("button").first(),
  ).toBeVisible();
  await page.getByTestId("activity-create").click();
  await page.waitForURL(/\/activities\/.*saved=1/);
  const status = page.getByTestId("activity-place-booking");
  await expect(status).toContainText("Platsen är inte bekräftad");
  await expect(status).toContainText("F2017 (Bana 1)");
  activities.push(new URL(page.url()).pathname);

  // A player's parent learns that it is not confirmed, and no more.
  await loginAs(page, PERSONAS.mikael, { returnTo: activities[1]! });
  await expect(status).toHaveText("Platsen är inte bekräftad");
});

test("other members see that the time is let, and not to whom", async ({ page }) => {
  await loginAs(page, PERSONAS.maja, {
    returnTo: `${FACILITIES}?placeId=${HALL}&date=${SATURDAY}`,
  });
  const day = page.getByTestId("booking-day");
  await expect(day).toContainText("Uthyrt");
  await expect(day).not.toContainText("Fest eller kalas");
  await expect(page.getByTestId("facilities")).not.toContainText("Lindqvist");
  await expect(page.getByTestId("booking-requests-link")).toHaveCount(0);
  await expect(page.getByTestId("booking-settings-link")).toHaveCount(0);
  await page.goto(rental);
  await expect(page.getByTestId("booking-request-page")).toHaveCount(0);
});

test("the setup says what it affects before it saves", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: FACILITIES });
  await page.getByTestId("booking-settings-link").click();
  await expect(page.getByTestId("booking-examples")).toContainText(
    "När Bana 1 är bokad är också Hela hallen och Halva A upptagna.",
  );
  // The whole hall has coming times: taking it away is confirmed first.
  await page.getByTestId("booking-spaces-remove").first().click();
  await page.getByTestId("booking-setup-save").click();
  await expect(page.getByTestId("booking-setup-effects")).toContainText("Inget är sparat än");
  await page.goto(FACILITIES);
  await expect(page.getByTestId("booking-check-form").locator("[name=spaceId]")).toContainText(
    "Hela hallen",
  );
  // A change that affects nothing is saved at once.
  await page.getByTestId("booking-settings-link").click();
  await page.locator('[name="maxDaysAhead"]').fill("401");
  await page.getByTestId("booking-setup-save").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await page.locator('[name="maxDaysAhead"]').fill("400");
  await page.getByTestId("booking-setup-save").click();
  await expect(page.locator('[name="maxDaysAhead"]')).toHaveValue("400");
});

test("the times are cancelled again", async ({ page }) => {
  // Cancelling the activities frees their place.
  for (const path of activities) {
    await loginAs(page, PERSONAS.erik, { returnTo: path });
    await page.getByTestId("more").click();
    await page.getByTestId("activity-cancel-open").click();
    await page.getByTestId("activity-cancel").click();
    await expect(page.getByTestId("activity-cancelled")).toBeVisible();
    await expect(page.getByTestId("activity-place-booking")).toHaveCount(0);
  }
  for (const [persona, path] of [
    [PERSONAS.anna, rental],
    [PERSONAS.erik, request],
  ] as const) {
    await loginAs(page, persona, { returnTo: path });
    await page.getByTestId("booking-cancel-all").click();
    await page.getByTestId("booking-cancel-confirm").click();
    await expect(page.getByTestId("booking-status")).toHaveText("Avbokad");
  }
});
