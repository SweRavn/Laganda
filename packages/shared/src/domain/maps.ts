// SPDX-License-Identifier: AGPL-3.0-only
// The installation's own map (P3.30, ADR 0089): one PMTiles file in object
// storage, which browsers read piece by piece through the reverse proxy.
import { z } from "../zod.ts";

/** Where the reverse proxy serves the files, on the web app's and the API's hosts. */
export const MAP_FILES_PATH = "/maps/files/";
/** Which file is served now: beside the files in storage, never reached from outside. */
export const MAP_DOCUMENT_KEY = "current.json";
/** Every renewal has a name of its own, so a file never changes and can be kept for long. */
export const MAP_FILE_NAME = /^map-\d{8}-[0-9a-f]{12}\.pmtiles$/;

const MapInfoSchema = z.object({
  /** The day the map's data is from. */
  date: z.iso.date(),
  /** The countries it covers (ISO 3166-1); empty for another area. */
  countries: z.array(z.string().regex(/^[A-Z]{2}$/)),
  /** West, south, east, north. */
  bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  maxZoom: z.number().int().min(0).max(24),
});

/** The document in storage. */
export const MapDocumentSchema = MapInfoSchema.extend({
  file: z.string().regex(MAP_FILE_NAME),
  bytes: z.number().int().positive(),
  /** Still there for those who already look at it; deleted at the next renewal. */
  previous: z.string().regex(MAP_FILE_NAME).nullable(),
  /** Streets that do not exist, for development and tests. */
  invented: z.boolean().optional(),
});
export type MapDocument = z.infer<typeof MapDocumentSchema>;

export const CurrentMapSchema = z
  .object({
    /** Null: the installation has no map; places are shown with their address and links. */
    map: MapInfoSchema.extend({
      /** The file's path on this host, read with range requests and without cookies. */
      path: z.string(),
      /**
       * Where the letters of the map are, with {fontstack} and {range}, for a
       * client that cannot draw them in a typeface of its own (the app).
       */
      glyphs: z.string().optional(),
    }).nullable(),
  })
  .openapi("CurrentMap");
export type CurrentMap = z.infer<typeof CurrentMapSchema>;

/** One glyph file: 256 characters, from a multiple of 256. */
export const MapGlyphsParamsSchema = z.object({
  version: z.string().regex(/^[0-9a-f]{12}$/),
  font: z.string().max(40),
  file: z.string().regex(/^\d{1,5}-\d{1,5}\.pbf$/),
});
export type MapGlyphsParams = z.infer<typeof MapGlyphsParamsSchema>;
