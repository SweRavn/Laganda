// SPDX-License-Identifier: AGPL-3.0-only
// The page with the text editor that the mobile app carries (P3.28 part D,
// ADR 0088), in Chromium at a phone's size with this test as the app around
// it. Nothing else is running: the document is the one in the repository.
import { type AppMessage, type PageMessage } from "@laganda/editor/messages";
import built from "@laganda/editor/page" with { type: "json" };
import { expect, type Page, test } from "@playwright/test";

const PICTURE = "0199a000-0000-7000-8000-000000000001";
const DOT =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const START: Extract<AppMessage, { type: "start" }> = {
  type: "start",
  text: "",
  maxLength: 200,
  headings: false,
  pictures: true,
  locale: "sv",
  label: "Text",
  noAlt: "Bild utan beskrivning",
  focus: false,
  look: {
    dark: false,
    size: 16,
    fg: "#1d1626",
    bg: "#ffffff",
    muted: "#5b5366",
    border: "#dcd5e5",
    accent: "#7f5bb5",
    accentSoft: "#eee8f6",
  },
  images: [],
};

test.use({ viewport: { width: 360, height: 300 }, hasTouch: true, isMobile: true });

/** The app around the page: what it hears, and how it speaks (as Android's web view does). */
async function open(page: Page, over: Partial<typeof START> = {}) {
  const requests: string[] = [];
  const violations: string[] = [];
  page.on("console", (m) => violations.push(m.text()));
  // What the page's policy refuses never comes here.
  await page.context().route("**/*", (route) => {
    const url = route.request().url();
    if (url !== "https://app.test/") requests.push(url);
    return route.fulfill({
      contentType: "text/html",
      body: url === "https://app.test/" ? built.html : "elsewhere",
    });
  });
  await page.addInitScript(() => {
    const told: unknown[] = [];
    Object.assign(window, {
      told,
      ReactNativeWebView: { postMessage: (m: string) => told.push(JSON.parse(m)) },
    });
  });
  await page.goto("https://app.test/");
  const say = (message: unknown, raw = false) =>
    page.evaluate(
      (data) => {
        document.dispatchEvent(new MessageEvent("message", { data }));
      },
      raw ? (message as string) : JSON.stringify(message),
    );
  const told = () => page.evaluate(() => (window as unknown as { told: PageMessage[] }).told);
  const last = async <T extends PageMessage["type"]>(type: T) =>
    (await told()).filter((m): m is Extract<PageMessage, { type: T }> => m.type === type).at(-1);
  const stored = async () => (await last("text"))?.text;
  expect(await told()).toContainEqual({ type: "ready" });
  await say({ ...START, ...over });
  const text = page.getByRole("textbox");
  await expect(text).toBeVisible();
  return { say, told, last, stored, text, requests, violations };
}

test("a text is formatted with the app's buttons and told at every change", async ({ page }) => {
  const { say, last, stored, text, violations } = await open(page);
  await expect(text).toHaveAccessibleName("Text");
  await text.tap();
  await page.keyboard.type("Ta med **bollar**.");
  await expect.poll(stored).toBe("Ta med **bollar**.");
  await say({ type: "run", tool: "undo" });
  await expect.poll(async () => (await last("status"))?.disabled.redo).toBe(false);
  await say({ type: "run", tool: "redo" });
  await expect.poll(stored).toBe("Ta med **bollar**.");
  await page.keyboard.press("Enter");
  await say({ type: "run", tool: "bullets" });
  await expect.poll(async () => (await last("status"))?.pressed.bullets).toBe(true);
  await page.keyboard.type("Skor");
  await page.keyboard.press("Enter");
  await say({ type: "run", tool: "em" });
  await page.keyboard.type("Vatten");
  await expect.poll(stored).toBe("Ta med **bollar**.\n\n- Skor\n- *Vatten*");
  expect(violations).toEqual([]);
});

test("links go through the app, and none of them is ever followed", async ({ page }) => {
  const { say, last, stored, text, requests } = await open(page, {
    text: "Läs [reglerna](https://example.org/regler) först",
  });
  // Every way a tap can follow it.
  await text.getByText("reglerna").tap();
  await text.getByText("reglerna").click({ modifiers: ["Control"] });
  await text.getByText("reglerna").click({ button: "middle" });
  expect(page.url()).toBe("https://app.test/");
  expect(page.context().pages()).toHaveLength(1);
  expect(requests).toEqual([]);
  await text.getByText("reglerna").tap();
  await say({ type: "ask", what: "link" });
  await expect
    .poll(async () => (await last("link"))?.link)
    .toEqual({ href: "https://example.org/regler", text: "reglerna" });
  // The app's own field has the focus while the address is typed.
  await text.evaluate((el) => (el as HTMLElement).blur());
  await say({ type: "link", href: "mailto:a@example.org", text: "mejla" });
  await expect.poll(stored).toBe("Läs [mejla](mailto:a@example.org) först");
  // What is no link is dropped, also from the app.
  await say({ type: "link", href: "javascript:alert(1)", text: "fel" });
  await say({ type: "run", tool: "undo" });
  await expect.poll(stored).toBe("Läs [reglerna](https://example.org/regler) först");
});

test("a picture is put in, shown from the app's data, and described", async ({ page }) => {
  const line = `![Kartan](picture:${PICTURE})`;
  const { say, last, stored, text, requests } = await open(page, { text: "Före\n\nEfter" });
  await text.getByText("Före").tap();
  await page.keyboard.press("End");
  await say({ type: "ask", what: "picture" });
  await expect.poll(async () => (await last("picture"))?.chosen).toBeNull();
  await say({ type: "picture", picture: { id: PICTURE, alt: "Kartan" } });
  await expect.poll(stored).toBe(`Före\n\n${line}\n\nEfter`);
  await expect(text.locator("figcaption")).toHaveText("Kartan");
  await expect(text.locator("figure img")).toHaveCount(0);
  // Its image comes a moment later.
  await say({ type: "images", images: [{ id: PICTURE, alt: "Kartan", src: DOT }] });
  const image = text.getByRole("img", { name: "Kartan" });
  await expect(image).toHaveAttribute("src", DOT);
  expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await text.locator("figure").tap();
  await say({ type: "ask", what: "picture" });
  await expect
    .poll(async () => (await last("picture"))?.chosen)
    .toEqual({ id: PICTURE, alt: "Kartan" });
  await say({ type: "picture", picture: null });
  await expect.poll(stored).toBe("Före\n\nEfter");
  expect(requests).toEqual([]);
});

test("nothing is fetched, kept or run, whatever is pasted or tried", async ({ page }) => {
  const { stored, text, requests } = await open(page);
  await text.tap();
  await text.evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/html",
      `<p>Hej <b>alla</b> <a href="javascript:window.bad=1">fel</a> <a href="https://example.org/a">rätt</a></p>
       <img src="https://example.org/x.png" onerror="window.bad=1"><script>window.bad=1</script>`,
    );
    clipboardData.setData("text/plain", "x");
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  await expect.poll(stored).toContain("Hej **alla** fel [rätt](https://example.org/a)");
  expect(await stored()).not.toMatch(/[<>]|javascript|x\.png/);
  const tried = await page.evaluate(async () => {
    const image = new Image();
    const refused = new Promise<string>((resolve) => {
      image.onload = () => resolve("loaded");
      image.onerror = () => resolve("refused");
    });
    image.src = "https://example.org/leak.png";
    const script = document.createElement("script");
    script.textContent = "window.bad = 1";
    document.body.append(script);
    return {
      fetch: await fetch("https://example.org/leak").then(
        () => "fetched",
        () => "refused",
      ),
      image: await refused,
    };
  });
  expect(tried).toEqual({ fetch: "refused", image: "refused" });
  expect(await page.evaluate(() => (window as { bad?: number }).bad)).toBeUndefined();
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  expect(await page.context().cookies()).toEqual([]);
});

test("what is not one of the app's messages is dropped", async ({ page }) => {
  const { say, told, text } = await open(page, { text: "Kvar" });
  const before = (await told()).length;
  await say({ type: "text", text: "Annat", extra: true });
  await say({ type: "open", url: "https://example.org" });
  await say("{", true);
  await say({ ...START, text: "Annat", token: "hemligt" });
  await expect(text).toHaveText("Kvar");
  expect((await told()).length).toBe(before);
  // One that is: written in the field from elsewhere.
  await say({ type: "text", text: "**Nytt**" });
  await expect(text.locator("strong")).toHaveText("Nytt");
});

test("the look is the app's: dark, large text and nothing wider than the phone", async ({
  page,
}) => {
  const { say, last, text, told } = await open(page, {
    text: "## Rubrik\n\nEnsammalångtordsominteharnågotställeattbrytasmenändåmåstefåplats\n\n- Ett\n- Två",
    headings: true,
    look: { ...START.look, dark: true, bg: "#1b1721", fg: "#ece8f2", size: 45 },
  });
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(27, 23, 33)");
  await expect(text.locator("li").first()).toHaveCSS("font-size", "45px");
  await expect(text.getByRole("heading")).toHaveText("Rubrik");
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBeLessThanOrEqual(0);
  const high = (await last("height"))!.height;
  expect(high).toBeGreaterThan(300);
  await say({ type: "look", look: START.look });
  await expect.poll(async () => (await last("height"))!.height).toBeLessThan(high);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  // Longer than the field takes: refused, and said.
  await text.locator("p").first().tap();
  await page.evaluate(() => document.execCommand("insertText", false, "a".repeat(300)));
  await expect.poll(async () => (await told()).some((m) => m.type === "tooLong")).toBe(true);
});
