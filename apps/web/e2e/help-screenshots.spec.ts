// SPDX-License-Identifier: AGPL-3.0-only
// The pictures of the help pages (P3.14 part D), as declared in
// packages/help/src/screenshots.ts:
//   pnpm --filter @laganda/web help:screenshots
// against a fresh demo database (pnpm db:reset). A picture is written only
// when it is new or looks different from the one there; the dates are moved
// to a fixed week and not looked at. What was replaced, before and after, is
// in test-results/help-screenshots. Changes nothing but the personas' own
// language, which is put back.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { moveDates } from "@laganda/help/picture-dates";
import { MAX_PICTURE_BYTES, PICTURE_SCALE, pictureFile } from "@laganda/help/pictures";
import { forLocale, HELP_SCREENSHOTS, type HelpScreenshot } from "@laganda/help/screenshots";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";

import { loginAs, PERSONAS } from "./personas.ts";

/** With what a browser in that language shows in its own fields (this one speaks American). */
const LOCALES = [
  {
    locale: "sv",
    browser: "sv-SE",
    timezoneId: "Europe/Stockholm",
    fields: { date: "åååå-mm-dd", file: ["Välj fil", "Ingen fil har valts"] },
  },
  {
    locale: "en",
    browser: "en-GB",
    timezoneId: "Europe/Stockholm",
    fields: { date: "dd/mm/yyyy", file: ["Choose file", "No file chosen"] },
  },
  {
    locale: "nb",
    browser: "nb-NO",
    timezoneId: "Europe/Oslo",
    fields: { date: "dd.mm.åååå", file: ["Velg fil", "Ingen fil valgt"] },
  },
] as const;
type Language = (typeof LOCALES)[number];

const CHANGED = join(import.meta.dirname, "..", "test-results", "help-screenshots");
/** Around the part shown, in points. */
const MARGIN = 12;

/** What is not part of the product, or in the way of it. */
const STYLE = `
  nextjs-portal, nav[aria-label], [data-testid="dev-banner"] { visibility: hidden !important; }
  *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
  [data-help-mark] { outline: 3px solid #c2410c !important; outline-offset: 5px; border-radius: 6px; }
`;

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where an element is on the page, however far it is scrolled. */
const areaOf = (element: Locator): Promise<Area> =>
  element.evaluate((e) => {
    const { x, y, width, height } = e.getBoundingClientRect();
    return { x: x + scrollX, y: y + scrollY, width, height };
  });

async function ownLanguage(page: Page, locale: string): Promise<string> {
  await page.goto("/me/preferences");
  const choice = page.locator("select#locale");
  const before = await choice.inputValue();
  if (before !== locale) {
    await choice.selectOption(locale);
    await page.locator("form", { has: choice }).locator("button[type=submit]").click();
    await page.waitForURL(/saved/);
  }
  return before;
}

/** The browser's own fields as they look in the reader's language, and empty of dates. */
async function ownFields(page: Page, { fields }: Language): Promise<void> {
  await page.evaluate(({ date, file }) => {
    for (const input of document.querySelectorAll("input")) {
      if (input.type === "file") {
        const shown = document.createElement("div");
        const button = document.createElement("span");
        button.textContent = file[0];
        button.style.cssText = "border: 1px solid; border-radius: 4px; padding: 2px 8px";
        shown.append(button, ` ${file[1]}`);
        input.replaceWith(shown);
      } else if (["date", "time", "datetime-local"].includes(input.type)) {
        const { type } = input;
        input.type = "text";
        input.value = "";
        input.placeholder = type === "date" ? date : type === "time" ? "--:--" : `${date} --:--`;
      }
    }
  }, fields);
}

/** Moves the dates to the fixed week; returns where they are, to be ignored. */
async function fixDates(page: Page, locale: Language["locale"]): Promise<Area[]> {
  const texts = await page.evaluate(() => {
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    (globalThis as unknown as { helpTexts: Text[] }).helpTexts = nodes;
    return nodes.map((n) => n.data);
  });
  const now = new Date();
  const moved = texts.flatMap((text, i) => {
    const to = moveDates(text, locale, now);
    return to === text ? [] : [{ i, to }];
  });
  const areas = await page.evaluate((changes) => {
    const nodes = (globalThis as unknown as { helpTexts: Text[] }).helpTexts;
    return changes.map(({ i, to }) => {
      nodes[i]!.data = to;
      const range = document.createRange();
      range.selectNodeContents(nodes[i]!);
      const { x, y, width, height } = range.getBoundingClientRect();
      // Another date may be a little wider.
      return { x: x + scrollX - 4, y: y + scrollY - 4, width: width + 32, height: height + 8 };
    });
  }, moved);
  return areas;
}

/**
 * WebP, as good as fits in 60 KB, and whether it looks different from the
 * old one: the brightness of squares of 8 pixels, so that the smoothing of
 * letters does not count but a changed word does. In the browser, which can
 * both read and write WebP.
 */
async function encode(page: Page, png: Buffer, old: Buffer | null, ignored: Area[]) {
  const result = await page.evaluate(
    async ({ png, old, ignored, max }) => {
      const load = async (base64: string, type: string) =>
        createImageBitmap(
          new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type }),
        );
      const draw = (image: ImageBitmap) => {
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d", { willReadFrequently: true })!;
        context.drawImage(image, 0, 0);
        return { canvas, context };
      };
      const { canvas } = draw(await load(png, "image/png"));
      let webp = "";
      for (const quality of [0.85, 0.75, 0.65, 0.5]) {
        webp = canvas.toDataURL("image/webp", quality).split(",")[1]!;
        if ((webp.length * 3) / 4 <= max) break;
      }
      if (!old) return { webp, changed: "new" as const };
      const [a, b] = await Promise.all([load(webp, "image/webp"), load(old, "image/webp")]);
      if (a.width !== b.width || a.height !== b.height) return { webp, changed: "size" as const };
      const squares = (image: ImageBitmap) => {
        const { data } = draw(image).context.getImageData(0, 0, image.width, image.height);
        const columns = Math.ceil(image.width / 8);
        const sums = Array.from({ length: columns * Math.ceil(image.height / 8) }, () => [0, 0, 0]);
        for (let i = 0; i < data.length; i += 4) {
          const x = (i / 4) % image.width;
          const y = Math.floor(i / 4 / image.width);
          const sum = sums[Math.floor(y / 8) * columns + Math.floor(x / 8)]!;
          for (const c of [0, 1, 2]) sum[c]! += data[i + c]! / 64;
        }
        return { sums, columns };
      };
      const one = squares(a);
      const two = squares(b);
      const different = one.sums.filter((sum, i) => {
        const x = (i % one.columns) * 8;
        const y = Math.floor(i / one.columns) * 8;
        if (
          ignored.some((r) => x + 8 > r.x && x < r.x + r.width && y + 8 > r.y && y < r.y + r.height)
        )
          return false;
        return sum.some((value, c) => Math.abs(value - two.sums[i]![c]!) > 16);
      }).length;
      return { webp, changed: different >= 3 ? (`${different} squares` as const) : null };
    },
    {
      png: png.toString("base64"),
      old: old?.toString("base64") ?? null,
      ignored,
      max: MAX_PICTURE_BYTES,
    },
  );
  return { webp: Buffer.from(result.webp, "base64"), changed: result.changed };
}

async function take(page: Page, shot: HelpScreenshot, language: Language) {
  const { locale } = language;
  await page.goto(forLocale(shot.path, locale), { waitUntil: "networkidle" });
  await page.addStyleTag({ content: STYLE });
  for (const id of shot.open ?? []) await page.getByTestId(id).click();
  const parts = page.getByTestId(shot.show);
  const part = shot.withText
    ? parts.filter({ hasText: forLocale(shot.withText, locale) }).first()
    : parts.first();
  await expect(part).toBeVisible();
  // Decision 11: nobody with a protected identity on the page at all.
  await expect(page.getByTestId("protected-badge")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await ownFields(page, language);
  if (shot.mark) {
    const mark = part.getByTestId(shot.mark).first();
    await mark.evaluate((element) => {
      element.setAttribute("data-help-mark", "");
    });
  }
  const areas = await fixDates(page, locale);
  for (const id of shot.changing ?? []) {
    for (const element of await part.getByTestId(id).all()) areas.push(await areaOf(element));
  }
  const box = await areaOf(part);
  const clip = {
    x: Math.max(0, Math.floor(box.x - MARGIN)),
    y: Math.floor(box.y - MARGIN),
    width: Math.min(480, Math.ceil(box.width + 2 * MARGIN)),
    height: Math.min(shot.height ?? Infinity, Math.ceil(box.height + 2 * MARGIN)),
  };
  const png = await page.screenshot({ clip, fullPage: true });
  const ignored = areas.map((a) => ({
    x: (a.x - clip.x) * PICTURE_SCALE,
    y: (a.y - clip.y) * PICTURE_SCALE,
    width: a.width * PICTURE_SCALE,
    height: a.height * PICTURE_SCALE,
  }));
  return { png, ignored };
}

const open = (browser: Browser, language: Language) =>
  browser.newContext({
    baseURL: test.info().project.use.baseURL!,
    ignoreHTTPSErrors: true,
    locale: language.browser,
    timezoneId: language.timezoneId,
    viewport: { width: 480, height: 900 },
    deviceScaleFactor: PICTURE_SCALE,
    colorScheme: "light",
    reducedMotion: "reduce",
  });

for (const language of LOCALES) {
  const { locale } = language;
  test(`the pictures in ${locale}`, async ({ browser }) => {
    test.setTimeout(600_000);
    const wrong: string[] = [];
    const personas = new Set(Object.values(HELP_SCREENSHOTS).map((s) => forLocale(s.as, locale)));
    for (const name of personas) {
      const persona = Object.values(PERSONAS).find((p) => p.name === name);
      if (!persona) throw new Error(`no such persona: ${name}`);
      const context = await open(browser, language);
      const page = await context.newPage();
      await loginAs(page, persona, { returnTo: "/me/profile", mfa: true });
      const before = await ownLanguage(page, locale);
      try {
        for (const [id, shot] of Object.entries(HELP_SCREENSHOTS)) {
          if (forLocale(shot.as, locale) !== name) continue;
          const { png, ignored } = await take(page, shot, language);
          const file = pictureFile(locale, id);
          let old: Buffer | null = null;
          try {
            old = readFileSync(file);
          } catch {
            // The first one.
          }
          const { webp, changed } = await encode(page, png, old, ignored);
          if (webp.length > MAX_PICTURE_BYTES) wrong.push(`${id}: ${webp.length} bytes`);
          if (!changed) continue;
          console.log(`${locale}/${id}: ${changed}`);
          mkdirSync(new URL(".", file), { recursive: true });
          writeFileSync(file, webp);
          mkdirSync(CHANGED, { recursive: true });
          if (old) writeFileSync(join(CHANGED, `${locale}-${id}-before.webp`), old);
          writeFileSync(join(CHANGED, `${locale}-${id}-after.webp`), webp);
        }
      } finally {
        await ownLanguage(page, before);
        await context.close();
      }
    }
    expect(wrong).toEqual([]);
  });
}
