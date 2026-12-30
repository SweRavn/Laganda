// SPDX-License-Identifier: AGPL-3.0-only
// Naming people with "@" in SVK F2017's channel (P3.44): suggestions with the
// keyboard, the name that leads to the person, one's own name marked, and
// names that stay when the message is edited.
import { expect, type Page, test } from "@playwright/test";

import { GROUPS, loginAs, PERSONAS } from "./personas.ts";

async function openChannel(page: Page, persona: keyof typeof PERSONAS) {
  await loginAs(page, PERSONAS[persona], { returnTo: `/groups/${GROUPS.svkF2017}` });
  await page.getByTestId("group-channels").getByTestId("chat-row").first().click();
  await expect(page.getByTestId("chat-room")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("emoji-open")).toBeEnabled();
}

test("a name is suggested, chosen with the keyboard, and marked for the one it is", async ({
  page,
  browser,
}) => {
  const stamp = Date.now();
  await openChannel(page, "erik");
  const field = page.getByTestId("chat-input");
  const options = page.getByTestId("name-suggestion");
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/v1/")) requests.push(r.url());
  });
  await field.pressSequentially("Hej @");
  await expect(options.first()).toBeVisible();
  expect(await options.count()).toBeLessThanOrEqual(8);
  await expect(page.getByRole("listbox", { name: "Personer att nämna" })).toBeVisible();
  // Escape closes the list, which stays away for this name.
  await field.press("Escape");
  await expect(options).toHaveCount(0);
  await field.fill("");
  await field.pressSequentially("Hej @lindq");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await field.press("ArrowDown");
  await field.press("ArrowUp");
  await expect(field).toHaveAttribute("aria-activedescendant", /-0$/);
  await field.fill("");
  await field.pressSequentially("Hej @anna l");
  await expect(options).toHaveText([PERSONAS.anna.name]);
  // Nothing is asked of the server while one writes.
  expect(requests).toEqual([]);
  // Enter chooses; it does not send.
  await field.press("Enter");
  await expect(field).toHaveValue(`Hej @${PERSONAS.anna.name} `);
  await expect(field).toBeFocused();
  await field.pressSequentially(`tar du bollarna ${stamp}?`);
  await field.press("Enter");
  const body = page.getByTestId("chat-body").filter({ hasText: String(stamp) });
  await expect(body).toHaveText(`Hej @${PERSONAS.anna.name} tar du bollarna ${stamp}?`);
  const name = body.getByTestId("chat-name");
  await expect(name).toHaveText(`@${PERSONAS.anna.name}`);

  // Edited: the name is still a name.
  const message = page.getByTestId("chat-message").filter({ hasText: String(stamp) });
  await message.getByRole("button", { name: "Redigera" }).click();
  const edit = page.getByTestId("chat-edit-input");
  await expect(edit).toHaveValue(new RegExp(`@${PERSONAS.anna.name}`));
  await edit.fill(`@${PERSONAS.anna.name}s bollar ${stamp}`);
  await page.getByRole("button", { name: "Spara" }).first().click();
  await expect(body).toHaveText(`@${PERSONAS.anna.name}s bollar ${stamp}`);
  await expect(name).toHaveText(`@${PERSONAS.anna.name}`);

  const anna = await browser.newContext({ locale: "sv-SE" });
  const hers = await anna.newPage();
  await openChannel(hers, "anna");
  const mine = hers.getByTestId("chat-body").filter({ hasText: String(stamp) });
  await expect(mine.getByTestId("chat-me")).toHaveText(`@${PERSONAS.anna.name} (du)`);
  await expect(mine.getByTestId("chat-name")).toHaveCount(0);
  await anna.close();
});

test("the name of somebody in the group leads to them", async ({ page }) => {
  await openChannel(page, "erik");
  const stamp = Date.now();
  const field = page.getByTestId("chat-input");
  await field.pressSequentially("@johan n");
  await field.press("Tab");
  await expect(field).toHaveValue(`@${PERSONAS.johan.name} `);
  await field.pressSequentially(String(stamp));
  await field.press("Enter");
  const body = page.getByTestId("chat-body").filter({ hasText: String(stamp) });
  await body.getByRole("link", { name: `@${PERSONAS.johan.name}` }).click();
  await expect(page).toHaveURL(new RegExp(`/people/${PERSONAS.johan.id}\\?clubId=`));
  await expect(page.getByRole("heading", { name: PERSONAS.johan.name }).first()).toBeVisible();
});

test("a refused name is sent as words", async ({ page }) => {
  await openChannel(page, "erik");
  const stamp = Date.now();
  const bodies: { id: string; mentions?: unknown[] }[] = [];
  await page.route(/\/chats\/[^/]+\/messages$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    bodies.push(route.request().postDataJSON() as { id: string });
    if (bodies.length > 1) return route.continue();
    return route.fulfill({
      status: 403,
      json: { status: 403, title: "Forbidden", detail: "chat_name_not_in_chat" },
    });
  });
  const field = page.getByTestId("chat-input");
  await field.pressSequentially("@anna l");
  await page.getByTestId("name-suggestion").first().click();
  await field.pressSequentially(String(stamp));
  await page.getByTestId("chat-send").click();
  const body = page.getByTestId("chat-body").filter({ hasText: String(stamp) });
  await expect(body).toHaveText(`@${PERSONAS.anna.name} ${stamp}`);
  await expect(body.getByTestId("chat-name")).toHaveCount(0);
  expect(bodies).toHaveLength(2);
  expect(bodies[0]!.mentions).toHaveLength(1);
  expect(bodies[1]).not.toHaveProperty("mentions");
  expect(bodies[1]!.id).toBe(bodies[0]!.id);
});
