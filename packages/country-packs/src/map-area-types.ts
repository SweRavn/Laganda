// SPDX-License-Identifier: AGPL-3.0-only

/** Longitude, latitude. */
export type LngLat = readonly [number, number];

export interface MapArea {
  /** A place in a town, where the map must have something. */
  probe: LngLat;
  /** Closed rings, without holes. */
  polygons: readonly (readonly LngLat[])[];
}
