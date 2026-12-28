// SPDX-License-Identifier: AGPL-3.0-only
// What a plugin's page says never holds a raw key or ID.

import { catalogues } from "@laganda/i18n";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import { dimensionTexts, optionName, pluginName, settingName } from "./plugins.ts";

const t = createTranslator({ locale: "sv", messages: catalogues.sv }) as unknown as Parameters<
  typeof pluginName
>[1];

describe("the texts of plugins", () => {
  it("name the plugin, its settings and their choices", () => {
    const texts = {
      "x.scheme": "Stöd",
      "config.environment": "Miljö",
      "config.environment.test": "Testmiljö",
    };
    expect(pluginName({ publisher: "Klubben", texts }, t)).toBe("Stöd");
    expect(
      pluginName({ publisher: "Klubben", texts: { ...texts, "plugin.name": "Namn" } }, t),
    ).toBe("Namn");
    expect(settingName(texts, "config.environment", t)).toBe("Miljö");
    expect(optionName(texts, "config.environment", "test", 1, t)).toBe("Testmiljö");
  });

  it("fall back to words, never to the key", () => {
    expect(pluginName({ publisher: "Klubben" }, t)).toBe("Tillägg från Klubben");
    expect(settingName({}, "config.environment", t)).toBe("Inställning utan namn");
    expect(optionName({}, "config.environment", "test", 1, t)).toBe("Alternativ 2");
  });

  it("say what a total is about", () => {
    expect(dimensionTexts({ age: "6-9" }, t)).toEqual(["6–9 år"]);
    expect(dimensionTexts({ age: "26+", sex: "female", sport: "Judo" }, t)).toEqual([
      "26 år och äldre",
      "kvinnor",
      "gren: Judo",
    ]);
    expect(dimensionTexts({ sport: "unspecified", new_kind: "x" }, t)).toEqual([
      "ingen idrott angiven",
    ]);
  });
});
