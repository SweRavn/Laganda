// SPDX-License-Identifier: AGPL-3.0-only
// One word per thing (docs/word-list.md, P3.33): words that are not used in
// what people read. A chat is "chatt" / "chat", never "kanal" or "channel";
// a club is "förening" in Swedish, never "klubb" (Norwegian says "klubb").
// Part E of P3.33 added the rest.

import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { type Catalogue, catalogues } from "./index.ts";

/** Per language: the word that is not used, and the one that is. */
const NOT_USED = {
  sv: [
    [/kanal/i, "chatt"],
    [/klubb/i, "förening"],
    [/tvåfaktor|andra faktor|tvåstegsinlogg|\bMFA\b/i, "tvåstegsverifiering"],
    [/föreningsansvarig|föreningens ansvariga/i, "föreningsadministratör"],
    [/avisering/i, "notis"],
    [/väntelist/i, "kö"],
    [/attest/i, "godkänna"],
    [/skyddade personuppgifter/i, "skyddad identitet"],
    [/registeransvarig/i, "medlemsansvarig"],
    [/^verksamhet$/i, "verksamhetsprofil"],
    [/lägg till gäst\b/i, "gästspelare"],
  ],
  nb: [
    [/kanal/i, "chat"],
    [/\bforening/i, "klubb"],
    [
      /tofaktor|to faktorer|(andre|annen|ekstra) faktor|totrinnsinnlogg|\bMFA\b/i,
      "totrinnsbekreftelse",
    ],
    [/klubbansvarlig|klubbens ansvarlige/i, "klubbadministrator"],
    [/push-varsel/i, "pushvarsel"],
    [/\bkø(en|er|ene)?\b/i, "venteliste"],
    // "Attest" is a certificate (politiattest): only the verb is not used.
    [/\battester(e|t|te|er|es|ing|ingen)\b/i, "godkjenne"],
    [/\boppslag(?!stavle)/i, "kunngjøring"],
    [/(beskyttede|skjermede) personopplysninger/i, "beskyttet identitet"],
    [/registeransvarlig/i, "medlemsansvarlig"],
    // The fee of an event is an "avgift"; the club's own fees are not.
    [/^avgift(er|en|ene)?$|«avgift|\bavgifter og betalinger\b/i, "kontingent"],
    [/\bkost(en)?\b(?! og )|kostopplysning/i, "kosthold"],
    [/\bkall(e|er|es)? inn\b/i, "innkall"],
    [/legg til gjest\b/i, "gjestespiller"],
  ],
  en: [
    [/channel/i, "chat"],
    [/two-factor|second factor|two-step (login|sign)|\bMFA\b/i, "two-step verification"],
    [/club managers?\b|club['’]s managers?\b/i, "club administrator"],
    [/\bsign(s|ed|ing)? in\b|\bsign-in\b/i, "log in"],
    [/\bqueues?\b/i, "waiting list"],
    [/\battest/i, "approve"],
    [/\bpractices?\b/i, "training"],
    [/car-?pooling\b|\bcarpool/i, "car pool"],
    [/\bplug-?ins?\b/i, "add-on"],
    [/\blocations?\b/i, "place"],
    [/\badd a guest$/i, "guest player"],
  ],
} as const;
type Locale = keyof typeof NOT_USED;
const LOCALES = Object.keys(NOT_USED) as Locale[];

/** Messages that may have them, and why. */
const ALLOWED: readonly { keys: RegExp; why: string }[] = [
  {
    keys: /^functionSearch\.items\.[^.]+\.words$/,
    why: "words people search for: the old ones must still find the page",
  },
  {
    keys: /^consentTexts\.[^.]+\.v1$/,
    why: "what somebody agreed to is never edited (ADR 0041); a new version uses the word list",
  },
  {
    keys: /^(protection\.explain|helpTopics\.protection\.mine)$/,
    why: "explains protected identity with the authorities' own term, which people know it by",
  },
  {
    keys: /^cashDesks\.record\.payeeHelp$/,
    why: "any association one buys from, not a club here",
  },
];

const ROOT = new URL("../../../", import.meta.url);

/** `file or key: text` for each text with a word that is not used. */
function found(locale: Locale, texts: Iterable<readonly [string, string]>): string[] {
  return [...texts].flatMap(([where, text]) =>
    NOT_USED[locale]
      .filter(([word]) => word.test(text))
      .map(([, use]) => `${where} (use "${use}"): ${text.trim().slice(0, 100)}`),
  );
}

function* messages(catalogue: Catalogue, path = ""): Generator<[string, string]> {
  for (const [name, value] of Object.entries(catalogue)) {
    const key = path ? `${path}.${name}` : name;
    if (typeof value === "string") yield [key, value];
    else yield* messages(value, key);
  }
}

describe.each(LOCALES)("words in %s", (locale) => {
  it("messages", () => {
    const texts = [...messages(catalogues[locale])].filter(
      ([key]) => !ALLOWED.some(({ keys }) => keys.test(key)),
    );
    expect(texts.length).toBeGreaterThan(1000);
    expect(found(locale, texts)).toEqual([]);
  });

  it.each(["content", "solutions"])("help: %s (their search words may have them)", (kind) => {
    const folder = new URL(`packages/help/${kind}/${locale}/`, ROOT);
    const lines = readdirSync(folder).flatMap((file) =>
      readFileSync(new URL(file, folder), "utf8")
        .split("\n")
        .map((line, i) => [`${file}:${i + 1}`, line.replace(/\{#[^}]*\}/g, "")] as const)
        // Search words, and pages, screens and permissions by their names in the code.
        .filter(([, line]) => !/^(id|keywords|permissions|screens|topics|errors):/.test(line)),
    );
    expect(lines.length).toBeGreaterThan(100);
    expect(found(locale, lines)).toEqual([]);
  });

  it("the automations that come with the product", () => {
    const folder = new URL("applets/", ROOT);
    const texts: [string, string][] = [];
    const walk = (value: unknown, where: string) => {
      if (typeof value !== "object" || value === null) return;
      for (const [key, inner] of Object.entries(value)) {
        if (key === locale && typeof inner === "string") texts.push([where, inner]);
        else walk(inner, `${where}.${key}`);
      }
    };
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      walk(
        JSON.parse(readFileSync(new URL(`${entry.name}/applet.json`, folder), "utf8")),
        entry.name,
      );
    }
    expect(texts.length).toBeGreaterThan(5);
    expect(found(locale, texts)).toEqual([]);
  });
});

it("every exception is still needed", () => {
  const keys = LOCALES.flatMap((locale) =>
    found(locale, messages(catalogues[locale])).map((line) => line.split(" ")[0] ?? ""),
  );
  for (const { keys: allowed, why } of ALLOWED) {
    expect(
      keys.some((key) => allowed.test(key)),
      why,
    ).toBe(true);
  }
});
