// SPDX-License-Identifier: AGPL-3.0-only
// The map at a place (P3.30, ADR 0089), on the invented map file
// (`pnpm ops:maps invented`; without one these tests are skipped): nothing is
// asked of another host, no cookie follows the map's pieces, and it can be
// used with the keyboard alone. Anna sets a place on the map and deletes it.
import { expect, type Page, test } from "@playwright/test";

import { axe } from "./helpers.ts";
import { watchRequests } from "./map-requests.ts";
import { CLUBS, firstUpcoming, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const PLACES = `/clubs/${CLUBS.svk}/locations`;
const HALL = "Strandvikens sporthall";

test.beforeEach(async ({ request }) => {
  const answer = await request.get("/api/v1/maps/current");
  const { map } = (await answer.json()) as { map: object | null };
  test.skip(map === null, "no map file: run pnpm ops:maps invented");
});

const hall = (page: Page) => page.getByTestId("location").filter({ hasText: HALL });
const drawn = (page: Page) => page.locator("[data-testid=place-map][data-drawn]");

test("a place opens on our own map, with its source and the same in words", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: PLACES });
  const requests = watchRequests(page);
  const button = hall(page).getByRole("button", { name: "Visa karta" });
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.click();
  await expect(drawn(page)).toBeVisible();
  await expect(page.getByRole("region", { name: `Karta över ${HALL}` })).toBeVisible();
  const source = page.getByRole("link", { name: "© OpenStreetMap contributors" });
  await expect(source).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");
  await expect(source).toBeInViewport();
  await expect(page.getByTestId("place-map-position")).toHaveText(
    `${HALL} är utmärkt: latitud 58.35040, longitud 11.93890.`,
  );
  // The address and the link to OpenStreetMap stay beside it.
  await expect(hall(page)).toContainText("Idrottsvägen 4");
  await expect(hall(page).getByRole("link", { name: "Öppna i OpenStreetMap" })).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);

  await page.getByRole("button", { name: "Zooma in" }).click();
  await expect(drawn(page)).toBeVisible();
  const { elsewhere, pieces } = await requests();
  expect(elsewhere).toEqual([]);
  expect(pieces.length).toBeGreaterThan(1);
  for (const piece of pieces) expect(piece).toEqual({ status: 206, cookie: false, referer: false });

  await hall(page).getByRole("button", { name: "Dölj kartan" }).click();
  await expect(page.getByTestId("place-map")).toHaveCount(0);
  await expect(button).toBeVisible();
});

test("an activity's place has the map too", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}/activities` });
  const row = await firstUpcoming(page.getByTestId("agenda-item").filter({ hasText: HALL }));
  await row.getByRole("link").first().click();
  const place = page.getByTestId("activity-place");
  await place.getByRole("button", { name: "Visa karta" }).click();
  await expect(drawn(page)).toBeVisible();
  await expect(place).toContainText("Ingång B, hall 2");
});

test("a tap before the page's scripts have come is not lost", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: PLACES });
  await expect(hall(page)).toBeVisible();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await held;
    await route.continue();
  });
  await page.reload({ waitUntil: "commit" });
  await hall(page).getByRole("button", { name: "Visa karta" }).click();
  release();
  await expect(drawn(page)).toBeVisible();
});

test("a new place is set on the map with the keyboard alone, and saved with the form", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.anna, { returnTo: PLACES });
  const name = `Kartplatsen ${Date.now().toString(36)}`;
  const form = page.getByTestId("new-location-form");
  await form.getByTestId("location-name").fill(name);
  await form.getByRole("button", { name: "Sätt ut på karta" }).focus();
  await page.keyboard.press("Enter");
  await expect(drawn(page)).toBeVisible();
  await expect(form.getByTestId("place-map-position")).toHaveText(
    "Platsen är inte utsatt på kartan än.",
  );
  await form.getByRole("region", { name: "Karta över platsen" }).focus();
  await page.keyboard.press("+");
  await page.keyboard.press("ArrowUp");
  await expect(drawn(page)).toBeVisible();
  const here = form.getByRole("button", { name: "Sätt platsen i kartans mitt" });
  await here.focus();
  await page.keyboard.press("Enter");
  const latitude = form.getByTestId("location-latitude");
  await expect(latitude).toHaveValue(/^5\d\.\d{5}$/);
  const first = await latitude.inputValue();
  await expect(form.getByTestId("place-map-position")).toContainText(
    `${name} är utmärkt: latitud ${first}`,
  );
  // Further north: a larger latitude.
  await form.getByRole("region", { name: "Karta över platsen" }).focus();
  await page.keyboard.press("ArrowUp");
  await expect(async () => {
    await here.focus();
    await page.keyboard.press("Enter");
    expect(Number(await latitude.inputValue())).toBeGreaterThan(Number(first));
  }).toPass();
  const chosen = await latitude.inputValue();
  await form.getByTestId("location-create").click();

  const place = page.getByTestId("location").filter({ hasText: name });
  await expect(place).toBeVisible();
  await place.getByTestId("location-edit").click();
  await expect(place.getByTestId("location-latitude")).toHaveValue(String(Number(chosen)));

  // A tap moves it; it is another place only when the form is saved.
  await place.getByRole("button", { name: "Sätt ut på karta" }).click();
  await expect(place.locator("[data-drawn]")).toBeVisible();
  const box = (await place.getByTestId("place-map").boundingBox())!;
  await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2);
  await expect(place.getByTestId("location-longitude")).not.toHaveValue("");
  await place.getByRole("button", { name: "Ta bort från kartan" }).click();
  await expect(place.getByTestId("location-latitude")).toHaveValue("");
  await expect(place.getByTestId("place-map-position")).toHaveText(/inte utsatt/);

  await page.reload();
  await place.getByTestId("location-delete").click();
  await place.getByTestId("location-delete-confirm").click();
  await expect(place).toHaveCount(0);
});

test("without the map file the page says where the place is", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: PLACES });
  await page.route("**/maps/files/**", (route) => route.abort());
  await hall(page).getByRole("button", { name: "Visa karta" }).click();
  await expect(hall(page).getByRole("status")).toContainText("Kartan kunde inte visas");
  await expect(hall(page)).toContainText("Idrottsvägen 4");
  await expect(hall(page).getByRole("button", { name: "Visa karta" })).toBeEnabled();
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("there is no button that does nothing", async ({ page }) => {
    await loginAs(page, PERSONAS.anna, { returnTo: PLACES });
    await expect(hall(page)).toContainText("Idrottsvägen 4");
    await expect(hall(page).getByRole("link", { name: "Öppna i OpenStreetMap" })).toBeVisible();
    await expect(hall(page).getByRole("button", { name: "Visa karta" })).toBeHidden();
  });
});
