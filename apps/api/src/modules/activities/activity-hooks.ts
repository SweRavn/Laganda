// SPDX-License-Identifier: AGPL-3.0-only
// What other modules do when activities and series change, in the same
// transaction. A module that has rows of its own on them registers a hook
// when it starts; the activities module knows none of them. For what can
// wait, use the outbox (`activity.changed`, `activity_series.changed`).
import type { SQL, Tx } from "@laganda/db";
import type { ActivityPlaceBooking, Permission, SeriesPlaceBooking } from "@laganda/shared";

import type { ActivityRow } from "./activities.repository.ts";

/** "This and following": the new series takes over from a day on. */
export interface SeriesSplit {
  fromSeriesId: string;
  toSeriesId: string;
  /** The new series' first day; the old one ends the day before. */
  onDate: string;
}

/** Whether the caller holds a permission in the club; without it: nobody's (a job). */
export type Holds = (permission: Permission) => boolean;

/** Activities that are new, or whose time, place or status changed. */
export interface ActivityChange {
  clubId: string;
  activities: readonly ActivityRow[];
  /** The group an activity is for; the first one of a joint activity. */
  groupOf: (activityId: string) => string;
  holds: Holds;
  /** The daily extension of a series: more of what it already has. */
  extension?: boolean;
}

/** What became of the activities' places, by activity (those at a place that is booked). */
export type PlaceBookings = ReadonlyMap<string, ActivityPlaceBooking>;

export interface ActivityHook {
  /** Before the transaction of a job, which no request has prepared. */
  beforeJob?(clubId: string): Promise<void>;
  createdInTx?(tx: Tx, change: ActivityChange): Promise<PlaceBookings>;
  changedInTx?(tx: Tx, change: ActivityChange): Promise<PlaceBookings>;
  /** Before they are deleted. */
  removedInTx?(tx: Tx, clubId: string, activityIds: readonly string[]): Promise<void>;
  seriesSplitInTx?(tx: Tx, split: SeriesSplit): Promise<void>;
  /** Refuses a space that is not at its place (`not_found`). */
  checkSpacesInTx?(
    tx: Tx,
    clubId: string,
    spaces: readonly { locationId: string; spaceId: string }[],
  ): Promise<void>;
  /** An activity's place, for its own page. */
  placeInTx?(tx: Tx, activity: ActivityRow): Promise<ActivityPlaceBooking | null>;
  /**
   * The coming activities' places, counted. `coming` selects them: id,
   * location_id, space_id, starts_at, ends_at.
   */
  placesInTx?(tx: Tx, clubId: string, coming: SQL): Promise<SeriesPlaceBooking | null>;
}

const NONE: PlaceBookings = new Map();

/** The registered hooks, one after the other: they share the transaction. */
export class ActivityHooks {
  private readonly registered: ActivityHook[] = [];

  register(hook: ActivityHook): void {
    this.registered.push(hook);
  }

  async beforeJob(clubId: string): Promise<void> {
    for (const hook of this.registered) await hook.beforeJob?.(clubId);
  }

  async createdInTx(tx: Tx, change: ActivityChange): Promise<PlaceBookings> {
    return this.places(change, (hook) => hook.createdInTx?.(tx, change));
  }

  async changedInTx(tx: Tx, change: ActivityChange): Promise<PlaceBookings> {
    return this.places(change, (hook) => hook.changedInTx?.(tx, change));
  }

  private async places(
    change: ActivityChange,
    call: (hook: ActivityHook) => Promise<PlaceBookings> | undefined,
  ): Promise<PlaceBookings> {
    let places = NONE;
    if (change.activities.length === 0) return places;
    for (const hook of this.registered) places = (await call(hook)) ?? places;
    return places;
  }

  async removedInTx(tx: Tx, clubId: string, activityIds: readonly string[]): Promise<void> {
    if (activityIds.length === 0) return;
    for (const hook of this.registered) await hook.removedInTx?.(tx, clubId, activityIds);
  }

  async seriesSplitInTx(tx: Tx, split: SeriesSplit): Promise<void> {
    for (const hook of this.registered) await hook.seriesSplitInTx?.(tx, split);
  }

  async checkSpacesInTx(
    tx: Tx,
    clubId: string,
    places: readonly {
      locationId?: string | null | undefined;
      spaceId?: string | null | undefined;
    }[],
  ): Promise<void> {
    const spaces = places.flatMap(({ locationId, spaceId }) =>
      locationId && spaceId ? [{ locationId, spaceId }] : [],
    );
    if (spaces.length === 0) return;
    for (const hook of this.registered) await hook.checkSpacesInTx?.(tx, clubId, spaces);
  }

  async placeInTx(tx: Tx, activity: ActivityRow): Promise<ActivityPlaceBooking | null> {
    if (activity.locationId === null || activity.status !== "scheduled") return null;
    let place: ActivityPlaceBooking | null = null;
    for (const hook of this.registered) place = (await hook.placeInTx?.(tx, activity)) ?? place;
    return place;
  }

  async placesInTx(tx: Tx, clubId: string, coming: SQL): Promise<SeriesPlaceBooking | null> {
    let places: SeriesPlaceBooking | null = null;
    for (const hook of this.registered) {
      places = (await hook.placesInTx?.(tx, clubId, coming)) ?? places;
    }
    return places;
  }
}
