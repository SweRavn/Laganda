// SPDX-License-Identifier: AGPL-3.0-only
// Activities (P1.4, ADR 0034): the club's locations, single activities,
// weekly series materialised as sessions, the group and club calendars and
// "My schedule". Every change rewrites the read model (schedule_entries) of
// the activities it touched in the same transaction, so calendars and
// schedules never lag; joining or leaving a group takes effect at once
// because schedules read the open group memberships.

import { getCountryPack } from "@laganda/country-packs";
import {
  type ActorContext,
  audit,
  type Database,
  isForeignKeyViolation,
  isUniqueViolation,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import {
  type ActivityDefaults,
  type ActivityKind,
  type ActivityMove,
  type ActivityPlaceBooking,
  CALENDAR_MAX_DAYS,
  type CancelActivityInput,
  CancelActivitySchema,
  type CreateActivityInput,
  CreateActivitySchema,
  type CreateSeriesInput,
  CreateSeriesSchema,
  defaultResponseMode,
  GROUP_KINDS_WITH_REACH,
  type GroupKind,
  type HomeAway,
  type LocationInput,
  LocationInputSchema,
  type ProfileField,
  proposedKind,
  repeatsLast,
  requestAt,
  type ResponseMode,
  type SectionReach,
  SERIES_HORIZON_DAYS,
  type SeriesPlaceBooking,
  type SeriesPreviewInput,
  SeriesPreviewSchema,
  type SeriesRule,
  type SeriesSlot,
  type SkipDatesInput,
  SkipDatesSchema,
  type SplitSeriesInput,
  SplitSeriesSchema,
  type TransportMode,
  type UpdateActivityInput,
  UpdateActivitySchema,
  type UpdateLocationInput,
  UpdateLocationSchema,
  type UpdateSeriesInput,
  UpdateSeriesSchema,
  uuidv7,
  WEEKLY_RULE,
} from "@laganda/shared";

import { defaultToday } from "../../platform/domain/default-day.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, definedOnly, parseInput } from "../../platform/domain/run.ts";
import type { ActivityProfilesService } from "../activity-profiles/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { MembershipsService } from "../memberships/index.ts";
import * as repo from "./activities.repository.ts";
import {
  ActivityHooks,
  type Holds,
  type MatchCalendarLink,
  type PlaceBookings,
} from "./activity-hooks.ts";
import * as records from "./attendance.repository.ts";
import {
  applyCallUpInTx,
  type ChosenCallUp,
  chosenPeople,
  exceptionsOf,
  type GroupPeople,
  keptMode,
  modeOf,
  standingOf,
} from "./call-ups.ts";
import {
  endsAfter,
  expandSeries,
  type Expansion,
  localDate,
  RecurrenceError,
} from "./recurrence.ts";

export type Location = repo.LocationRow;
export type ScheduleRow = repo.ScheduleRow;

export interface ActivityView {
  activity: repo.ActivityRow;
  groups: repo.GroupOfActivity[];
  location: Location | null;
  timeZone: string;
  /** A series session (detail only): how the series repeats (P1.14). */
  recurrence?: {
    rule: SeriesRule;
    slots: SeriesSlot[];
    startsOn: string;
    endsOn: string | null;
  } | null;
  /** Detail only: the call-ups of these people taken back (P2.10). */
  revocations?: records.RevocationRow[];
  /** Detail only: the details its groups' profiles have about an activity (P3.23). */
  fields?: ProfileField[];
  /** Detail only: the tools in use for one of its groups. */
  tools?: string[];
  /** Detail, and after a change: whether its bookable place is booked (P3.15). */
  placeBooking?: ActivityPlaceBooking | null;
  /** Detail only: the calendar that decides about a match (P3.43). */
  matchCalendar?: MatchCalendarLink | null;
  /** Detail only, for those who plan it: another time is asked about (P3.42 part D). */
  move?: ActivityMove | null;
}

export interface SeriesView {
  series: repo.SeriesRow;
  groups: repo.GroupOfActivity[];
  location: Location | null;
  timeZone: string;
  sessions: number;
  /** For those who manage it: how many coming sessions have their place (P3.15). */
  placeBooking?: SeriesPlaceBooking | null;
}

/** Saving activities: a fixed ID (the demo seed), and what the caller may do in the club. */
export interface SaveOptions {
  id?: string;
  holds?: Holds | undefined;
  /** An event's activity (P1.6): each group with its own members; the event says who comes. */
  forEvent?: boolean;
}
const NOBODY: Holds = () => false;

/** Whose change it is: a person in the club, or a job there (then nobody). */
export type ActingInClub = Pick<TenantContext, "clubId" | "personId">;

export interface SeriesChange {
  series: SeriesView;
  created: number;
  updated: number;
  removed: number;
}

const DAY_MS = 86_400_000;
/** Skipped dates a series keeps (removed ranges add theirs). */
const SKIP_DATES_MAX = 1000;

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

function recurrenceError(error: unknown): never {
  if (error instanceof RecurrenceError) throw new DomainError(error.code);
  throw error;
}

function locationWriteError(error: unknown): never {
  if (isUniqueViolation(error, "locations_name_unique")) {
    throw new DomainError("location_name_taken");
  }
  throw error;
}

/** Fields of a session that a calendar shows: changing one bumps sequence and changed_at. */
const SHOWN_FIELDS = [
  "kind",
  "kindLabel",
  "profileKind",
  "title",
  "notes",
  "startsAt",
  "endsAt",
  "allDay",
  "meetAt",
  "meetPlace",
  "locationId",
  "locationText",
  "opponent",
  "homeAway",
  "competition",
] as const;

/** Changing one of these is another time or place: what is booked follows (P3.15). */
const PLACE_FIELDS = ["startsAt", "endsAt", "locationId", "spaceId"] as const;

const sameValue = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date
    ? a.getTime() === b.getTime()
    : a !== null && b !== null && typeof a === "object" && typeof b === "object"
      ? JSON.stringify(a) === JSON.stringify(b)
      : a === b;

/** An activity of a programme being laid out (P2.9), with its own groups. */
export interface ProgrammeActivityValues {
  id: string;
  groupIds: readonly string[];
  kind: ActivityKind;
  kindLabel: string | null;
  title: string;
  notes: string | null;
  locationId: string | null;
  locationText: string | null;
  spaceId: string | null;
  startsAt: Date;
  endsAt: Date;
  meetAt: Date | null;
  meetPlace: string | null;
  transportMode: TransportMode | null;
  homeAway: HomeAway | null;
  opponent: string | null;
  responseMode: ResponseMode | null;
  inviteesOnly: boolean;
}

export class ActivitiesService {
  private readonly db: Database;
  private readonly clubs: ClubsService;
  private readonly profiles: ActivityProfilesService;
  private readonly memberships: MembershipsService;
  private readonly now: () => Date;
  /** Where other modules keep what they have on a series up to date. */
  readonly hooks = new ActivityHooks();

  constructor(
    db: Database,
    clubs: ClubsService,
    profiles: ActivityProfilesService,
    memberships: MembershipsService,
    now: () => Date = () => new Date(),
  ) {
    this.db = db;
    this.clubs = clubs;
    this.profiles = profiles;
    this.memberships = memberships;
    this.now = now;
  }

  // --- Locations -----------------------------------------------------------------

  listLocations(
    context: TenantContext,
    page: { cursor?: string | undefined; limit: number; archived: boolean; usage?: boolean },
  ): Promise<{
    items: Location[];
    usage: ReadonlyMap<string, number>;
    nextCursor: string | null;
  }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.listLocations(tx, context.clubId, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
        archived: page.archived,
      });
      const items = rows.slice(0, page.limit);
      // Without counts (P2.7g, a form's list): one statement, whatever the club's history.
      const usage =
        page.usage === false
          ? new Map<string, number>()
          : await repo.locationUsage(
              tx,
              context.clubId,
              items.map((l) => l.id),
            );
      return { items, usage, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
    });
  }

  /**
   * Deletes a place nobody uses (P2.7c); one in use is archived instead
   * (`location_in_use`). Managers delete any unused place, those who add
   * places their own (`canDeleteAny` false: only `createdByPersonId`).
   */
  deleteLocation(
    context: TenantContext,
    locationId: string,
    options: { canDeleteAny: boolean },
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const [current] = await repo.findLocations(tx, [locationId]);
      if (current?.clubId !== context.clubId) throw new DomainError("not_found");
      if (!options.canDeleteAny && current.createdByPersonId !== context.personId) {
        throw new DomainError("not_allowed");
      }
      const usage = await repo.locationUsage(tx, context.clubId, [locationId]);
      if ((usage.get(locationId) ?? 0) > 0) throw new DomainError("location_in_use");
      try {
        await repo.deleteLocation(tx, locationId);
      } catch (error) {
        // Other modules point at places too (facility booking, P3.15).
        if (isForeignKeyViolation(error)) throw new DomainError("location_in_use");
        throw error;
      }
      await audit.record(tx, {
        action: "location.deleted",
        resourceType: "location",
        resourceId: locationId,
      });
    });
  }

  /** `id`: a fixed ID (the demo seed). */
  createLocation(
    context: TenantContext,
    input: LocationInput,
    options: { id?: string } = {},
  ): Promise<Location> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(LocationInputSchema, input);
      const location = await repo
        .insertLocation(tx, {
          id: options.id ?? uuidv7(),
          clubId: context.clubId,
          name: data.name,
          street: data.street ?? null,
          postalCode: data.postalCode ?? null,
          city: data.city ?? null,
          latitude: data.latitude ?? null,
          longitude: data.longitude ?? null,
          directions: data.directions ?? null,
          distanceKm: data.distanceKm ?? null,
          createdByPersonId: context.personId ?? null,
        })
        .catch(locationWriteError);
      await audit.record(tx, {
        action: "location.created",
        resourceType: "location",
        resourceId: location.id,
        changedFields: Object.keys(definedOnly(data)),
      });
      return location;
    });
  }

  /**
   * Archiving keeps the activities there; a new name shows in calendars at
   * once. Everyone who adds places changes every place, its distance
   * included (P2.5); archiving needs `canArchive` (club.locations.manage).
   */
  updateLocation(
    context: TenantContext,
    locationId: string,
    input: UpdateLocationInput,
    options: { canArchive?: boolean } = { canArchive: true },
  ): Promise<Location> {
    return this.db.withTenant(context, async (tx) => {
      const data = definedOnly(parseInput(UpdateLocationSchema, input));
      const [current] = await repo.findLocations(tx, [locationId]);
      if (current?.clubId !== context.clubId) throw new DomainError("not_found");
      if (data.archived !== undefined && !options.canArchive) {
        throw new DomainError("not_allowed");
      }
      const { archived, ...fields } = data;
      const values = {
        ...fields,
        ...(archived === undefined
          ? {}
          : { archivedAt: archived ? (current.archivedAt ?? this.now()) : null }),
      };
      const location = (await repo
        .updateLocation(tx, locationId, values)
        .catch(locationWriteError))!;
      if (location.name !== current.name) {
        await repo.syncScheduleEntries(tx, { locationId });
      }
      await audit.record(tx, {
        action: "location.updated",
        resourceType: "location",
        resourceId: locationId,
        changedFields: Object.keys(data),
      });
      return location;
    });
  }

  // --- Single activities -------------------------------------------------------------

  /**
   * An activity of the group, and of `groupIds` for a joint one (the caller
   * has checked that the actor manages each of them).
   */
  createActivity(
    context: TenantContext,
    groupId: string,
    input: CreateActivityInput,
    options: SaveOptions = {},
  ): Promise<ActivityView> {
    return this.db.withTenant(context, (tx) =>
      this.createActivityInTx(tx, context, groupId, input, options),
    );
  }

  /** What a new activity starts with (P3.33): the kind the group added last, else its profile's first. */
  activityDefaults(context: TenantContext, groupId: string): Promise<ActivityDefaults> {
    return this.db.withTenant(context, async (tx) => {
      const { last, family: applied } = await repo.lastKind(tx, context.clubId, groupId);
      // The usual case needs no second look: a team that trained last trains again.
      if (last && !last.profileKind && repeatsLast(applied)) return last;
      const profile = await this.profiles.forGroupInTx(tx, groupId);
      const { kinds, family } = profile.content;
      // Perhaps the club has taken the kind away since.
      const there = !last?.profileKind || kinds.some((k) => k.key === last.profileKind);
      return proposedKind({ kinds, family, shows: profile.shows }, there ? last : null);
    });
  }

  /** As createActivity, in the caller's transaction (events, P1.6). */
  async createActivityInTx(
    tx: Tx,
    context: TenantContext,
    groupId: string,
    input: CreateActivityInput,
    options: SaveOptions = {},
  ): Promise<ActivityView> {
    const data = parseInput(CreateActivitySchema, input);
    const ofGroups = await this.groupsFor(tx, context.clubId, groupId, data, options);
    const leadingIds = repo.leading(ofGroups).map((g) => g.groupId);
    const locationId = data.locationId ?? null;
    if (locationId) await this.requireLocation(tx, context.clubId, locationId);
    await this.hooks.checkSpacesInTx(tx, context.clubId, [data]);
    // One of the profile's own kinds (P3.23): its base kind and its name apply.
    const kind = data.profileKind
      ? await this.profiles.kindInTx(tx, context.clubId, leadingIds, data.profileKind)
      : {
          kind: data.kind,
          kindLabel: data.kind === "other" ? (data.kindLabel ?? null) : null,
          profileKind: null,
        };
    const [activity] = await repo.insertActivities(tx, [
      {
        id: options.id ?? uuidv7(),
        clubId: context.clubId,
        ...kind,
        profileFields: data.fields
          ? await this.profiles.mergeFieldsInTx(tx, leadingIds, "activity", {}, data.fields)
          : {},
        title: data.title,
        notes: data.notes ?? null,
        leaderNotes: data.leaderNotes ?? null,
        meetPlace: data.meetPlace ?? null,
        opponent: data.opponent ?? null,
        homeAway: data.homeAway ?? null,
        competition: data.competition ?? null,
        locationId,
        locationText: locationId ? null : (data.locationText ?? null),
        spaceId: locationId ? (data.spaceId ?? null) : null,
        startsAt: new Date(data.startsAt),
        endsAt: new Date(data.endsAt),
        allDay: data.allDay,
        meetAt: data.meetAt ? new Date(data.meetAt) : null,
        responseMode: data.responseMode ?? defaultResponseMode(kind.kind),
        respondBy: data.respondBy ? new Date(data.respondBy) : null,
        requestLead: data.requestLead ?? null,
        requestAt: data.requestLead
          ? requestAt(
              data.requestLead,
              new Date(data.startsAt),
              (await this.clubs.getClubInTx(tx, context.clubId)).timeZone,
            )
          : null,
        transportMode: data.transportMode ?? null,
        carpoolReturnMinutes: data.carpoolReturnMinutes ?? null,
        createdByPersonId: actorPersonId(context),
      },
    ]);
    await repo.insertActivityGroups(tx, context.clubId, [activity!.id], ofGroups);
    await repo.syncScheduleEntries(tx, { activityIds: [activity!.id] });
    await audit.record(tx, {
      action: "activity.created",
      resourceType: "activity",
      resourceId: activity!.id,
    });
    // Created with a call-up (P2.7e, ADR 0101): the groups' players but those
    // left out, and the guests and others who are called up. By itself the
    // groups' players take part.
    let created = activity!;
    if (data.notCalledUp?.length || data.alsoCalledUp?.length || data.followsGroups === false) {
      await records.lockCallUps(
        tx,
        ofGroups.map((g) => g.groupId),
      );
      const people = (await records.groupPeopleOf(tx, [created.id])).get(created.id)!;
      const chosen = await this.chosenPeopleInTx(tx, context.clubId, people, data);
      if (chosen) {
        const by = actorPersonId(context);
        const exceptions = chosen.followsGroups
          ? exceptionsOf(chosen.wanted, people.players)
          : new Map<string, records.OverrideKind>();
        await records.replaceOverrides(tx, context.clubId, new Map([[created.id, exceptions]]), by);
        created = await applyCallUpInTx(
          tx,
          context,
          created,
          keptMode(chosen.followsGroups, chosen.wanted, people.players, exceptions),
          chosen.wanted,
          by,
        );
      }
    }
    const places = await this.hooks.createdInTx(tx, {
      clubId: context.clubId,
      activities: [created],
      groupOf: () => groupId,
      holds: options.holds ?? NOBODY,
    });
    await this.publish(tx, context.clubId, created.id, "created");
    return this.savedView(tx, context.clubId, created, places);
  }

  // --- Programmes (P2.9, ADR 0054) ---------------------------------------------------

  /**
   * A programme's activities in one go: the groups and places are checked
   * once, and each step is one statement whatever the number of activities
   * (inserts, groups, the read model, audit, outbox). Answers default as for
   * a single activity; `inviteesOnly` for an event's sessions (nobody is
   * confirmed yet).
   */
  createProgrammeActivitiesInTx(
    tx: Tx,
    context: TenantContext,
    programmeId: string,
    items: readonly ProgrammeActivityValues[],
    options: { holds?: Holds | undefined } = {},
  ): Promise<string[]> {
    const createdBy = actorPersonId(context);
    return this.createManyInTx(tx, context, items, { ...options, createdBy, programmeId });
  }

  /**
   * Many at once that belong to no programme (P3.43). `createdBy`: for a job,
   * whoever set it up, as with the sessions of a series.
   */
  createActivitiesInTx(
    tx: Tx,
    context: ActingInClub,
    items: readonly ProgrammeActivityValues[],
    options: { holds?: Holds | undefined; createdBy: string },
  ): Promise<string[]> {
    return this.createManyInTx(tx, context, items, { ...options, programmeId: null });
  }

  private async createManyInTx(
    tx: Tx,
    context: ActingInClub,
    items: readonly ProgrammeActivityValues[],
    options: { holds?: Holds | undefined; createdBy: string; programmeId: string | null },
  ): Promise<string[]> {
    if (items.length === 0) return [];
    await this.requireGroups(tx, context.clubId, [...new Set(items.flatMap((i) => i.groupIds))]);
    const locationIds = [...new Set(items.flatMap((i) => (i.locationId ? [i.locationId] : [])))];
    const places = await repo.findLocations(tx, locationIds);
    if (places.length !== locationIds.length || places.some((l) => l.clubId !== context.clubId)) {
      throw new DomainError("not_found");
    }
    if (places.some((l) => l.archivedAt)) throw new DomainError("location_archived");
    await this.hooks.checkSpacesInTx(tx, context.clubId, items);
    const rows = await repo.insertActivities(
      tx,
      items.map((i) => ({
        id: i.id,
        clubId: context.clubId,
        programmeId: options.programmeId,
        kind: i.kind,
        kindLabel: i.kind === "other" ? i.kindLabel : null,
        title: i.title,
        notes: i.notes,
        meetPlace: i.meetPlace,
        opponent: i.opponent,
        homeAway: i.homeAway,
        locationId: i.locationId,
        locationText: i.locationId ? null : i.locationText,
        spaceId: i.locationId ? i.spaceId : null,
        startsAt: i.startsAt,
        endsAt: i.endsAt,
        meetAt: i.meetAt,
        responseMode: i.responseMode ?? defaultResponseMode(i.kind),
        transportMode: i.transportMode,
        inviteesOnly: i.inviteesOnly,
        createdByPersonId: options.createdBy,
      })),
    );
    const ids = rows.map((r) => r.id);
    await repo.insertActivityGroupPairs(
      tx,
      context.clubId,
      items.flatMap((i) =>
        [...new Set(i.groupIds)].map((groupId) => ({ activityId: i.id, groupId })),
      ),
    );
    await repo.syncScheduleEntries(tx, { activityIds: ids });
    const groupOf = new Map(items.map((i) => [i.id, i.groupIds[0]!]));
    await this.hooks.createdInTx(tx, {
      clubId: context.clubId,
      activities: rows,
      groupOf: (id) => groupOf.get(id)!,
      holds: options.holds ?? NOBODY,
    });
    await audit.recordMany(
      tx,
      ids.map((id) => ({ action: "activity.created", resourceType: "activity", resourceId: id })),
    );
    await outbox.publishMany(
      tx,
      "activity.changed",
      ids.map((activityId) => ({ clubId: context.clubId, activityId, change: "created" as const })),
    );
    return ids;
  }

  /** Deletes a programme's activities nobody answered (the caller checked); one statement each. */
  async deleteProgrammeActivitiesInTx(
    tx: Tx,
    context: TenantContext,
    ids: readonly string[],
  ): Promise<void> {
    if (ids.length === 0) return;
    await this.hooks.removedInTx(tx, context.clubId, ids);
    await repo.deleteActivities(tx, ids);
    await audit.recordMany(
      tx,
      ids.map((id) => ({ action: "activity.deleted", resourceType: "activity", resourceId: id })),
    );
    await outbox.publishMany(
      tx,
      "activity.changed",
      ids.map((activityId) => ({ clubId: context.clubId, activityId, change: "deleted" as const })),
    );
  }

  /** Puts existing activities in a programme (an event's, P2.9); one statement. */
  async assignProgrammeInTx(tx: Tx, programmeId: string, ids: readonly string[]): Promise<void> {
    await repo.setProgramme(tx, programmeId, ids);
  }

  /** Refuses a space that is not at its place (a programme's template, P3.15). */
  checkSpacesInTx(
    tx: Tx,
    clubId: string,
    places: readonly { locationId: string | null; spaceId: string | null }[],
  ): Promise<void> {
    return this.hooks.checkSpacesInTx(tx, clubId, places);
  }

  /** The coming activities of a programme that are at places that are booked (P3.15). */
  placeBookingsInTx(
    tx: Tx,
    clubId: string,
    of: { programmeId: string },
  ): Promise<SeriesPlaceBooking | null> {
    return this.hooks.placesInTx(tx, clubId, repo.comingPlaces(of, this.now()));
  }

  /** The IDs of a series' sessions that have not begun (a check that leaves them out, P3.15). */
  comingSessionIdsInTx(tx: Tx, seriesId: string): Promise<string[]> {
    return repo.comingSessionIds(tx, seriesId, this.now());
  }

  /** The whole rows of the coming activities at a place, with the group each is for (P3.15). */
  comingAtLocationInTx(
    tx: Tx,
    clubId: string,
    locationId: string,
    to: Date,
  ): Promise<{ activity: repo.ActivityRow; groupId: string }[]> {
    return repo.comingAtLocation(tx, clubId, locationId, { from: this.now(), to });
  }

  /** Scheduled activities at these places overlapping the range (conflict warnings). */
  activitiesAtLocationsInTx(
    tx: Tx,
    clubId: string,
    locationIds: readonly string[],
    range: { from: Date; to: Date },
  ): ReturnType<typeof repo.activitiesAtLocations> {
    return repo.activitiesAtLocations(tx, clubId, locationIds, range);
  }

  programmeActivitiesInTx(
    tx: Tx,
    programmeId: string,
    range: { from: Date; to: Date } | null = null,
  ): Promise<repo.ActivityRow[]> {
    return repo.programmeActivities(tx, programmeId, range);
  }

  groupActivitiesInRangeInTx(
    tx: Tx,
    groupId: string,
    range: { from: Date; to: Date },
  ): Promise<repo.ActivityRow[]> {
    return repo.groupActivitiesInRange(tx, groupId, range);
  }

  /** The group's scheduled matches in a range (matches from elsewhere, P3.43). */
  groupMatchesInTx(
    tx: Tx,
    groupId: string,
    range: { from: Date; to: Date },
  ): ReturnType<typeof repo.groupMatchesInRange> {
    return repo.groupMatchesInRange(tx, groupId, range);
  }

  /** The club's places in use, to recognise one by its name or its point (P3.43). */
  knownPlacesInTx(tx: Tx, clubId: string): ReturnType<typeof repo.knownPlaces> {
    return repo.knownPlaces(tx, clubId);
  }

  /** Those of these activities that have answers or attendance. */
  recordedInTx(tx: Tx, activityIds: readonly string[]): Promise<ReadonlySet<string>> {
    return records.withRecords(tx, activityIds);
  }

  groupsOfActivitiesInTx(
    tx: Tx,
    activityIds: readonly string[],
  ): Promise<Map<string, { id: string; name: string }[]>> {
    return repo.groupsOfActivities(tx, activityIds);
  }

  /** Whether any of these activities has answers or attendance. */
  async anyRecordsInTx(tx: Tx, activityIds: readonly string[]): Promise<boolean> {
    return (await records.withRecords(tx, activityIds)).size > 0;
  }

  /** The club's places (any, archived too) by ID. */
  findLocationsInTx(tx: Tx, ids: readonly string[]): Promise<Location[]> {
    return repo.findLocations(tx, ids);
  }

  getActivity(
    context: TenantContext,
    activityId: string,
    /** Whose revoked call-ups to include (the caller and their wards). */
    revocationsOf: readonly string[] = [],
    /** The caller plans it: what is asked about its time is theirs to know. */
    options: { plans?: boolean } = {},
  ): Promise<ActivityView> {
    return this.db.withTenant(context, async (tx) => {
      const activity = await repo.findActivity(tx, activityId);
      if (!activity) throw new DomainError("not_found");
      const view = (await this.views(tx, context.clubId, [activity]))[0]!;
      const series = activity.seriesId ? await repo.findSeries(tx, activity.seriesId) : null;
      const { fields, tools, usable } = await this.profiles.togetherInTx(
        tx,
        repo.leading(view.groups).map((g) => g.id),
      );
      const { revocations, move } = await records.pageExtras(
        tx,
        activity.id,
        revocationsOf,
        options.plans ? this.hooks.moveSql(activity) : null,
      );
      return {
        ...view,
        fields,
        // A match that is there has its tools, also where matches are left out of the menus.
        tools: activity.kind === "match" ? [...new Set([...tools, ...usable])] : tools,
        placeBooking: await this.hooks.placeInTx(tx, activity),
        // Never of a temporary group's match (groupMatchesInRange).
        matchCalendar: view.groups.some((g) => g.kind === "occasion")
          ? null
          : await this.hooks.matchCalendarInTx(tx, activity),
        move,
        revocations,
        recurrence: series
          ? {
              rule: series.rule,
              slots: series.slots,
              startsOn: series.startsOn,
              endsOn: series.endsOn,
            }
          : null,
      };
    });
  }

  /** A session of a series edited on its own becomes detached: series changes leave it alone. */
  updateActivity(
    context: TenantContext,
    activityId: string,
    input: UpdateActivityInput,
    options: { holds?: Holds | undefined } = {},
  ): Promise<ActivityView> {
    return this.db.withTenant(context, (tx) =>
      this.updateActivityInTx(tx, context, activityId, input, options),
    );
  }

  /**
   * As updateActivity, in the caller's transaction. `fromSource`: by whoever
   * decides what others may not change (the calendar a match came from,
   * P3.43); everything a change leads to is the same.
   */
  async updateActivityInTx(
    tx: Tx,
    context: ActingInClub,
    activityId: string,
    input: UpdateActivityInput,
    options: { holds?: Holds | undefined; fromSource?: boolean } = {},
  ): Promise<ActivityView> {
    const data = definedOnly(parseInput(UpdateActivitySchema, input));
    const current = await repo.lockActivity(tx, activityId);
    if (!current) throw new DomainError("not_found");
    const next: Partial<repo.NewActivityRow> = {
      ...(await this.changedKind(tx, current, data)),
      ...(data.fields
        ? {
            profileFields: await this.profiles.mergeFieldsInTx(
              tx,
              await repo.groupIdsOf(tx, activityId),
              "activity",
              current.profileFields,
              data.fields,
            ),
          }
        : {}),
      ...(data.title === undefined ? {} : { title: data.title }),
      ...("notes" in data ? { notes: data.notes ?? null } : {}),
      ...("leaderNotes" in data ? { leaderNotes: data.leaderNotes ?? null } : {}),
      ...("meetPlace" in data ? { meetPlace: data.meetPlace ?? null } : {}),
      ...("opponent" in data ? { opponent: data.opponent ?? null } : {}),
      ...("homeAway" in data ? { homeAway: data.homeAway ?? null } : {}),
      ...("competition" in data ? { competition: data.competition ?? null } : {}),
      ...(data.startsAt === undefined ? {} : { startsAt: new Date(data.startsAt) }),
      ...(data.endsAt === undefined ? {} : { endsAt: new Date(data.endsAt) }),
      ...("meetAt" in data ? { meetAt: data.meetAt ? new Date(data.meetAt) : null } : {}),
      ...(data.responseMode === undefined ? {} : { responseMode: data.responseMode }),
      ...("respondBy" in data
        ? { respondBy: data.respondBy ? new Date(data.respondBy) : null }
        : {}),
      ...("requestLead" in data ? { requestLead: data.requestLead ?? null } : {}),
      ...("transportMode" in data ? { transportMode: data.transportMode ?? null } : {}),
      ...("carpoolReturnMinutes" in data
        ? { carpoolReturnMinutes: data.carpoolReturnMinutes ?? null }
        : {}),
    };
    if ("locationId" in data || "locationText" in data) {
      const locationId = data.locationId ?? null;
      if (locationId && locationId !== current.locationId) {
        await this.requireLocation(tx, context.clubId, locationId);
      }
      next.locationId = locationId;
      next.locationText = locationId ? null : (data.locationText ?? null);
      next.spaceId = spaceAfter(current, { ...data, locationId });
    } else if ("spaceId" in data) {
      next.spaceId = current.locationId ? (data.spaceId ?? null) : null;
    }
    const at = {
      locationId: "locationId" in next ? (next.locationId ?? null) : current.locationId,
      spaceId: "spaceId" in next ? (next.spaceId ?? null) : current.spaceId,
    };
    if (at.spaceId !== current.spaceId || at.locationId !== current.locationId) {
      await this.hooks.checkSpacesInTx(tx, context.clubId, [at]);
    }
    const startsAt = next.startsAt ?? current.startsAt;
    const endsAt = next.endsAt ?? current.endsAt;
    if (endsAt.getTime() <= startsAt.getTime()) throw new DomainError("invalid_input");
    // The request's moment follows its lead and the start; one already sent is not sent again.
    if ("requestLead" in next || next.startsAt !== undefined) {
      const lead = "requestLead" in next ? (next.requestLead ?? null) : current.requestLead;
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      next.requestAt = requestAt(lead, startsAt, club.timeZone);
    }

    const changed = Object.keys(next).filter(
      (key) => !sameValue(next[key as keyof typeof next], current[key as keyof repo.ActivityRow]),
    );
    if (changed.length === 0) return (await this.views(tx, context.clubId, [current]))[0]!;
    if (!options.fromSource) await this.hooks.checkChangeInTx(tx, current, changed);
    const shown = changed.some((key) => (SHOWN_FIELDS as readonly string[]).includes(key));
    const activity = await repo.updateActivity(tx, activityId, {
      ...next,
      detached: current.seriesId !== null || current.detached,
      ...(shown ? { sequence: current.sequence + 1, changedAt: this.now() } : {}),
    });
    // Detached: the series' call-up no longer applies. Those called up stay
    // so, and one that follows the groups goes on doing it (ADR 0101).
    if (current.seriesId !== null && !current.detached) {
      await this.keepOwnCallUp(tx, context, activity);
    }
    await repo.syncScheduleEntries(tx, { activityIds: [activityId] });
    await audit.record(tx, {
      action: "activity.updated",
      resourceType: "activity",
      resourceId: activityId,
      changedFields: changed,
    });
    const places = changed.some((key) => (PLACE_FIELDS as readonly string[]).includes(key))
      ? await this.placesChanged(tx, context.clubId, [activity], options.holds)
      : null;
    await this.publish(tx, context.clubId, activityId, "updated");
    return this.savedView(tx, context.clubId, activity, places);
  }

  cancelActivity(
    context: TenantContext,
    activityId: string,
    input: CancelActivityInput,
  ): Promise<ActivityView> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(CancelActivitySchema, input);
      const current = await repo.lockActivity(tx, activityId);
      if (!current) throw new DomainError("not_found");
      if (current.status === "cancelled") throw new DomainError("activity_cancelled");
      const activity = await this.cancelLocked(tx, context, current, data.reason ?? null);
      return (await this.views(tx, context.clubId, [activity]))[0]!;
    });
  }

  /** Cancels these activities if still scheduled (a cancelled event, P1.6). */
  async cancelActivitiesInTx(
    tx: Tx,
    context: TenantContext,
    activityIds: readonly string[],
    reason: string | null,
  ): Promise<void> {
    for (const id of activityIds) {
      const current = await repo.lockActivity(tx, id);
      if (current?.status === "scheduled") await this.cancelLocked(tx, context, current, reason);
    }
  }

  /** Locked until the transaction ends: whoever changes its time waits (P3.42 part D). */
  lockActivityInTx(tx: Tx, activityId: string): Promise<repo.ActivityRow | null> {
    return repo.lockActivity(tx, activityId);
  }

  /** What these groups have at these times, but for one activity (P3.42 part D). */
  overlappingInTx(
    tx: Tx,
    groupIds: readonly string[],
    times: readonly { startsAt: Date; endsAt: Date }[],
    exceptId: string | null,
  ): Promise<repo.OverlappingRow[]> {
    return repo.overlapping(tx, groupIds, times, exceptId);
  }

  /** These activities' rows (events, P1.6; the club's only, by row-level security). */
  activitiesInTx(tx: Tx, ids: readonly string[]): Promise<repo.ActivityRow[]> {
    return repo.findActivities(tx, ids);
  }

  /** The club's locations among these IDs (archived ones included). */
  locationsInTx(tx: Tx, ids: readonly string[]): Promise<Location[]> {
    return ids.length === 0 ? Promise.resolve([]) : repo.findLocations(tx, ids);
  }

  /** Groups of the club that are not archived (else not_found / group_archived). */
  requireGroupsInTx(
    tx: Tx,
    clubId: string,
    groupIds: readonly string[],
  ): Promise<{ id: string; kind: GroupKind; lastDay: string | null }[]> {
    return this.requireGroups(tx, clubId, groupIds);
  }

  /** The groups in a group for one occasion, and those below them (events, ADR 0101). */
  async broughtByOccasionInTx(tx: Tx, occasionId: string): Promise<string[]> {
    return (await repo.occasionGroups(tx, occasionId)).map((g) => g.id);
  }

  /** When the last of what is planned for a group ends (activities and events); null: nothing. */
  lastPlannedEndInTx(tx: Tx, groupId: string): Promise<Date | null> {
    return repo.lastPlannedEnd(tx, groupId, this.now());
  }

  /** A group for one occasion has another last day: its series end by then. */
  endSeriesByInTx(tx: Tx, groupId: string, day: string): Promise<void> {
    return repo.endSeriesBy(tx, groupId, day);
  }

  /**
   * Whom an event of these groups is sent to when somebody is left out or a
   * guest of theirs added (P2.7e, ADR 0101): chosen as an activity's
   * call-up. Null: the groups' players.
   */
  async chosenOfGroupsInTx(
    tx: Tx,
    clubId: string,
    groupIds: readonly string[],
    chosen: { leftOut: readonly string[]; also: readonly string[] },
  ): Promise<string[] | null> {
    const people = await records.peopleOfGroups(tx, groupIds);
    const inGroups = (id: string) => people.players.has(id) || people.guests.has(id);
    if (![...chosen.leftOut, ...chosen.also].every(inGroups)) {
      throw new DomainError("not_in_audience");
    }
    const result = await this.chosenPeopleInTx(tx, clubId, people, {
      notCalledUp: chosen.leftOut,
      alsoCalledUp: chosen.also,
    });
    return result && [...result.wanted];
  }

  private chosenPeopleInTx(
    tx: Tx,
    clubId: string,
    people: GroupPeople,
    chosen: ChosenCallUp,
  ): ReturnType<typeof chosenPeople> {
    return chosenPeople(tx, clubId, people, chosen, (t, club, ids) =>
      this.memberships.activeMembersInTx(t, club, ids),
    );
  }

  /** A session that no longer follows its series: what it does otherwise than its groups. */
  private async keepOwnCallUp(
    tx: Tx,
    context: ActingInClub,
    activity: repo.ActivityRow,
  ): Promise<void> {
    let exceptions: ReadonlyMap<string, records.OverrideKind> = new Map();
    if (activity.inviteesOnly && modeOf(activity).followsGroups) {
      const people = (await records.groupPeopleOf(tx, [activity.id])).get(activity.id)!;
      const now = new Set(await records.invitees(tx, activity.id));
      exceptions = exceptionsOf(now, people.players);
    }
    await records.replaceOverrides(
      tx,
      context.clubId,
      new Map([[activity.id, exceptions]]),
      context.personId ?? null,
    );
  }

  /** The club's groups among these IDs, by ID, with their names. */
  /** Groups of the club by ID with their names and whether archived (P2.9). */
  clubGroupsInTx(
    tx: Tx,
    clubId: string,
    groupIds: readonly string[],
  ): ReturnType<typeof repo.clubGroups> {
    return repo.clubGroups(tx, clubId, groupIds);
  }

  async groupNamesInTx(
    tx: Tx,
    clubId: string,
    groupIds: readonly string[],
  ): Promise<Map<string, string>> {
    if (groupIds.length === 0) return new Map();
    return new Map((await repo.clubGroups(tx, clubId, groupIds)).map((g) => [g.id, g.name]));
  }

  private async cancelLocked(
    tx: Tx,
    context: TenantContext,
    current: repo.ActivityRow,
    reason: string | null,
  ): Promise<repo.ActivityRow> {
    const activityId = current.id;
    const activity = await repo.updateActivity(tx, activityId, {
      status: "cancelled",
      cancelledReason: reason,
      sequence: current.sequence + 1,
      changedAt: this.now(),
    });
    await repo.syncScheduleEntries(tx, { activityIds: [activityId] });
    await audit.record(tx, {
      action: "activity.cancelled",
      resourceType: "activity",
      resourceId: activityId,
    });
    await this.placesChanged(tx, context.clubId, [activity]);
    await this.publish(tx, context.clubId, activityId, "cancelled");
    return activity;
  }

  restoreActivity(
    context: TenantContext,
    activityId: string,
    options: { holds?: Holds | undefined } = {},
  ): Promise<ActivityView> {
    return this.db.withTenant(context, async (tx) => {
      const current = await repo.lockActivity(tx, activityId);
      if (!current) throw new DomainError("not_found");
      if (current.status !== "cancelled") throw new DomainError("activity_not_cancelled");
      const activity = await repo.updateActivity(tx, activityId, {
        status: "scheduled",
        cancelledReason: null,
        sequence: current.sequence + 1,
        changedAt: this.now(),
      });
      await repo.syncScheduleEntries(tx, { activityIds: [activityId] });
      await audit.record(tx, {
        action: "activity.restored",
        resourceType: "activity",
        resourceId: activityId,
      });
      const places = await this.placesChanged(tx, context.clubId, [activity], options.holds);
      await this.publish(tx, context.clubId, activityId, "restored");
      return this.savedView(tx, context.clubId, activity, places);
    });
  }

  /**
   * Deleting a session of a series skips its date, so series changes do not
   * bring it back. An activity with answers or attendance is cancelled
   * instead (activity_has_responses).
   */
  deleteActivity(context: TenantContext, activityId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const current = await repo.lockActivity(tx, activityId);
      if (!current) throw new DomainError("not_found");
      if ((await records.withRecords(tx, [activityId])).size > 0) {
        throw new DomainError("activity_has_responses");
      }
      if (current.seriesId && current.occurrenceOn) {
        const series = await repo.lockSeries(tx, current.seriesId);
        if (series && !series.skipDates.includes(current.occurrenceOn)) {
          await repo.updateSeries(tx, series.id, {
            skipDates: [...series.skipDates, current.occurrenceOn].sort(),
          });
        }
      }
      await this.hooks.removedInTx(tx, context.clubId, [activityId]);
      await repo.deleteActivities(tx, [activityId]);
      await audit.record(tx, {
        action: "activity.deleted",
        resourceType: "activity",
        resourceId: activityId,
      });
      await this.publish(tx, context.clubId, activityId, "deleted");
    });
  }

  // --- Series ---------------------------------------------------------------------

  /** The sessions a series would have (for the form's preview; nothing is stored). */
  previewSeries(
    context: TenantContext,
    input: SeriesPreviewInput,
  ): Promise<Expansion & { timeZone: string }> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(SeriesPreviewSchema, input);
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const to = this.horizon(club, data.endsOn, null);
      return {
        timeZone: club.timeZone,
        ...this.expand(club, { ...data, rule: this.ruleOf(data) }, data.startsOn, to),
      };
    });
  }

  createSeries(
    context: TenantContext,
    groupId: string,
    input: CreateSeriesInput,
    options: SaveOptions & { sessionId?: (date: string) => string } = {},
  ): Promise<SeriesChange> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(CreateSeriesSchema, input);
      const ofGroups = await this.groupsFor(tx, context.clubId, groupId, data);
      const leadingIds = repo.leading(ofGroups).map((g) => g.groupId);
      const locationId = data.locationId ?? null;
      if (locationId) await this.requireLocation(tx, context.clubId, locationId);
      await this.requireSlotLocations(tx, context.clubId, data.slots);
      await this.hooks.checkSpacesInTx(tx, context.clubId, [data, ...data.slots]);
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const kind = data.profileKind
        ? await this.profiles.kindInTx(tx, context.clubId, leadingIds, data.profileKind)
        : { kind: data.kind, kindLabel: null, profileKind: null };
      const rule = this.ruleOf(data);
      const until = this.horizon(club, data.endsOn, null);
      const { sessions } = this.expand(club, { ...data, rule }, data.startsOn, until);
      let series = await repo.insertSeries(
        tx,
        {
          id: options.id ?? uuidv7(),
          clubId: context.clubId,
          ...kind,
          title: data.title,
          notes: data.notes ?? null,
          leaderNotes: data.leaderNotes ?? null,
          locationId,
          locationText: locationId ? null : (data.locationText ?? null),
          spaceId: locationId ? (data.spaceId ?? null) : null,
          slots: rule.freq === "weekly" ? data.slots : [],
          rule,
          startsOn: data.startsOn,
          endsOn: data.endsOn,
          materializedUntil: until,
          skipDates: [...new Set(data.skipDates)].sort(),
          skipPublicHolidays: data.skipPublicHolidays,
          responseMode: data.responseMode ?? defaultResponseMode(kind.kind),
          respondByMinutes: data.respondByMinutes ?? null,
          requestLead: data.requestLead ?? null,
          transportMode: data.transportMode ?? null,
          createdByPersonId: actorPersonId(context),
        },
        ofGroups,
      );
      // The standing call-up its sessions start from (ADR 0101 decision 3).
      if (data.notCalledUp?.length || data.alsoCalledUp?.length || data.followsGroups === false) {
        await records.lockCallUps(
          tx,
          ofGroups.map((g) => g.groupId),
        );
        const people = await repo.seriesGroupPeople(tx, series.id);
        const chosen = await this.chosenPeopleInTx(tx, context.clubId, people, data);
        if (chosen) {
          const mode = keptMode(chosen.followsGroups, chosen.wanted, people.players);
          series = await repo.updateSeries(tx, series.id, {
            inviteesOnly: mode.inviteesOnly,
            callupFollowsGroups: mode.inviteesOnly && mode.followsGroups,
          });
          await records.replaceSeriesInvitees(
            tx,
            context.clubId,
            series.id,
            standingOf(chosen.followsGroups, chosen.wanted, people.players),
            actorPersonId(context),
          );
        }
      }
      const created = await this.insertSessions(
        tx,
        club,
        series,
        ofGroups,
        sessions,
        options.sessionId,
      );
      await this.hooks.createdInTx(tx, {
        clubId: context.clubId,
        activities: created,
        groupOf: () => groupId,
        holds: options.holds ?? NOBODY,
      });
      await audit.record(tx, {
        action: "activity.series.created",
        resourceType: "activity_series",
        resourceId: series.id,
      });
      await outbox.publish(tx, "activity_series.changed", {
        clubId: context.clubId,
        seriesId: series.id,
        change: "created",
      });
      return {
        series: await this.savedSeries(tx, series),
        created: created.length,
        updated: 0,
        removed: 0,
      };
    });
  }

  /** `places`: with how many coming sessions have their place (those who manage it). */
  getSeries(
    context: TenantContext,
    seriesId: string,
    options: { places?: boolean } = {},
  ): Promise<SeriesView> {
    return this.db.withTenant(context, async (tx) => {
      const series = await repo.findSeries(tx, seriesId);
      if (!series) throw new DomainError("not_found");
      return this.seriesView(tx, series, options);
    });
  }

  /**
   * Changes a series from a date (default: today in the club's time zone;
   * never in the past). Its sessions from then on follow the new rules:
   * matching dates are updated, dates no longer in the pattern removed, new
   * ones added. Detached sessions are left alone.
   */
  updateSeries(
    context: TenantContext,
    seriesId: string,
    input: UpdateSeriesInput,
    options: { holds?: Holds | undefined } = {},
  ): Promise<SeriesChange> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(UpdateSeriesSchema, input);
      const current = await repo.lockSeries(tx, seriesId);
      if (!current) throw new DomainError("not_found");
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const today = localDate(this.now(), club.timeZone);
      const from = data.from ?? today;
      if (from < today) throw new DomainError("series_change_in_past");
      const values = await this.seriesValues(tx, context.clubId, current, data);
      if (
        values.endsOn !== undefined &&
        values.endsOn !== null &&
        values.endsOn < current.startsOn
      ) {
        throw new DomainError("invalid_recurrence");
      }
      const series = await repo.updateSeries(tx, seriesId, values);
      const ofGroups = await repo.seriesGroups(tx, seriesId);
      const counts = await this.applyRules(tx, club, series, ofGroups, from, options);
      await audit.record(tx, {
        action: "activity.series.updated",
        resourceType: "activity_series",
        resourceId: seriesId,
        changedFields: Object.keys(definedOnly(data)).filter((k) => k !== "from"),
      });
      await outbox.publish(tx, "activity_series.changed", {
        clubId: context.clubId,
        seriesId,
        change: "updated",
      });
      return { series: await this.savedSeries(tx, series), ...counts };
    });
  }

  /**
   * A session's place in its series, for another module's rows on activities
   * and series; `lock` holds the activity until the transaction ends.
   */
  async sessionInTx(
    tx: Tx,
    activityId: string,
    options: { lock?: boolean } = {},
  ): Promise<{ seriesId: string; occurrenceOn: string } | null> {
    const activity = await (options.lock ? repo.lockActivity : repo.findActivity)(tx, activityId);
    if (!activity) throw new DomainError("not_found");
    const { seriesId, occurrenceOn } = activity;
    return seriesId && occurrenceOn ? { seriesId, occurrenceOn } : null;
  }

  /** Today where the series' club is; `lock` holds the series until the transaction ends. */
  async seriesTodayInTx(
    tx: Tx,
    seriesId: string,
    options: { lock?: boolean } = {},
  ): Promise<string> {
    const series = await (options.lock ? repo.lockSeries : repo.findSeries)(tx, seriesId);
    if (!series) throw new DomainError("not_found");
    const club = await this.clubs.getClubInTx(tx, series.clubId);
    return localDate(this.now(), club.timeZone);
  }

  /**
   * "This and following": the series ends the day before the session; a new
   * series with the changes takes over the session and the ones after it
   * (detached sessions keep their changes). Returns the new series.
   */
  splitSeries(
    context: TenantContext,
    seriesId: string,
    input: SplitSeriesInput,
    options: SaveOptions = {},
  ): Promise<SeriesChange> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(SplitSeriesSchema, input);
      const current = await repo.lockSeries(tx, seriesId);
      if (!current) throw new DomainError("not_found");
      const session = await repo.findActivity(tx, data.activityId);
      if (session?.seriesId !== seriesId || !session.occurrenceOn) {
        throw new DomainError("not_a_series_session");
      }
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const day = session.occurrenceOn;
      if (day < localDate(this.now(), club.timeZone)) {
        throw new DomainError("series_change_in_past");
      }
      const { activityId: _activityId, ...changes } = data;
      const values = await this.seriesValues(tx, context.clubId, current, changes);
      const ofGroups = await repo.seriesGroups(tx, seriesId);

      // At the first session there is nothing before it to keep: change the whole series.
      if (day === current.startsOn) {
        const series = await repo.updateSeries(tx, seriesId, values);
        const counts = await this.applyRules(tx, club, series, ofGroups, day, options);
        await this.recordSplit(tx, context.clubId, seriesId, seriesId);
        return { series: await this.savedSeries(tx, series), ...counts };
      }

      const later = await repo.seriesSessions(tx, seriesId, day);
      await repo.updateSeries(tx, seriesId, {
        endsOn: addDays(day, -1),
        materializedUntil: addDays(day, -1),
      });
      const successor = await repo.insertSeries(
        tx,
        {
          ...current,
          ...values,
          id: options.id ?? uuidv7(),
          startsOn: day,
          skipDates: (values.skipDates ?? current.skipDates).filter((d) => d >= day),
          createdByPersonId: actorPersonId(context),
          createdAt: undefined,
          updatedAt: undefined,
        },
        ofGroups,
      );
      // The call-up goes on with the series (P2.10).
      await repo.copySeriesCallUp(tx, seriesId, successor.id);
      // And what other modules have on it (training plans, booking requests).
      await this.hooks.seriesSplitInTx(tx, {
        fromSeriesId: seriesId,
        toSeriesId: successor.id,
        onDate: day,
      });
      await repo.moveSessionsToSeries(
        tx,
        later.map((s) => s.id),
        successor.id,
      );
      const counts = await this.applyRules(tx, club, successor, ofGroups, day, options);
      await this.recordSplit(tx, context.clubId, seriesId, successor.id);
      return { series: await this.savedSeries(tx, successor), ...counts };
    });
  }

  /**
   * Removes a date or a range of dates from a series (P1.14): every date of
   * its pattern in the range becomes a skipped date, and its sessions go as a
   * deleted session does (cancelled when someone answered). Not in the past.
   */
  skipDates(
    context: TenantContext,
    seriesId: string,
    input: SkipDatesInput,
  ): Promise<SeriesChange> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(SkipDatesSchema, input);
      const current = await repo.lockSeries(tx, seriesId);
      if (!current) throw new DomainError("not_found");
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      if (data.from < localDate(this.now(), club.timeZone)) {
        throw new DomainError("series_change_in_past");
      }
      const to = data.to ?? data.from;
      const { sessions, skipped } = this.expand(club, current, data.from, to);
      const added = [...sessions.map((x) => x.date), ...skipped.map((x) => x.date)];
      const skipDates = [...new Set([...current.skipDates, ...added])].sort();
      if (skipDates.length > SKIP_DATES_MAX) throw new DomainError("invalid_input");
      const series = await repo.updateSeries(tx, seriesId, { skipDates });
      const ofGroups = await repo.seriesGroups(tx, seriesId);
      const counts = await this.applyRules(tx, club, series, ofGroups, data.from);
      await audit.record(tx, {
        action: "activity.series.dates_skipped",
        resourceType: "activity_series",
        resourceId: seriesId,
        changedFields: ["skip_dates"],
      });
      await outbox.publish(tx, "activity_series.changed", {
        clubId: context.clubId,
        seriesId,
        change: "updated",
      });
      return { series: await this.seriesView(tx, series), ...counts };
    });
  }

  /**
   * Brings a removed date back (P1.14): a session cancelled when the date was
   * removed is restored, otherwise the session is made again from the rule.
   */
  restoreDate(
    context: TenantContext,
    seriesId: string,
    date: string,
    options: { holds?: Holds | undefined } = {},
  ): Promise<SeriesChange> {
    return this.db.withTenant(context, async (tx) => {
      const current = await repo.lockSeries(tx, seriesId);
      if (!current?.skipDates.includes(date)) throw new DomainError("not_found");
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      if (date < localDate(this.now(), club.timeZone)) {
        throw new DomainError("series_change_in_past");
      }
      const series = await repo.updateSeries(tx, seriesId, {
        skipDates: current.skipDates.filter((d) => d !== date),
      });
      const [kept] = (await repo.seriesSessions(tx, seriesId, date)).filter(
        (a) => a.occurrenceOn === date && a.status === "cancelled" && !a.detached,
      );
      if (kept) {
        await repo.updateActivity(tx, kept.id, {
          status: "scheduled",
          cancelledReason: null,
          sequence: kept.sequence + 1,
          changedAt: this.now(),
        });
      }
      const ofGroups = await repo.seriesGroups(tx, seriesId);
      const counts = await this.applyRules(tx, club, series, ofGroups, date, {
        ...options,
        restored: kept?.id,
      });
      if (kept) {
        await repo.syncScheduleEntries(tx, { activityIds: [kept.id] });
        await this.publish(tx, context.clubId, kept.id, "restored");
      }
      await audit.record(tx, {
        action: "activity.series.date_restored",
        resourceType: "activity_series",
        resourceId: seriesId,
        changedFields: ["skip_dates"],
      });
      await outbox.publish(tx, "activity_series.changed", {
        clubId: context.clubId,
        seriesId,
        change: "updated",
      });
      return {
        series: await this.seriesView(tx, series),
        ...counts,
        created: counts.created + (kept ? 1 : 0),
      };
    });
  }

  /** Series whose sessions should reach further ahead (P1.14; the daily job, all clubs). */
  seriesToExtend(limit: number): Promise<{ id: string; clubId: string }[]> {
    const until = addDays(defaultToday(this.now()), SERIES_HORIZON_DAYS - 1);
    return this.db.withSystem("activities:extend_series", {}, (tx) =>
      repo.seriesToExtend(tx, until, limit),
    );
  }

  /**
   * Extends one series to the horizon (P1.14, ADR 0034): the sessions after
   * its last materialised date, as the system, in its club. Idempotent: the
   * sessions are keyed by their date.
   */
  async extendSeries(clubId: string, seriesId: string): Promise<number> {
    await this.hooks.beforeJob(clubId);
    return this.db.withSystem("activities:extend_series", { clubId }, async (tx) => {
      const series = await repo.lockSeries(tx, seriesId);
      if (!series) return 0;
      const club = await this.clubs.getClubInTx(tx, clubId);
      const today = localDate(this.now(), club.timeZone);
      const next = addDays(series.materializedUntil, 1);
      const ofGroups = await repo.seriesGroups(tx, seriesId);
      const counts = await this.applyRules(
        tx,
        club,
        series,
        ofGroups,
        next > today ? next : today,
        { extension: true },
      );
      return counts.created;
    });
  }

  // --- Calendars ----------------------------------------------------------------------

  groupCalendar(
    context: TenantContext,
    groupId: string,
    query: { from: string; to: string; cursor?: string | undefined; limit: number },
    /** Only what these people are called up to: the viewer is a guest there (ADR 0101). */
    calledUp: readonly string[] | null = null,
  ): Promise<{ items: ActivityView[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const range = checkedRange(query);
      const rows = await repo.groupCalendar(tx, groupId, {
        ...range,
        calledUp,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      return this.page(tx, context.clubId, rows, query.limit);
    });
  }

  clubCalendar(
    context: TenantContext,
    query: {
      from: string;
      to: string;
      groupId?: string | undefined;
      locationId?: string | undefined;
      cursor?: string | undefined;
      limit: number;
    },
  ): Promise<{ items: ActivityView[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const range = checkedRange(query);
      const rows = await repo.clubCalendar(tx, context.clubId, {
        ...range,
        groupId: query.groupId ?? null,
        locationId: query.locationId ?? null,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      return this.page(tx, context.clubId, rows, query.limit);
    });
  }

  /** Scheduled activities at the same location whose times overlap (at most 200 pairs). */
  locationConflicts(
    context: TenantContext,
    locationId: string,
    query: { from: string; to: string },
  ): Promise<[ActivityView, ActivityView][]> {
    return this.db.withTenant(context, async (tx) => {
      const [location] = await repo.findLocations(tx, [locationId]);
      if (location?.clubId !== context.clubId) throw new DomainError("not_found");
      const pairs = await repo.locationConflicts(
        tx,
        context.clubId,
        locationId,
        checkedRange(query),
      );
      const ids = [...new Set(pairs.flat())];
      const rows = await repo.findActivities(tx, ids);
      const views = new Map(
        (await this.views(tx, context.clubId, rows)).map((v) => [v.activity.id, v]),
      );
      return pairs.flatMap(([a, b]) => {
        const first = views.get(a);
        const second = views.get(b);
        return first && second ? [[first, second] as [ActivityView, ActivityView]] : [];
      });
    });
  }

  // --- My schedule --------------------------------------------------------------------

  /**
   * The activities of these people's groups, across clubs (the caller decides
   * whose schedule the actor may see; row-level security limits it to the
   * actor and their wards). Group and club names come along.
   */
  schedule(
    context: ActorContext,
    input: {
      personIds: readonly string[];
      from: string;
      to: string;
      clubId?: string | undefined;
      cursor?: string | undefined;
      limit: number;
    },
  ): Promise<{
    items: ScheduleRow[];
    nextCursor: string | null;
    groups: Map<string, string>;
    clubs: Map<string, { name: string; timeZone: string }>;
    /** The people's call-ups taken back (P2.10), by activity. */
    revocations: Map<string, records.RevocationRow[]>;
  }> {
    return this.db.withActor(context, async (tx) => {
      const range = checkedRange(input);
      const rows = await repo.schedule(tx, {
        personIds: input.personIds,
        ...range,
        clubId: input.clubId ?? null,
        cursor: input.cursor ?? null,
        limit: input.limit + 1,
      });
      const items = rows.slice(0, input.limit);
      const groups = await repo.groupNames(tx, [...new Set(items.flatMap((r) => r.groupIds))]);
      const clubs = await this.clubs.findClubsInTx(tx, [...new Set(items.map((r) => r.clubId))]);
      const revoked = new Map<string, records.RevocationRow[]>();
      for (const r of await records.revocations(
        tx,
        items.map((i) => i.activityId),
        input.personIds,
      )) {
        revoked.set(r.activityId, [...(revoked.get(r.activityId) ?? []), r]);
      }
      return {
        items,
        nextCursor: rows.length > input.limit ? items.at(-1)!.activityId : null,
        groups,
        clubs: new Map(clubs.map((c) => [c.id, { name: c.name, timeZone: c.timeZone }])),
        revocations: revoked,
      };
    });
  }

  /**
   * The trainings and matches a person took part in or is expected at, across
   * their clubs, for "Min träning" (P3.25). Read, never copied; none for a
   * caller who may not read the person's training.
   */
  trainingSessionsInTx(
    tx: Tx,
    personId: string,
    range: { from: string; to: string },
    activityId: string | null = null,
  ): Promise<repo.TrainingSessionRow[]> {
    return repo.trainingSessions(tx, personId, range, activityId);
  }

  // --- Calendar feeds (P1.11) --------------------------------------------------------

  /**
   * "My schedule" for a feed: the same statement as the schedule, without
   * names or pages (at most `limit` rows), as the feed's owner.
   */
  scheduleForFeed(
    context: ActorContext,
    input: { personIds: readonly string[]; from: Date; to: Date; limit: number },
  ): Promise<{
    items: ScheduleRow[];
    groups: Map<string, string>;
    clubs: Map<string, { name: string; timeZone: string }>;
  }> {
    return this.db.withActor(context, async (tx) => {
      const items = await repo.schedule(tx, { ...input, clubId: null, cursor: null });
      const groups = await repo.groupNames(tx, [...new Set(items.flatMap((r) => r.groupIds))]);
      const clubs = await this.clubs.findClubsInTx(tx, [...new Set(items.map((r) => r.clubId))]);
      return {
        items,
        groups,
        clubs: new Map(clubs.map((c) => [c.id, { name: c.name, timeZone: c.timeZone }])),
      };
    });
  }

  /** One activity of these people's schedule (an answer link), or null if it is not theirs. */
  scheduleEntryFor(
    context: ActorContext,
    personIds: readonly string[],
    activityId: string,
  ): Promise<{ row: ScheduleRow; club: { name: string; timeZone: string } } | null> {
    return this.db.withActor(context, async (tx) => {
      const [row] = await repo.schedule(tx, {
        personIds,
        from: new Date(0),
        to: new Date("9999-01-01T00:00:00Z"),
        clubId: null,
        cursor: null,
        limit: 1,
        activityId,
      });
      if (!row) return null;
      const [club] = await this.clubs.findClubsInTx(tx, [row.clubId]);
      return { row, club: { name: club?.name ?? "", timeZone: club?.timeZone ?? "UTC" } };
    });
  }

  /** A group's or a club's activities for a feed, with the group names (one transaction). */
  feedEntries(
    context: TenantContext,
    target: { groupId: string; calledUp?: readonly string[] | null } | { clubId: string },
    range: { from: Date; to: Date; limit: number },
  ): Promise<{ items: ScheduleRow[]; groups: Map<string, string> }> {
    return this.db.withTenant(context, async (tx) => {
      const items = await repo.feedEntries(tx, target, range);
      const groups = await repo.groupNames(tx, [...new Set(items.flatMap((r) => r.groupIds))]);
      return { items, groups };
    });
  }

  // --- Internals ----------------------------------------------------------------------

  /** The rule of a request: weekly by its slots when it names none (as before P1.14). */
  private ruleOf(data: { rule?: SeriesRule | undefined }): SeriesRule {
    return data.rule ?? WEEKLY_RULE;
  }

  /**
   * The last date a series' sessions should exist: its end, but never more
   * than the horizon ahead of today (P1.14), and never less than already made.
   */
  private horizon(
    club: { timeZone: string },
    endsOn: string | null,
    materializedUntil: string | null,
  ): string {
    let limit = addDays(localDate(this.now(), club.timeZone), SERIES_HORIZON_DAYS);
    if (materializedUntil && materializedUntil > limit) limit = materializedUntil;
    return endsOn !== null && endsOn < limit ? endsOn : limit;
  }

  private expand(
    club: { country: string; timeZone: string },
    rules: {
      rule: SeriesRule;
      slots: readonly SeriesSlot[];
      startsOn: string;
      endsOn: string | null;
      skipDates: readonly string[];
      skipPublicHolidays: boolean;
    },
    from: string,
    to: string,
  ): Expansion {
    const holidays = new Set<string>();
    if (rules.skipPublicHolidays) {
      const pack = getCountryPack(club.country);
      const first = Number((from < rules.startsOn ? rules.startsOn : from).slice(0, 4));
      const last = Number(to.slice(0, 4));
      for (let year = first; year <= last; year++) {
        for (const day of pack.publicHolidays(year)) holidays.add(day);
      }
    }
    try {
      return expandSeries({ ...rules, from, to, holidays, timeZone: club.timeZone });
    } catch (error) {
      return recurrenceError(error);
    }
  }

  /**
   * An activity's kind after an update. A client that does not know the
   * profile's kinds (P3.23) sends the base kind back as it got it: that
   * changes nothing. The name of a kind stays when the profile has changed.
   */
  private async changedKind(
    tx: Tx,
    current: repo.ActivityRow,
    data: Pick<UpdateActivityInput, "kind" | "kindLabel" | "profileKind">,
  ): Promise<Partial<repo.NewActivityRow>> {
    if (data.profileKind) {
      if (data.profileKind === current.profileKind) return {};
      const groupIds = await repo.groupIdsOf(tx, current.id);
      return this.profiles.kindInTx(tx, current.clubId, groupIds, data.profileKind);
    }
    if (
      current.profileKind !== null &&
      data.profileKind === undefined &&
      (data.kind ?? current.kind) === current.kind &&
      (!data.kindLabel || data.kindLabel === current.kindLabel)
    ) {
      return {};
    }
    const kind = data.kind ?? current.kind;
    // The label belongs to `other` activities only (P1.6b).
    const kept = current.profileKind === null ? current.kindLabel : null;
    return {
      kind,
      profileKind: null,
      kindLabel: kind !== "other" ? null : "kindLabel" in data ? (data.kindLabel ?? null) : kept,
    };
  }

  private async changedSeriesKind(
    tx: Tx,
    current: repo.SeriesRow,
    data: Pick<UpdateSeriesInput, "kind" | "profileKind">,
  ): Promise<Partial<repo.SeriesRow>> {
    if (data.profileKind) {
      if (data.profileKind === current.profileKind) return {};
      const groupIds = repo.leading(await repo.seriesGroups(tx, current.id)).map((g) => g.groupId);
      return this.profiles.kindInTx(tx, current.clubId, groupIds, data.profileKind);
    }
    if (data.profileKind === undefined && (data.kind ?? current.kind) === current.kind) return {};
    return { kind: data.kind ?? current.kind, profileKind: null, kindLabel: null };
  }

  /** The new column values of a series from an update (validated). */
  private async seriesValues(
    tx: Tx,
    clubId: string,
    current: repo.SeriesRow,
    data: Omit<UpdateSeriesInput, "from">,
  ): Promise<Partial<repo.SeriesRow>> {
    const values: Partial<repo.SeriesRow> = {
      ...(await this.changedSeriesKind(tx, current, data)),
      ...(data.title === undefined ? {} : { title: data.title }),
      ...(data.notes === undefined ? {} : { notes: data.notes ?? null }),
      ...(data.leaderNotes === undefined ? {} : { leaderNotes: data.leaderNotes ?? null }),
      ...(data.slots === undefined ? {} : { slots: keepSpaces(current.slots, data.slots) }),
      ...(data.rule === undefined
        ? {}
        : {
            rule: { ...data.rule, interval: data.rule.interval ?? 1 },
            ...(data.rule.freq === "weekly" ? {} : { slots: [] }),
          }),
      ...(data.endsOn === undefined ? {} : { endsOn: data.endsOn }),
      ...(data.requestLead === undefined ? {} : { requestLead: data.requestLead ?? null }),
      ...(data.transportMode === undefined ? {} : { transportMode: data.transportMode ?? null }),
      ...(data.skipDates === undefined ? {} : { skipDates: [...new Set(data.skipDates)].sort() }),
      ...(data.skipPublicHolidays === undefined
        ? {}
        : { skipPublicHolidays: data.skipPublicHolidays }),
      ...(data.responseMode === undefined ? {} : { responseMode: data.responseMode }),
      ...(data.respondByMinutes === undefined
        ? {}
        : { respondByMinutes: data.respondByMinutes ?? null }),
    };
    if (data.locationId !== undefined || data.locationText !== undefined) {
      const locationId = data.locationId ?? null;
      if (locationId && locationId !== current.locationId) {
        await this.requireLocation(tx, clubId, locationId);
      }
      values.locationId = locationId;
      values.locationText = locationId ? null : (data.locationText ?? null);
      values.spaceId = spaceAfter(current, { ...data, locationId });
    } else if (data.spaceId !== undefined) {
      values.spaceId = current.locationId ? data.spaceId : null;
    }
    if (data.slots !== undefined) await this.requireSlotLocations(tx, clubId, data.slots);
    if (data.slots !== undefined || data.spaceId !== undefined) {
      await this.hooks.checkSpacesInTx(tx, clubId, [
        { ...current, ...values },
        ...(values.slots ?? []),
      ]);
    }
    return values;
  }

  /**
   * Makes the series' sessions on or after `from` follow its rules (the
   * diff described on updateSeries), and rewrites their calendar entries.
   */
  private async applyRules(
    tx: Tx,
    club: { country: string; timeZone: string },
    series: repo.SeriesRow,
    ofGroups: readonly repo.ActivityGroup[],
    from: string,
    options: {
      holds?: Holds | undefined;
      /** The daily job: only sessions that are new. */
      extension?: boolean;
      /** A cancelled session that the caller has just restored. */
      restored?: string | undefined;
    } = {},
  ): Promise<{ created: number; updated: number; removed: number }> {
    // Sessions exist to the horizon (P1.14); later ones are made by the daily extension.
    const until = this.horizon(
      club,
      series.endsOn,
      series.endsOn === null ? series.materializedUntil : null,
    );
    const { sessions } = this.expand(club, series, from, until);
    const wanted = sessions.filter((s) => s.date >= from);
    const existing = await repo.seriesSessions(tx, series.id, from);
    const detachedDates = new Set(existing.filter((a) => a.detached).map((a) => a.occurrenceOn));
    const byDate = new Map(existing.filter((a) => !a.detached).map((a) => [a.occurrenceOn!, a]));
    const updates: Parameters<typeof repo.updateSessions>[1][number][] = [];
    const inserts: typeof wanted = [];
    // Sessions whose time or place is another now: what is booked follows (P3.15).
    const moved: repo.ActivityRow[] = [];
    for (const session of wanted) {
      if (detachedDates.has(session.date)) continue;
      const row = byDate.get(session.date);
      byDate.delete(session.date);
      if (!row) {
        inserts.push(session);
        continue;
      }
      const next = {
        id: row.id,
        startsAt: session.startsAt,
        endsAt: session.endsAt,
        kind: series.kind,
        kindLabel: series.kindLabel,
        profileKind: series.profileKind,
        title: series.title,
        notes: series.notes,
        leaderNotes: series.leaderNotes,
        ...placeOf(series, session.date),
        responseMode: series.responseMode,
        respondBy: respondByOf(series, session.startsAt),
        requestLead: series.requestLead,
        requestAt: requestAt(series.requestLead, session.startsAt, club.timeZone),
        transportMode: series.transportMode,
      };
      const shown =
        row.startsAt.getTime() !== next.startsAt.getTime() ||
        row.endsAt.getTime() !== next.endsAt.getTime() ||
        row.kind !== next.kind ||
        row.kindLabel !== next.kindLabel ||
        row.profileKind !== next.profileKind ||
        row.title !== next.title ||
        row.notes !== next.notes ||
        row.locationId !== next.locationId ||
        row.locationText !== next.locationText;
      const spaced = row.spaceId !== next.spaceId;
      if (
        spaced ||
        row.startsAt.getTime() !== next.startsAt.getTime() ||
        row.endsAt.getTime() !== next.endsAt.getTime() ||
        row.locationId !== next.locationId ||
        row.id === options.restored
      ) {
        moved.push({ ...row, ...next });
      }
      const answers =
        row.responseMode !== next.responseMode ||
        row.respondBy?.getTime() !== next.respondBy?.getTime() ||
        row.requestAt?.getTime() !== next.requestAt?.getTime() ||
        JSON.stringify(row.requestLead) !== JSON.stringify(next.requestLead);
      if (
        shown ||
        spaced ||
        answers ||
        row.leaderNotes !== next.leaderNotes ||
        row.transportMode !== next.transportMode
      ) {
        updates.push({ ...next, bump: shown });
      }
    }
    // Sessions no longer in the pattern: deleted, unless someone answered (or
    // attendance was taken); those are cancelled so the answers stay (ADR 0035).
    const dropped = [...byDate.values()];
    const kept = await records.withRecords(
      tx,
      dropped.map((a) => a.id),
    );
    const removed = dropped.filter((a) => !kept.has(a.id)).map((a) => a.id);
    const cancelled = dropped.filter((a) => kept.has(a.id) && a.status !== "cancelled");
    await this.hooks.removedInTx(tx, series.clubId, removed);
    await repo.deleteActivities(tx, removed);
    await repo.updateSessions(tx, updates);
    for (const a of cancelled) {
      await repo.updateActivity(tx, a.id, {
        status: "cancelled",
        sequence: a.sequence + 1,
        changedAt: this.now(),
      });
    }
    const created = await this.insertSessions(tx, club, series, ofGroups, inserts);
    if (until !== series.materializedUntil) {
      await repo.updateSeries(tx, series.id, { materializedUntil: until });
    }
    await repo.syncScheduleEntries(tx, {
      activityIds: [
        ...updates.map((u) => u.id),
        ...cancelled.map((a) => a.id),
        ...created.map((a) => a.id),
      ],
    });
    await this.hooks.changedInTx(tx, {
      clubId: series.clubId,
      activities: [
        ...cancelled.map((a) => ({ ...a, status: "cancelled" as const })),
        ...moved,
        ...created,
      ],
      groupOf: () => ofGroups[0]!.groupId,
      holds: options.holds ?? NOBODY,
      extension: options.extension ?? false,
    });
    for (const a of cancelled) await this.publish(tx, series.clubId, a.id, "cancelled");
    return {
      created: created.length,
      updated: updates.length,
      removed: removed.length + cancelled.length,
    };
  }

  /** Inserts sessions of a series with its groups and calendar entries. */
  private async insertSessions(
    tx: Tx,
    club: { timeZone: string },
    series: repo.SeriesRow,
    ofGroups: readonly repo.ActivityGroup[],
    sessions: readonly { date: string; startsAt: Date; endsAt: Date }[],
    sessionId?: (date: string) => string,
  ): Promise<repo.ActivityRow[]> {
    const rows = await repo.insertActivities(
      tx,
      sessions.map((s) => ({
        id: sessionId?.(s.date) ?? uuidv7(),
        clubId: series.clubId,
        seriesId: series.id,
        occurrenceOn: s.date,
        kind: series.kind,
        kindLabel: series.kindLabel,
        profileKind: series.profileKind,
        title: series.title,
        notes: series.notes,
        leaderNotes: series.leaderNotes,
        ...placeOf(series, s.date),
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        responseMode: series.responseMode,
        respondBy: respondByOf(series, s.startsAt),
        requestLead: series.requestLead,
        requestAt: requestAt(series.requestLead, s.startsAt, club.timeZone),
        transportMode: series.transportMode,
        inviteesOnly: series.inviteesOnly,
        callupFollowsGroups: series.callupFollowsGroups,
        createdByPersonId: series.createdByPersonId,
      })),
    );
    const ids = rows.map((r) => r.id);
    await repo.insertActivityGroups(tx, series.clubId, ids, ofGroups);
    // The series' call-up (P2.10): new sessions get its list, silently.
    if (series.inviteesOnly) {
      await records.lockCallUps(
        tx,
        ofGroups.map((g) => g.groupId),
      );
      await repo.callUpNewSessions(tx, series.clubId, series.id, ids);
    }
    await repo.syncScheduleEntries(tx, { activityIds: ids });
    return rows;
  }

  /** Tells the hooks that these activities have another time, place or status. */
  private async placesChanged(
    tx: Tx,
    clubId: string,
    rows: readonly repo.ActivityRow[],
    holds: Holds = NOBODY,
  ): Promise<PlaceBookings> {
    const groupOf = await repo.firstGroups(
      tx,
      rows.flatMap((a) => (a.locationId && a.status === "scheduled" ? [a.id] : [])),
    );
    return this.hooks.changedInTx(tx, {
      clubId,
      activities: rows,
      groupOf: (id) => groupOf.get(id)!,
      holds,
    });
  }

  /** An activity after a change; `places` null: its place is as it was. */
  private async savedView(
    tx: Tx,
    clubId: string,
    activity: repo.ActivityRow,
    places: PlaceBookings | null,
  ): Promise<ActivityView> {
    const [view] = await this.views(tx, clubId, [activity]);
    const lastDay = lastDayOf(view!.groups);
    if (lastDay && endsAfter(activity.endsAt, lastDay, view!.timeZone)) {
      throw new DomainError("occasion_after_last_day");
    }
    return {
      ...view!,
      placeBooking: places
        ? (places.get(activity.id) ?? null)
        : await this.hooks.placeInTx(tx, activity),
    };
  }

  private async recordSplit(
    tx: Tx,
    clubId: string,
    seriesId: string,
    successorId: string,
  ): Promise<void> {
    await audit.record(tx, {
      action: "activity.series.split",
      resourceType: "activity_series",
      resourceId: seriesId,
    });
    await outbox.publish(tx, "activity_series.changed", { clubId, seriesId, change: "split" });
    if (successorId !== seriesId) {
      await outbox.publish(tx, "activity_series.changed", {
        clubId,
        seriesId: successorId,
        change: "created",
      });
    }
  }

  private async publish(
    tx: Tx,
    clubId: string,
    activityId: string,
    change: "created" | "updated" | "cancelled" | "restored" | "deleted",
  ): Promise<void> {
    await outbox.publish(tx, "activity.changed", { clubId, activityId, change });
  }

  /**
   * The groups of a new activity or series, and whom each brings (ADR 0101
   * decision 7). A section's is for everybody it reaches, for some of the
   * groups below it, or for its own members; a joint one between other groups
   * for the members of each. A group for one occasion brings the groups in
   * it (decision 11), alone and never some of them; after its last day
   * nothing new is planned (decision 13).
   */
  private async groupsFor(
    tx: Tx,
    clubId: string,
    groupId: string,
    data: { groupIds: readonly string[]; reach?: SectionReach | undefined },
    options: SaveOptions = {},
  ): Promise<repo.ActivityGroup[]> {
    const others = [...new Set(data.groupIds)].filter((id) => id !== groupId);
    const found = await this.requireGroups(tx, clubId, [groupId, ...others]);
    const own = [groupId, ...others].map((id) => ({ groupId: id, reach: "own" as const }));
    const occasion = found.find((g) => g.kind === "occasion");
    if (occasion) {
      if (occasion.id !== groupId || others.length > 0 || data.reach) {
        throw new DomainError("not_for_group_kind");
      }
      const { timeZone } = await this.clubs.getClubInTx(tx, clubId);
      if (localDate(this.now(), timeZone) > occasion.lastDay!) {
        throw new DomainError("occasion_ended");
      }
      const brought = await repo.occasionGroups(tx, groupId);
      return [
        { groupId, reach: "all" },
        ...brought.flatMap((g) => (g.direct ? [{ groupId: g.id, reach: "chosen" as const }] : [])),
      ];
    }
    if (options.forEvent) return own;
    if (found.find((g) => g.id === groupId)!.kind !== "section") {
      if (data.reach || found.some((g) => GROUP_KINDS_WITH_REACH.includes(g.kind))) {
        throw new DomainError("not_for_group_kind");
      }
      return own;
    }
    const reach = data.reach ?? (others.length > 0 ? "chosen" : "all");
    if ((reach === "chosen") !== others.length > 0)
      throw new DomainError("section_groups_required");
    if (reach !== "chosen") return [{ groupId, reach }];
    const above = await repo.groupsAbove(tx, others);
    if (others.some((id) => !above.get(id)!.has(groupId))) {
      throw new DomainError("group_not_in_section");
    }
    // A group below another chosen one comes with it.
    const chosen = others.filter((id) => !others.some((o) => above.get(id)!.has(o)));
    return [
      { groupId, reach: "lead" },
      ...chosen.map((id) => ({ groupId: id, reach: "chosen" as const })),
    ];
  }

  /** Groups of the club that are not archived (else not_found / group_archived). */
  private async requireGroups(
    tx: Tx,
    clubId: string,
    groupIds: readonly string[],
  ): Promise<Awaited<ReturnType<typeof repo.clubGroups>>> {
    const found = await repo.clubGroups(tx, clubId, groupIds);
    if (found.length !== groupIds.length) throw new DomainError("not_found");
    if (found.some((g) => g.archived)) throw new DomainError("group_archived");
    return found;
  }

  /** The weekdays' own places (P2.7d) are the club's live places. */
  private async requireSlotLocations(
    tx: Tx,
    clubId: string,
    slots: readonly SeriesSlot[] | undefined,
  ): Promise<void> {
    const ids = new Set((slots ?? []).flatMap((s) => (s.locationId ? [s.locationId] : [])));
    for (const id of ids) await this.requireLocation(tx, clubId, id);
  }

  private async requireLocation(tx: Tx, clubId: string, locationId: string): Promise<void> {
    const [location] = await repo.findLocations(tx, [locationId]);
    if (location?.clubId !== clubId) throw new DomainError("not_found");
    if (location.archivedAt) throw new DomainError("location_archived");
  }

  private async page(
    tx: Tx,
    clubId: string,
    rows: repo.ActivityRow[],
    limit: number,
  ): Promise<{ items: ActivityView[]; nextCursor: string | null }> {
    const items = await this.views(tx, clubId, rows.slice(0, limit));
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.activity.id : null };
  }

  private async views(
    tx: Tx,
    clubId: string,
    rows: readonly repo.ActivityRow[],
  ): Promise<ActivityView[]> {
    if (rows.length === 0) return [];
    const club = await this.clubs.getClubInTx(tx, clubId);
    const groups = await repo.groupsOfActivities(
      tx,
      rows.map((r) => r.id),
    );
    const locations = new Map(
      (
        await repo.findLocations(tx, [
          ...new Set(rows.flatMap((r) => (r.locationId ? [r.locationId] : []))),
        ])
      ).map((l) => [l.id, l]),
    );
    return rows.map((activity) => ({
      activity,
      groups: groups.get(activity.id) ?? [],
      location: activity.locationId ? (locations.get(activity.locationId) ?? null) : null,
      timeZone: club.timeZone,
    }));
  }

  /** A series after a change: one of a group for one occasion ends by its last day. */
  private async savedSeries(tx: Tx, series: repo.SeriesRow): Promise<SeriesView> {
    const view = await this.seriesView(tx, series);
    const lastDay = lastDayOf(view.groups);
    if (lastDay && (series.endsOn === null || series.endsOn > lastDay)) {
      throw new DomainError("occasion_after_last_day");
    }
    return view;
  }

  private async seriesView(
    tx: Tx,
    series: repo.SeriesRow,
    options: { places?: boolean } = { places: true },
  ): Promise<SeriesView> {
    const club = await this.clubs.getClubInTx(tx, series.clubId);
    const ofGroups = await repo.seriesGroups(tx, series.id);
    const reach = new Map(ofGroups.map((g) => [g.groupId, g.reach]));
    const groups = await repo.clubGroups(
      tx,
      series.clubId,
      ofGroups.map((g) => g.groupId),
    );
    const [location] = series.locationId ? await repo.findLocations(tx, [series.locationId]) : [];
    return {
      series,
      groups: groups
        .map((g) => ({
          id: g.id,
          name: g.name,
          kind: g.kind,
          reach: reach.get(g.id)!,
          lastDay: g.lastDay,
        }))
        // As an activity's: the section that leads it for some of its groups first.
        .sort(
          (a, b) =>
            Number(a.reach === "chosen") - Number(b.reach === "chosen") ||
            a.name.localeCompare(b.name),
        ),
      location: location ?? null,
      timeZone: club.timeZone,
      sessions: await repo.countSeriesSessions(tx, series.id),
      ...(options.places
        ? {
            placeBooking: await this.hooks.placesInTx(
              tx,
              series.clubId,
              repo.comingPlaces({ seriesId: series.id }, this.now()),
            ),
          }
        : {}),
    };
  }
}

/** The last day of the group for one occasion that leads this, if one does (ADR 0101). */
const lastDayOf = (ofGroups: readonly repo.GroupOfActivity[]): string | null =>
  repo.leading(ofGroups).find((g) => g.lastDay)?.lastDay ?? null;

/** A session's deadline from its series' minutes before the start. */
function respondByOf(series: { respondByMinutes: number | null }, startsAt: Date): Date | null {
  return series.respondByMinutes === null
    ? null
    : new Date(startsAt.getTime() - series.respondByMinutes * 60_000);
}

/** A query range as dates: `to` after `from`, at most CALENDAR_MAX_DAYS. */
function checkedRange(query: { from: string; to: string }): { from: Date; to: Date } {
  const from = new Date(query.from);
  const to = new Date(query.to);
  if (to.getTime() <= from.getTime()) throw new DomainError("invalid_input");
  if (to.getTime() - from.getTime() > CALENDAR_MAX_DAYS * DAY_MS) {
    throw new DomainError("range_too_long");
  }
  return { from, to };
}

/**
 * The space after a change that names the place (P3.15): the one given; left
 * out, as an app does that does not know spaces, it stays with its place.
 */
function spaceAfter(
  current: { locationId: string | null; spaceId: string | null },
  data: { locationId: string | null; spaceId?: string | null | undefined },
): string | null {
  if (data.locationId === null) return null;
  if (data.spaceId !== undefined) return data.spaceId;
  return data.locationId === current.locationId ? current.spaceId : null;
}

/** The same for a series' weekdays: a slot that keeps its weekday and place keeps its space. */
function keepSpaces(current: readonly SeriesSlot[], slots: readonly SeriesSlot[]): SeriesSlot[] {
  return slots.map((slot) => {
    if (!slot.locationId || slot.spaceId !== undefined) return slot;
    const before = current.find(
      (s) => s.weekday === slot.weekday && s.locationId === slot.locationId,
    );
    return before?.spaceId ? { ...slot, spaceId: before.spaceId } : slot;
  });
}

/**
 * A session's place (P2.7d): its weekday's own place when the slot has one,
 * else the series'.
 */
function placeOf(
  series: {
    locationId: string | null;
    locationText: string | null;
    spaceId: string | null;
    slots: readonly SeriesSlot[];
  },
  date: string,
): { locationId: string | null; locationText: string | null; spaceId: string | null } {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
  const slot = series.slots.find((s) => s.weekday === weekday && (s.locationId || s.locationText));
  if (slot)
    return {
      locationId: slot.locationId ?? null,
      locationText: slot.locationId ? null : (slot.locationText ?? null),
      spaceId: slot.locationId ? (slot.spaceId ?? null) : null,
    };
  return {
    locationId: series.locationId,
    locationText: series.locationText,
    spaceId: series.spaceId,
  };
}
