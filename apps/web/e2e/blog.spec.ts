// SPDX-License-Identifier: AGPL-3.0-only
// A group's files and the blog inside the club (P3.29) on the demo data: Erik
// puts a file on F2017 without making a folder, writes a post for the team
// only, which Mikael (a player's father) reads and Karin (in another club)
// does not find; it goes out to the public page and back in, and then Erik
// takes it away. Who reads what is covered by the
// API's integration tests.

import { expect, test } from "@playwright/test";

import { GROUPS, loginAs, PERSONAS } from "./personas.ts";

test("a file straight on the team, and a post for the team only", async ({ page, browser }) => {
  const group = `/groups/${GROUPS.svkF2017}`;
  await loginAs(page, PERSONAS.erik, { returnTo: `${group}/documents` });
  await page.getByTestId("group-upload").click();
  const form = page.getByTestId("upload-form");
  await form.locator('input[type="file"]').setInputFiles(
    ["Packlista 1.txt", "Packlista 2.txt"].map((name) => ({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from("Bollar och vattenflaskor.\n"),
    })),
  );
  await form.getByTestId("upload").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("group-files")).toContainText("Packlista 2.txt");

  await page.getByTestId("group-tab-blog").click();
  await page.getByTestId("blog-write").click();
  await expect(page.getByTestId("reach-group")).toBeChecked();
  const title = `Bollar på vinden ${Date.now()}`;
  await page.locator('input[name="title"]').fill(title);
  await page.locator('textarea[name="body"]').fill("Vi hittade **tolv** bollar.");
  await page.getByRole("button", { name: "Spara och gå vidare" }).click();
  await expect(page).toHaveURL(/\/public-posts\/[0-9a-f-]{36}/);
  await expect(page.getByTestId("reach-group")).toBeChecked();
  await page.getByRole("button", { name: "Publicera", exact: true }).click();
  // The worker checks it; the page follows by itself.
  const seen = page.getByRole("link", { name: "Se inlägget som andra ser det" });
  await expect(seen).toBeVisible({ timeout: 60_000 });
  const path = new URL((await seen.getAttribute("href"))!, page.url()).pathname;
  expect(path).toMatch(/^\/posts\/[0-9a-f-]{36}$/);

  const reader = await browser.newPage();
  await loginAs(reader, PERSONAS.mikael, { returnTo: `${group}/blog` });
  await reader.getByRole("link", { name: title }).click();
  await expect(reader.getByTestId("post-body")).toContainText("Vi hittade tolv bollar.");
  await expect(reader.getByTestId("post-facts")).toContainText("För F2017");
  await reader.close();
  const stranger = await browser.newPage();
  await loginAs(stranger, PERSONAS.karin, { returnTo: "/" });
  await stranger.goto(path);
  await expect(stranger.getByText(title)).toHaveCount(0);
  await expect(stranger.getByTestId("post-body")).toHaveCount(0);
  await stranger.close();

  // Out to the public page, and back in: the address stops answering at once.
  const move = async (reach: string) => {
    await page.getByText("Ändra vem som kan läsa").click();
    const form = page.getByTestId("reach-form");
    await form.getByTestId(`reach-${reach}`).check();
    await form.locator('input[name="confirm"]').check();
    await form.getByTestId("reach-save").click();
  };
  await move("public");
  const outside = page.getByRole("link", { name: "Se det på webbplatsen" });
  await expect(outside).toBeVisible({ timeout: 60_000 });
  const address = (await outside.getAttribute("href"))!;
  const visitor = await browser.newPage();
  await visitor.goto(address);
  await expect(visitor.getByRole("heading", { name: title })).toBeVisible();
  await move("group");
  await expect(outside).toHaveCount(0);
  await visitor.goto(address);
  await expect(visitor.getByRole("heading", { name: title })).toHaveCount(0);
  await visitor.close();

  await page.getByText("Ta bort inlägget").click();
  await page.getByRole("button", { name: "Ta bort", exact: true }).click();
  // Gone once the answer is here; leaving before that would stop the request.
  await expect(page.getByTestId("post-withdraw-open")).toHaveCount(0);
  await page.goto(`${group}/blog`);
  await expect(page.getByText(title)).toHaveCount(0);
});
