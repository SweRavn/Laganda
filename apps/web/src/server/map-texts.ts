// SPDX-License-Identifier: AGPL-3.0-only
// The map's words (P3.30, ADR 0089), fetched with the map
// (app/map-texts/[locale]) and not sent with every page that has a place.
import { getTranslations } from "next-intl/server";

import type { MapTexts } from "../components/map/types.ts";

export async function mapTexts(locale: "sv" | "en" | "nb"): Promise<MapTexts> {
  const t = await getTranslations({ locale, namespace: "map" });
  return {
    label: t("label", { name: "{name}" }),
    labelNew: t("labelNew"),
    marked: t("marked", { name: "{name}", position: "{position}" }),
    notMarked: t("notMarked"),
    keys: t("keys"),
    hide: t("hide"),
    zoomIn: t("zoomIn"),
    zoomOut: t("zoomOut"),
    back: t("back"),
    twoFingers: t("twoFingers"),
    ctrlScroll: t("ctrlScroll"),
    cmdScroll: t("cmdScroll"),
    position: t("position", { latitude: "{latitude}", longitude: "{longitude}" }),
    pick: t("pick"),
    pickHere: t("pickHere"),
    pickClear: t("pickClear"),
  };
}
