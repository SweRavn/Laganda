// SPDX-License-Identifier: AGPL-3.0-only

/** The map's own words (server/map-texts.ts), fetched with the map. */
export interface MapTexts {
  /** "Karta över {name}" */
  label: string;
  /** Instead of `label` where there is no name yet. */
  labelNew: string;
  /** "{name} är markerad: {position}" */
  marked: string;
  notMarked: string;
  /** How it is moved without a pointer. */
  keys: string;
  hide: string;
  zoomIn: string;
  zoomOut: string;
  /** Back to the place. */
  back: string;
  twoFingers: string;
  ctrlScroll: string;
  cmdScroll: string;
  /** "latitud {latitude}, longitud {longitude}" */
  position: string;
  pick: string;
  pickHere: string;
  pickClear: string;
}

/** Latitude and longitude, as the page and the form have them. */
export type Point = readonly [number, number];

/** What a page says about a map (place-map.tsx), read by open-map.ts. */
export interface MapRequest {
  /** The file's path on this host. */
  path: string;
  /** The place's name; empty: it has none yet. */
  name: string;
  /** The place, or where to begin when it has no position; null: all of the map. */
  start: Point | null;
  /**
   * The form around the button, whose `latitude` and `longitude` a tap on the
   * map fills in; null: the map only shows the place.
   */
  form: HTMLFormElement | null;
}

/** What the web app says when a map is opened (app/map-texts/[locale]). */
export interface MapAnswer {
  /** The file that is served now, on this host. */
  path: string;
  words: MapTexts;
}
