// SPDX-License-Identifier: AGPL-3.0-only
// Plugins in the web app (P2.7 part C): their texts, and what is said
// instead of a text that a plugin does not have. A key is never shown.

import type { getTranslations } from "next-intl/server";

type T = Awaited<ReturnType<typeof getTranslations<never>>>;
type Texts = Record<string, string>;

/** A plugin's name: its own, else its first scheme's, else who made it. */
export function pluginName(plugin: { publisher: string; texts?: Texts }, t: T): string {
  const texts = plugin.texts ?? {};
  const scheme = Object.entries(texts).find(([key]) => key.endsWith(".scheme"));
  return (
    texts["plugin.name"] ?? scheme?.[1] ?? t("plugins.unnamed", { publisher: plugin.publisher })
  );
}

/** A setting's or a secret's name. */
export const settingName = (texts: Texts, key: string, t: T): string =>
  texts[key] ?? t("plugins.unnamedSetting");

/** One of a choice's options; its text's key is the setting's key and the option's. */
export const optionName = (texts: Texts, label: string, option: string, index: number, t: T) =>
  texts[`${label}.${option}`] ?? t("plugins.unnamedOption", { number: index + 1 });

/** What a total is divided by (age, sex, sport), in words; an unknown kind is left out. */
export function dimensionTexts(dimensions: Readonly<Record<string, string>>, t: T): string[] {
  return Object.entries(dimensions).flatMap(([kind, value]) => {
    switch (kind) {
      case "age":
      case "group":
        return value.endsWith("+")
          ? [t("grants.dimensions.ageFrom", { from: value.slice(0, -1) })]
          : [t("grants.dimensions.age", { range: value.replace("-", "–") })];
      case "sex":
        return value === "female" || value === "male" || value === "unspecified"
          ? [t(`grants.dimensions.sexes.${value}`)]
          : [];
      case "sport":
        return [
          value === "unspecified"
            ? t("grants.dimensions.noSport")
            : t("grants.dimensions.sport", { sport: value }),
        ];
      default:
        return [];
    }
  });
}
