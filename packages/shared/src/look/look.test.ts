// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { SHIPPED_PROFILES } from "../index.ts";
import { contrast } from "../public-pages/colours.ts";
import {
  drawingOf,
  HEADER_BACKDROPS,
  HEADER_BASES,
  HEADER_PATTERNS,
  HEADER_STYLES,
  headerColours,
  headerOf,
  isProductLook,
  LOOK_BACKGROUNDS,
  LOOK_TEXT,
  LOOK_VARIANTS,
  type LookColours,
  lookTheme,
  type LookVariant,
  markColours,
  mixColours,
  patternDrawing,
  patternSvg,
  PRODUCT_LOOK,
} from "./index.ts";
import { variantOfFamily } from "./variants.ts";

/** The same 200 pairs every time (mulberry32), and the ends of the scale. */
function pairs(): [string, string | null][] {
  let state = 20_261_226;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const colour = () =>
    `#${Math.floor(random() * 0x1000000)
      .toString(16)
      .padStart(6, "0")}`;
  return [
    ...Array.from({ length: 200 }, (): [string, string | null] => [colour(), colour()]),
    ["#000000", "#ffffff"],
    ["#ffffff", "#000000"],
    ["#ffff00", null],
    ["#ff0000", null],
    ["#808080", "#808080"],
    ...LOOK_VARIANTS.map((v): [string, null] => [drawingOf(v).tile, null]),
  ];
}

function readable(theme: "light" | "dark", c: Omit<LookColours, "line">): string[] {
  const problems: string[] = [];
  const need = (a: string, b: string, ratio: number, what: string) => {
    if (contrast(a, b) < ratio) problems.push(`${theme} ${what}: ${a} on ${b}`);
  };
  need(c.accentFg, c.accent, 4.5, "text on a button");
  for (const background of [...LOOK_BACKGROUNDS[theme], c.accentSoft])
    need(c.accent, background, 4.5, "link or focus ring");
  for (const text of LOOK_TEXT[theme]) need(text, c.accentSoft, 4.5, "text on what is chosen");
  return problems;
}

describe("a club's colours", () => {
  it("can be read in both themes, whatever the club chose", () => {
    const problems = pairs().flatMap(([primary, accent]) => {
      const { light, dark } = lookTheme(primary, accent);
      const lines = (["light", "dark"] as const).flatMap((theme) =>
        LOOK_BACKGROUNDS[theme]
          .filter((b) => contrast({ light, dark }[theme].line, b) < 3)
          .map((b) => `${theme} line on ${b}`),
      );
      return [...readable("light", light), ...readable("dark", dark), ...lines].map(
        (p) => `${primary} ${accent}: ${p}`,
      );
    });
    expect(problems).toEqual([]);
  });

  it("are the club's own where they can be, and the changes are told", () => {
    const theme = lookTheme("#0b4f9c", "#ffd200");
    expect(theme.light.accent).toBe("#0b4f9c");
    expect(theme.dark.line).toBe("#ffd200");
    expect(theme.adjusted).toEqual(["primary_dark", "accent_light"]);
  });

  it("the product's own can be read as well", () => {
    expect([
      ...readable("light", PRODUCT_LOOK.light),
      ...readable("dark", PRODUCT_LOOK.dark),
    ]).toEqual([]);
  });
});

describe("the club's header", () => {
  it("can be read in every style, on every pattern and on any picture", () => {
    const problems: string[] = [];
    let unseen = 0;
    for (const [primary, accent] of pairs()) {
      for (const style of HEADER_STYLES) {
        for (const backdrop of [null, ...HEADER_BACKDROPS]) {
          for (const [name, base] of Object.entries(HEADER_BASES)) {
            const c = headerColours({ primary, accent }, style, backdrop, base);
            const where = `${primary} ${accent} ${style} ${backdrop} ${name}`;
            const behind = [
              c.bg,
              c.chosen,
              ...(backdrop === "picture"
                ? ["#000000", "#ffffff", "#808080", "#ff0000", "#00ff00", "#0000ff"].map((spot) =>
                    mixColours(spot, c.bg, c.picture),
                  )
                : backdrop
                  ? [c.pattern]
                  : []),
            ];
            for (const text of [c.fg, c.muted])
              for (const b of behind)
                if (contrast(text, b) < 4.5) problems.push(`${where}: ${text} on ${b}`);
            if (backdrop === "picture" && c.picture < 0.35) problems.push(`${where}: no picture`);
            if (contrast(c.chosen, c.bg) < 1.1) unseen++;
            if (backdrop && backdrop !== "picture" && contrast(c.pattern, c.bg) < 1.1) unseen++;
          }
        }
      }
    }
    expect(problems.slice(0, 10)).toEqual([]);
    expect(unseen).toBe(0);
  }, 60_000);

  it("is the plain one until the club chooses, also from an older server", () => {
    expect(headerOf({})).toBeNull();
    expect(headerOf({ headerStyle: "clear", headerPattern: null, headerPicture: null })).toBeNull();
    expect(headerOf({ headerPattern: "waves" })).toEqual({ style: "clear", backdrop: "waves" });
    expect(headerOf({ headerStyle: "bold", headerPicture: {} })).toEqual({
      style: "bold",
      backdrop: "picture",
    });
  });

  it("has patterns that are drawn, and nothing for one that this version does not know", () => {
    for (const pattern of HEADER_PATTERNS)
      expect(patternSvg(pattern)).toMatch(/^<svg [^>]+><path d="M[^"<]+" [^<]*\/><\/svg>$/);
    expect(patternDrawing("constellations")).toBeNull();
    expect(patternDrawing(null)).toBeNull();
  });
});

describe("the ready-made variants", () => {
  it("follow from the activity of every profile that is shipped", () => {
    const of = Object.fromEntries(
      SHIPPED_PROFILES.map((p) => [p.key, variantOfFamily(p.content.family)]),
    );
    expect(of).toMatchObject({ choir: "music", football: "sport", scout_troop: "scouting" });
    expect(variantOfFamily(null)).toBe("general");
    expect(variantOfFamily("chess")).toBe("general");
  });

  it("each has a picture, and white is told from its tile", () => {
    for (const variant of LOOK_VARIANTS) {
      const { motif } = drawingOf(variant);
      expect(motif.length > 0).toBe(variant !== "general");
      const { tile } = markColours({ variant, primaryColour: null, accentColour: null });
      expect(contrast("#ffffff", tile)).toBeGreaterThanOrEqual(3);
    }
  });

  it("one that this version does not know is the product's mark", () => {
    const later = "chess" as LookVariant;
    expect(drawingOf(later)).toBe(drawingOf("general"));
    expect(isProductLook({ variant: "general", primaryColour: null, accentColour: null })).toBe(
      true,
    );
  });

  it("in a pale colour of the club the mark is still seen", () => {
    const { tile } = markColours({
      variant: "sport",
      primaryColour: "#ffffcc",
      accentColour: null,
    });
    expect(contrast("#ffffff", tile)).toBeGreaterThanOrEqual(3);
  });
});
