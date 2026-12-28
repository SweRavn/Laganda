// SPDX-License-Identifier: AGPL-3.0-only
// "Visa karta" at a place (P3.30, ADR 0089): the map opens below the button,
// from a file of our own. No client component: what the page sends is the
// button, and page-listeners.tsx fetches the map when it is pressed
// (map/open-map.ts). The address, the directions and the link to
// OpenStreetMap are the page's own and stay beside it. No map file, a place
// outside what it covers, or no JavaScript: no button.
import type { CurrentMap } from "@laganda/shared";
import { secondaryButtonClass } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { getCurrentMap } from "../server/installation.ts";
import type { Point } from "./map/types.ts";

export interface Position {
  latitude: number | null;
  longitude: number | null;
}

/** Five decimals: a metre. */
const point = (p: Position | undefined): Point | undefined =>
  p && p.latitude !== null && p.longitude !== null
    ? [Number(p.latitude.toFixed(5)), Number(p.longitude.toFixed(5))]
    : undefined;

const covers = (
  [west, south, east, north]: NonNullable<CurrentMap["map"]>["bounds"],
  [lat, lng]: Point,
) => lng >= west && lng <= east && lat >= south && lat <= north;

export async function PlaceMap({
  name,
  place,
  pick = false,
  near,
}: {
  /** The place's name; left out for one that is being added. */
  name?: string;
  place?: Position;
  /** In a form with `latitude` and `longitude`: sets them. */
  pick?: boolean;
  near?: Position | undefined;
}) {
  const [t, current] = await Promise.all([getTranslations("map"), getCurrentMap()]);
  const map = current?.map;
  if (!map) return null;
  const here = [point(place), pick ? point(near) : undefined].find(
    (p) => p && covers(map.bounds, p),
  );
  if (!pick && !here) return null;
  return (
    <div className="needs-script mt-1">
      <button
        type="button"
        className={`${secondaryButtonClass} aria-busy:opacity-60`}
        aria-expanded="false"
        data-map={here?.join() ?? ""}
        data-name={pick ? undefined : name}
        data-failed={t("failed")}
      >
        {pick ? t("set") : t("show")}
      </button>
    </div>
  );
}
