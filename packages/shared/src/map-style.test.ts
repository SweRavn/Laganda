// SPDX-License-Identifier: AGPL-3.0-only
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";

import { MAP_SOURCE, mapCovers, mapStyle } from "./map-style.ts";

const web = {
  source: {
    tiles: "laganda-map:///maps/files/map-20261227-0123456789ab.pmtiles/{z}/{x}/{y}",
    bounds: [4, 55, 31, 71] as [number, number, number, number],
    maxZoom: 15,
  },
  font: ["Figtree Latin", "Figtree Arial"],
};
const app = {
  source: { url: "pmtiles://https://api.example.test/maps/files/map.pmtiles" },
  font: ["Figtree"],
  glyphs: "https://api.example.test/api/v1/maps/glyphs/0123456789ab/{fontstack}/{range}.pbf",
};

describe("the map's style", () => {
  it.each([
    ["the web, light", { ...web, dark: false }],
    ["the web, dark", { ...web, dark: true }],
    ["the app, light", { ...app, dark: false }],
    ["the app, dark", { ...app, dark: true }],
  ])("is one that MapLibre accepts: %s", (_, options) => {
    expect(validateStyleMin(mapStyle({ ...options, language: "sv" }))).toEqual([]);
  });

  it("names no address but those it is given", () => {
    const text = JSON.stringify(mapStyle({ ...app, dark: false, language: "sv" }));
    expect(new Set(text.match(/\w+:\/\/[^/"]+/g))).toEqual(
      new Set(["pmtiles://https:", "https://api.example.test"]),
    );
    expect(JSON.stringify(mapStyle({ ...web, dark: false, language: "sv" }))).not.toContain("http");
  });

  it("shows names in the reader's language, Norwegian as OpenStreetMap writes it", () => {
    const names = (language: string) =>
      JSON.stringify(mapStyle({ ...app, dark: false, language }).layers);
    expect(names("sv")).toContain('"name:sv"');
    expect(names("nb")).toContain('"name:no"');
  });

  it("says who made the map's data", () => {
    expect(MAP_SOURCE.text).toContain("OpenStreetMap");
    expect(MAP_SOURCE.url).toMatch(/^https:\/\/www\.openstreetmap\.org\/copyright$/);
  });
});

describe("the map's area", () => {
  it("has a point inside it and none outside", () => {
    expect(mapCovers([4, 55, 31, 71], [63.18, 14.64])).toBe(true);
    expect(mapCovers([4, 55, 31, 71], [14.64, 63.18])).toBe(false);
  });
});
