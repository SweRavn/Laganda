// SPDX-License-Identifier: AGPL-3.0-only
// The countries of the hosted service's map file (P3.30, ADR 0089). An entry
// of its own: only the operator's tool needs it, never a page or the API.
import type { MapArea } from "./map-area-types.ts";
import { NO_MAP_AREA } from "./no/map-area.ts";
import { SE_MAP_AREA } from "./se/map-area.ts";

export type { LngLat, MapArea } from "./map-area-types.ts";

export const MAP_AREAS: Readonly<Record<string, MapArea>> = { SE: SE_MAP_AREA, NO: NO_MAP_AREA };
