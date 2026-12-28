// SPDX-License-Identifier: AGPL-3.0-only
// How our map looks (P3.30, ADR 0089): a small style of our own over the
// layers of the Protomaps basemap file (its "version 4"), in the product's
// colours, light and dark. The web and the app draw the same map from it; on
// the web in the page's own typeface, in the app from glyph files of our own.
// No symbols to fetch.
import type {
  ExpressionSpecification,
  LayerSpecification,
  StyleSpecification,
} from "@maplibre/maplibre-gl-style-spec";

/** On every map, always visible, as a link: the data's licence asks for it. */
export const MAP_SOURCE = {
  text: "© OpenStreetMap contributors",
  url: "https://www.openstreetmap.org/copyright",
} as const;
/** A few blocks around the place. */
export const PLACE_ZOOM = 15;
/** Never closer: the file ends at 15, and what is in it can be enlarged so far. */
export const MAX_ZOOM = 19;
/** Whether the map's area (west, south, east, north) has the point (latitude, longitude). */
export const mapCovers = (
  [west, south, east, north]: readonly [number, number, number, number],
  [latitude, longitude]: readonly [number, number],
): boolean => longitude >= west && longitude <= east && latitude >= south && latitude <= north;

const LIGHT = {
  ground: "#f3f0f7",
  land: "#f6f4f9",
  built: "#eeeaf3",
  green: "#d9ead3",
  pitch: "#bfdcb6",
  water: "#b9d7ea",
  building: "#d8d0e2",
  road: "#ffffff",
  roadEdge: "#cbc2d6",
  main: "#fbe3b0",
  mainEdge: "#d9b767",
  path: "#a597b6",
  rail: "#a9a1b3",
  text: "#1d1626",
  soft: "#4f475b",
  waterText: "#2b5878",
  halo: "#ffffff",
};
type Colours = typeof LIGHT;
const DARK: Colours = {
  ground: "#17131c",
  land: "#1b1721",
  built: "#211c28",
  green: "#1f2f24",
  pitch: "#2b4531",
  water: "#1b3547",
  building: "#372f42",
  road: "#4a4157",
  roadEdge: "#131017",
  main: "#6e5a30",
  mainEdge: "#131017",
  path: "#736783",
  rail: "#5c5468",
  text: "#ece8f2",
  soft: "#c3bccd",
  waterText: "#a7cfe8",
  halo: "#131017",
};

const kind = (...kinds: string[]): ExpressionSpecification => [
  "in",
  ["get", "kind"],
  ["literal", kinds],
];
/** A width that grows with the zoom. */
const width = (...stops: number[]): ExpressionSpecification =>
  ["interpolate", ["exponential", 1.6], ["zoom"], ...stops] as unknown as ExpressionSpecification;
const AREA: ExpressionSpecification = ["==", ["geometry-type"], "Polygon"];
const LINE: ExpressionSpecification = ["==", ["geometry-type"], "LineString"];

function layers(c: Colours, language: string, font: string[]): LayerSpecification[] {
  // Norwegian is written "no" in OpenStreetMap; a place without a name in the
  // reader's language has the one that is used there.
  const name: ExpressionSpecification = [
    "coalesce",
    ["get", `name:${language === "nb" ? "no" : language}`],
    ["get", "name"],
  ];
  const from = { source: "map" } as const;
  const label = (size: number, extra: object = {}) => ({
    "text-field": name,
    "text-font": font,
    "text-size": size,
    ...extra,
  });
  const ink = (color: string) => ({
    "text-color": color,
    "text-halo-color": c.halo,
    "text-halo-width": 1.5,
  });
  const fill = (id: string, layer: string, color: string, filter: ExpressionSpecification) =>
    ({
      ...from,
      id,
      type: "fill",
      "source-layer": layer,
      filter: ["all", AREA, filter],
      paint: { "fill-color": color },
    }) satisfies LayerSpecification;
  const road = (
    id: string,
    kinds: string[],
    color: string,
    widths: number[],
    extra: { dash?: number[]; minzoom?: number } = {},
  ) =>
    ({
      ...from,
      id,
      type: "line",
      "source-layer": "roads",
      minzoom: extra.minzoom ?? 0,
      filter: ["all", LINE, kind(...kinds)],
      layout: extra.dash ? {} : { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": color,
        "line-width": width(...widths),
        ...(extra.dash ? { "line-dasharray": extra.dash } : {}),
      },
    }) satisfies LayerSpecification;
  return [
    { id: "ground", type: "background", paint: { "background-color": c.ground } },
    fill("land", "earth", c.land, ["has", "kind"]),
    fill(
      "built",
      "landuse",
      c.built,
      kind("residential", "commercial", "industrial", "school", "university", "hospital"),
    ),
    fill(
      "green",
      "landuse",
      c.green,
      kind(
        "park",
        "forest",
        "wood",
        "grass",
        "grassland",
        "meadow",
        "scrub",
        "garden",
        "village_green",
        "nature_reserve",
        "national_park",
        "cemetery",
        "allotments",
        "golf_course",
      ),
    ),
    fill("pitch", "landuse", c.pitch, kind("pitch", "playground", "stadium")),
    fill("water", "water", c.water, ["has", "kind"]),
    {
      ...from,
      id: "rivers",
      type: "line",
      "source-layer": "water",
      minzoom: 9,
      filter: ["all", LINE, kind("river", "stream", "canal")],
      paint: { "line-color": c.water, "line-width": width(9, 0.5, 18, 8) },
    },
    {
      ...from,
      id: "buildings",
      type: "fill",
      "source-layer": "buildings",
      minzoom: 13,
      filter: ["all", AREA, kind("building", "building_part")],
      paint: { "fill-color": c.building },
    },
    road("rail", ["rail"], c.rail, [8, 0.5, 18, 3], { dash: [4, 2], minzoom: 8 }),
    road("path", ["path"], c.path, [13, 0.5, 18, 2.5], { dash: [2, 1.5], minzoom: 13 }),
    road("minor-edge", ["minor_road", "other"], c.roadEdge, [12, 0.8, 18, 18], { minzoom: 12 }),
    road("major-edge", ["major_road"], c.roadEdge, [6, 0.6, 18, 26]),
    road("highway-edge", ["highway"], c.mainEdge, [5, 1.2, 18, 32]),
    road("minor", ["minor_road", "other"], c.road, [12, 0.4, 18, 15], { minzoom: 13 }),
    road("major", ["major_road"], c.road, [8, 0.4, 18, 22], { minzoom: 9 }),
    road("highway", ["highway"], c.main, [5, 0.6, 18, 28]),
    {
      ...from,
      id: "road-names",
      type: "symbol",
      "source-layer": "roads",
      minzoom: 13,
      filter: ["all", LINE, kind("highway", "major_road", "minor_road", "path")],
      layout: label(12, { "symbol-placement": "line", "symbol-spacing": 300 }),
      paint: ink(c.soft),
    },
    {
      ...from,
      id: "water-names",
      type: "symbol",
      "source-layer": "water",
      minzoom: 11,
      filter: ["==", ["geometry-type"], "Point"],
      layout: label(12, { "text-max-width": 8 }),
      paint: ink(c.waterText),
    },
    {
      ...from,
      id: "house-numbers",
      type: "symbol",
      "source-layer": "buildings",
      minzoom: 17,
      filter: kind("address"),
      layout: label(11, { "text-field": ["get", "addr_housenumber"] }),
      paint: ink(c.soft),
    },
    {
      ...from,
      id: "landmarks",
      type: "symbol",
      "source-layer": "pois",
      minzoom: 15,
      filter: kind(
        "stadium",
        "sports_centre",
        "school",
        "station",
        "bus_station",
        "hospital",
        "place_of_worship",
        "park",
        "townhall",
        "library",
        "supermarket",
      ),
      layout: label(12, { "text-max-width": 8 }),
      paint: ink(c.soft),
    },
    {
      ...from,
      id: "parking",
      type: "symbol",
      "source-layer": "pois",
      minzoom: 15,
      filter: kind("parking"),
      layout: label(14, { "text-field": "P" }),
      paint: ink(c.waterText),
    },
    {
      ...from,
      id: "places",
      type: "symbol",
      "source-layer": "places",
      filter: kind("locality", "neighbourhood", "macrohood"),
      layout: label(14, {
        // A square or a farm is a "locality" too.
        "text-size": [
          "match",
          ["get", "kind_detail"],
          ["city", "town", "village", "hamlet"],
          16,
          13,
        ],
        "text-max-width": 8,
        "symbol-sort-key": ["-", 0, ["coalesce", ["get", "population_rank"], 0]],
      }),
      paint: ink(c.text),
    },
  ];
}

export function mapStyle(options: {
  /**
   * The file: a template that the page's own protocol answers (the web), or
   * the file itself, which the app's library reads.
   */
  source:
    { tiles: string; bounds: [number, number, number, number]; maxZoom: number } | { url: string };
  /** The typeface's names: the page's own, or the glyph files'. */
  font: string[];
  /** Where the glyph files are, with {fontstack} and {range}; the web needs none. */
  glyphs?: string;
  dark: boolean;
  language: string;
}): StyleSpecification {
  const { source, font, glyphs, dark, language } = options;
  return {
    version: 8,
    ...(glyphs ? { glyphs } : {}),
    sources: {
      map:
        "url" in source
          ? { type: "vector", url: source.url }
          : {
              type: "vector",
              tiles: [source.tiles],
              bounds: source.bounds,
              maxzoom: source.maxZoom,
            },
    },
    layers: layers(dark ? DARK : LIGHT, language, font),
  };
}
