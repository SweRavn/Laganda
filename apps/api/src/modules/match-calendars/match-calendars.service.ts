// SPDX-License-Identifier: AGPL-3.0-only
// A team's matches from the calendar link of the federation's system (P3.43
// part A, ADR 0105).
//
// - A leader pastes the link, sees what it holds and says yes. Until then
//   nothing is stored: the address goes back sealed, in a token that only
//   that leader can use for that team, for half an hour.
// - The address is fetched outside every transaction, through safeFetch, and
//   lives sealed in a row of the system's. It is never in an answer or a log.
// - The matches are ordinary activities, made and changed through the
//   activities service: the same notices, answers, car pools and booked places
//   as when a leader moves one. The calendar decides the time, the place and
//   the opponent (the hook below refuses others' changes); it writes only what
//   changed in the calendar since the last time, so what the leaders write
//   stays.
// - What has begun is left alone. A match that is gone is never cancelled by
//   itself, and a calendar that is empty or cannot be read changes nothing.

import {
  audit,
  type Database,
  isForeignKeyViolation,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import type { ReadCalendar } from "@laganda/server-kit/calendar-reader";
import {
  calendarAddress,
  calendarAddressProblem,
  type ClubMatchCalendarPage,
  type ConnectMatchCalendarInput,
  ConnectMatchCalendarSchema,
  type DecideMatchEntryInput,
  DecideMatchEntrySchema,
  GROUP_KINDS_WITH_REACH,
  localDate,
  localTime,
  MATCH_CALENDAR_LIMITS,
  type MatchCalendar,
  type MatchCalendarEntry,
  type MatchCalendarList,
  type MatchCalendarPreview,
  type MatchLeftReason,
  matchSystemName,
  type OwnMatch as OwnMatchView,
  playsMatches,
  type PreviewMatchCalendarInput,
  PreviewMatchCalendarSchema,
  type UpdateActivityInput,
  uuidv7,
  zonedTime,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError, isDomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type {
  ActingInClub,
  ActivitiesService,
  ActivityHook,
  ActivityRow,
  Holds,
  MatchCalendarLink,
} from "../activities/index.ts";
import type { ActivityProfilesService } from "../activity-profiles/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import { type CalendarFetch, fetchCalendar, type FetchedCalendar } from "./calendar-fetch.ts";
import * as repo from "./match-calendars.repository.ts";
import {
  guessTeam,
  homeAwayOf,
  type KnownPlace,
  opponentOf,
  type OwnMatch,
  placeAmong,
  sameMatches,
  sides,
  type TeamMatch,
  teamMatch,
  teamNames,
  titleOf,
} from "./team-matches.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const CHECK_EVERY_MS = 3 * HOUR_MS;
/** On the day before a match, and on its day. */
const CHECK_SOON_MS = HOUR_MS;
/** Addresses read in one pass; the next one, a quarter of an hour later, takes the rest. */
export const SOURCES_PER_PASS = 100;
const AT_ONCE = 5;
const LEASE_MS = 30 * 60_000;
const TOKEN_MS = 30 * 60_000;
/** What a preview read, kept for the yes a moment later. In memory, for that team only. */
const KEPT_MS = 5 * 60_000;
const KEPT_MAX = 50;
/** How long a move is pointed out to the leaders. */
const MOVED_SHOWN_MS = 14 * DAY_MS;
const JOB = "match_calendars:check";

/** Fields of an activity that the calendar decides (ADR 0105 decision 3). */
const DECIDED = ["kind", "startsAt", "endsAt", "allDay", "opponent", "homeAway"];
const DECIDED_PLACE = ["locationId", "locationText"];

const NOBODY: Holds = () => false;
const addressAad = (sourceId: string) => `match_calendar_sources.address:${sourceId}`;
const tokenAad = (groupId: string, personId: string) =>
  `match_calendar.preview:${groupId}:${personId}`;

const sameTime = (a: Date | null, b: Date | null) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

const ownView = (m: OwnMatch): OwnMatchView => ({
  id: m.id,
  title: m.title,
  startsAt: m.startsAt.toISOString(),
});

export interface CheckSummary {
  sources: number;
  failed: number;
  added: number;
  changed: number;
}

/** What one check of one team's link did. */
interface Applied {
  outcome: "applied" | "stale" | "gone" | "empty";
  added: number;
  changed: number;
}

export interface MatchCalendarsDeps {
  activities: ActivitiesService;
  clubs: ClubsService;
  profiles: ActivityProfilesService;
  encryption: FieldEncryption;
  fetch: CalendarFetch;
  now?: () => Date;
  log?: (fields: Record<string, string | number>, message: string) => void;
}

export class MatchCalendarsService {
  private readonly db: Database;
  private readonly d: MatchCalendarsDeps;
  private readonly kept = new Map<string, { until: number; read: FetchedCalendar }>();

  constructor(db: Database, deps: MatchCalendarsDeps) {
    this.db = db;
    this.d = deps;
    deps.activities.hooks.register(new CalendarDecides());
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  // --- A leader looks, and says yes --------------------------------------------------------

  async preview(
    context: TenantContext,
    groupId: string,
    input: PreviewMatchCalendarInput,
  ): Promise<MatchCalendarPreview> {
    const data = parseInput(PreviewMatchCalendarSchema, input);
    const personId = actorPersonId(context);
    let address: string;
    if (data.token === undefined) {
      const problem = calendarAddressProblem(data.address!);
      if (problem) {
        throw new DomainError(
          problem === "not_https" ? "match_calendar_not_https" : "match_calendar_invalid",
        );
      }
      address = normalised(data.address!);
    } else address = await this.openToken(context, groupId, personId, data.token);
    const read = await this.read(groupId, address);

    return this.db.withTenant(context, async (tx) => {
      const { timeZone } = await this.d.clubs.getClubInTx(tx, context.clubId);
      await this.requireTeam(tx, context.clubId, groupId);
      await this.requireOffered(tx, context.clubId, groupId);
      const calendar = read.entries(timeZone);
      const team = data.teamName ?? guessTeam(calendar.entries);
      const names = teamNames(calendar.entries).slice(0, 20);
      const plan =
        team === null
          ? { matches: [], left: [] }
          : await this.plan(tx, context.clubId, groupId, null, calendar, team, timeZone);
      const host = new URL(address).hostname;
      const now = this.now();
      return {
        token: await this.d.encryption.encrypt(
          tx,
          context.clubId,
          JSON.stringify({ a: address, u: now.getTime() + TOKEN_MS }),
          tokenAad(groupId, personId),
        ),
        timeZone,
        host,
        name: matchSystemName(host),
        teamName: team,
        teamNames: names,
        matches: plan.matches.map(({ match, place, own }) => ({
          key: match.key,
          home: match.home,
          away: match.away,
          homeAway: homeAwayOf(match, team!),
          startsAt: match.startsAt.toISOString(),
          endsAt: match.endsAt.toISOString(),
          place: match.place,
          locationName: place?.name ?? null,
          existing: own ? ownView(own) : null,
        })),
        left: plan.left,
      };
    });
  }

  /** The yes: the link is kept, and its coming matches become the team's. */
  async connect(
    context: TenantContext,
    groupId: string,
    input: ConnectMatchCalendarInput,
    options: { holds?: Holds } = {},
  ): Promise<MatchCalendar> {
    const data = parseInput(ConnectMatchCalendarSchema, input);
    const personId = actorPersonId(context);
    const address = await this.openToken(context, groupId, personId, data.token);
    const read = await this.read(groupId, address);
    const now = this.now();
    const sourceId = await this.db.withSystem("match_calendars:connect", {}, async (tx) => {
      const id = uuidv7();
      return repo.sourceOf(tx, this.hashOf(address), {
        id,
        sealed: await this.d.encryption.encrypt(tx, null, address, addressAad(id)),
        nextFetchAt: new Date(now.getTime() + CHECK_EVERY_MS),
      });
    });
    const calendarId = uuidv7();
    try {
      await this.db.withTenant(context, async (tx) => {
        const { clubId } = context;
        const { timeZone } = await this.d.clubs.getClubInTx(tx, clubId);
        await repo.lockGroup(tx, clubId, groupId);
        await this.requireTeam(tx, clubId, groupId);
        const existing = await this.requireOffered(tx, clubId, groupId);
        if (existing.length >= MATCH_CALENDAR_LIMITS.perGroup) {
          throw new DomainError("match_calendar_limit");
        }
        const calendar = read.entries(timeZone);
        const plan = await this.plan(tx, clubId, groupId, null, calendar, data.teamName, timeZone);
        // Nothing with that name in it, played ones counted: not this team's calendar.
        if (!calendar.entries.some((e) => teamMatch(e, data.teamName))) {
          throw new DomainError("match_calendar_empty");
        }
        const made = await repo.insertCalendar(tx, {
          id: calendarId,
          clubId,
          groupId,
          sourceId,
          host: new URL(address).hostname,
          teamName: data.teamName,
          checkedAt: read.at,
          notUnderstood: notUnderstood(calendar),
          createdBy: personId,
        });
        if (!made) throw new DomainError("match_calendar_exists");
        await audit.record(tx, {
          action: "match_calendar.connected",
          resourceType: "group",
          resourceId: groupId,
        });
        const out = new Set(data.leaveOut);
        const taken = plan.matches.filter((m) => !out.has(m.match.key));
        await this.take(tx, context, {
          calendar: { id: calendarId, groupId, teamName: data.teamName, createdBy: personId },
          matches: taken.map(({ match, own }) => ({ match, ownId: own?.id ?? null })),
          timeZone,
          holds: options.holds ?? NOBODY,
        });
        await repo.insertEntries(
          tx,
          clubId,
          calendarId,
          plan.matches
            .filter((m) => out.has(m.match.key))
            .map(({ match }) => ({
              ...match,
              state: "left_out" as const,
              waitingFor: null,
              activityId: null,
            })),
        );
      });
    } catch (error) {
      // The address was forgotten just now, with the last link to it: once more.
      if (isForeignKeyViolation(error)) throw new DomainError("match_calendar_entry_changed");
      throw error;
    }
    return this.one(context, groupId, calendarId);
  }

  // --- What a team has ----------------------------------------------------------------------

  list(context: TenantContext, groupId: string): Promise<MatchCalendarList> {
    return this.db.withTenant(context, async (tx) => {
      const { timeZone } = await this.d.clubs.getClubInTx(tx, context.clubId);
      const calendars = await repo.calendarsOfGroup(tx, context.clubId, groupId);
      return {
        timeZone,
        items: await this.views(tx, context.clubId, groupId, calendars, timeZone),
        offered: await this.offeredInTx(tx, groupId, calendars),
      };
    });
  }

  private async one(
    context: TenantContext,
    groupId: string,
    calendarId: string,
  ): Promise<MatchCalendar> {
    const { items } = await this.list(context, groupId);
    const found = items.find((c) => c.id === calendarId);
    if (!found) throw new DomainError("not_found");
    return found;
  }

  private async views(
    tx: Tx,
    clubId: string,
    groupId: string,
    calendars: readonly repo.CalendarRow[],
    timeZone: string,
  ): Promise<MatchCalendar[]> {
    const now = this.now();
    const entries = await repo.comingEntries(
      tx,
      clubId,
      calendars.map((c) => c.id),
      now,
      MATCH_CALENDAR_LIMITS.matches,
    );
    const loose = entries.filter((e) => e.state !== "linked");
    const own = await this.ownMatches(tx, groupId, loose);
    return calendars.map((c) => {
      const mine = entries.filter((e) => e.calendarId === c.id);
      const existing = sameMatches(
        mine.filter((e) => e.state !== "linked"),
        own,
        c.teamName,
        timeZone,
      );
      return {
        id: c.id,
        groupId: c.groupId,
        host: c.host,
        name: matchSystemName(c.host),
        teamName: c.teamName,
        checkedAt: c.checkedAt?.toISOString() ?? null,
        failingSince: c.failingSince?.toISOString() ?? null,
        notUnderstood: c.notUnderstood,
        entries: mine.map((e) => entryView(e, existing.get(e.key) ?? null, now)),
      };
    });
  }

  /** The team's matches that no calendar decides about, on the days of these. */
  private async ownMatches(
    tx: Tx,
    groupId: string,
    around: readonly { startsAt: Date }[],
  ): Promise<OwnMatch[]> {
    if (around.length === 0) return [];
    const times = around.map((m) => m.startsAt.getTime());
    const matches = await this.d.activities.groupMatchesInTx(tx, groupId, {
      from: new Date(Math.min(...times) - DAY_MS),
      to: new Date(Math.max(...times) + DAY_MS),
    });
    const linked = await repo.linkedAmong(
      tx,
      matches.map((m) => m.id),
    );
    const now = this.now();
    return matches.filter((m) => !linked.has(m.id) && m.startsAt > now);
  }

  /** The club's teams with a link: which, and whether they can be read. */
  clubList(
    context: TenantContext,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<ClubMatchCalendarPage> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.calendarsOfClub(tx, context.clubId, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
        now: this.now(),
      });
      const items = rows.slice(0, page.limit).map((c) => ({
        id: c.id,
        groupId: c.groupId,
        groupName: c.groupName,
        host: c.host,
        name: matchSystemName(c.host),
        checkedAt: c.checkedAt?.toISOString() ?? null,
        failingSince: c.failingSince?.toISOString() ?? null,
        coming: c.coming,
      }));
      return { items, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
    });
  }

  // --- What a leader decides -------------------------------------------------------------------

  async decide(
    context: TenantContext,
    ids: { groupId: string; calendarId: string; entryId: string },
    input: DecideMatchEntryInput,
    options: { holds?: Holds } = {},
  ): Promise<MatchCalendar> {
    const decision = parseInput(DecideMatchEntrySchema, input);
    await this.db.withTenant(context, async (tx) => {
      const calendar = await repo.lockCalendar(tx, ids.calendarId, ids.groupId);
      const entry = calendar && (await repo.lockEntry(tx, ids.calendarId, ids.entryId));
      if (!entry) throw new DomainError("not_found");
      const now = this.now();
      const changed = () => new DomainError("match_calendar_entry_changed");
      switch (decision.action) {
        case "add":
        case "link": {
          if (entry.state === "linked" || entry.startsAt <= now) throw changed();
          const { timeZone } = await this.d.clubs.getClubInTx(tx, context.clubId);
          await this.requireTeam(tx, context.clubId, ids.groupId);
          const ownId = decision.action === "link" ? decision.activityId : null;
          if (ownId) {
            const own = await this.ownMatches(tx, ids.groupId, [entry]);
            const chosen = own.find((m) => m.id === ownId);
            if (
              !chosen ||
              localDate(chosen.startsAt, timeZone) !== localDate(entry.startsAt, timeZone)
            ) {
              throw changed();
            }
          }
          await repo.deleteEntries(tx, [entry.id]);
          await this.take(tx, context, {
            calendar,
            matches: [{ match: entry, ownId }],
            timeZone,
            holds: options.holds ?? NOBODY,
          });
          return;
        }
        case "leave_out": {
          if (entry.state === "left_out") return;
          await repo.saveEntry(tx, {
            ...entry,
            state: "left_out",
            waitingFor: null,
            activityId: null,
            missingSince: null,
            keptAt: null,
          });
          if (entry.activityId) await this.unlinked(tx, [entry.activityId]);
          return;
        }
        case "keep":
        case "cancel": {
          if (entry.state !== "linked" || !entry.missingSince) throw changed();
          if (entry.keptAt === null) await repo.saveEntry(tx, { ...entry, keptAt: now });
          if (decision.action === "cancel") {
            await this.d.activities.cancelActivitiesInTx(tx, context, [entry.activityId!], null);
          }
          return;
        }
      }
    });
    return this.one(context, ids.groupId, ids.calendarId);
  }

  /**
   * Takes the link away. The coming matches stay as the team's own, or go:
   * those that somebody has answered are cancelled, as when a leader does it.
   */
  disconnect(
    context: TenantContext,
    ids: { groupId: string; calendarId: string },
    matches: "keep" | "remove",
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const calendar = await repo.lockCalendar(tx, ids.calendarId, ids.groupId);
      if (!calendar) throw new DomainError("not_found");
      const linked = (await repo.entriesOf(tx, context.clubId, calendar.id)).flatMap((e) =>
        e.activityId ? [e.activityId] : [],
      );
      // The entries go with it, so that the activities are free.
      await repo.deleteCalendar(tx, calendar.id);
      await audit.record(tx, {
        action: "match_calendar.disconnected",
        resourceType: "group",
        resourceId: ids.groupId,
      });
      if (matches === "keep") {
        await this.unlinked(tx, linked);
        return;
      }
      const now = this.now();
      const coming = (await this.d.activities.activitiesInTx(tx, linked)).filter(
        (a) => a.startsAt > now && a.status === "scheduled",
      );
      const recorded = await this.d.activities.recordedInTx(
        tx,
        coming.map((a) => a.id),
      );
      await this.d.activities.cancelActivitiesInTx(tx, context, [...recorded], null);
      await this.d.activities.deleteProgrammeActivitiesInTx(
        tx,
        context,
        coming.filter((a) => !recorded.has(a.id)).map((a) => a.id),
      );
    });
  }

  private unlinked(tx: Tx, activityIds: readonly string[]): Promise<void> {
    return activityIds.length === 0
      ? Promise.resolve()
      : audit.recordMany(
          tx,
          activityIds.map((id) => ({
            action: "match_calendar.match.unlinked",
            resourceType: "activity",
            resourceId: id,
          })),
        );
  }

  // --- Checking ------------------------------------------------------------------------------

  /** A leader wants to know now. Not more often than every five minutes. */
  async checkNow(
    context: TenantContext,
    ids: { groupId: string; calendarId: string },
  ): Promise<MatchCalendar> {
    const now = this.now();
    // Noted before the fetch, so that two taps make one.
    await this.db.withTenant(context, async (tx) => {
      const calendar = await repo.lockCalendar(tx, ids.calendarId, ids.groupId);
      if (!calendar) throw new DomainError("not_found");
      const wait = MATCH_CALENDAR_LIMITS.askAgainMinutes * 60_000;
      const since = calendar.askedAt ? now.getTime() - calendar.askedAt.getTime() : wait;
      if (since < wait) {
        throw new DomainError("match_calendar_asked_recently", {
          retryAfter: Math.ceil((wait - since) / 1000),
        });
      }
      await repo.asked(tx, calendar.id, now);
    });
    const address = await this.db.withSystem(JOB, {}, async (tx) => {
      const source = await repo.sourceOfCalendar(tx, ids.calendarId);
      return source && this.d.encryption.decrypt(tx, source.sealed, addressAad(source.id));
    });
    if (!address) throw new DomainError("not_found");
    const read = await fetchCalendar(this.d.fetch, address, { at: now });
    if (read.kind === "failed") {
      await this.db.withSystem(JOB, { clubId: context.clubId }, (tx) =>
        this.failed(tx, { calendarId: ids.calendarId }, read.detail),
      );
      throw new DomainError(read.code);
    }
    if (read.kind === "read") {
      const applied = await this.applyTo(
        { id: ids.calendarId, clubId: context.clubId },
        read,
        actorPersonId(context),
      );
      if (applied.outcome === "empty") throw new DomainError("match_calendar_empty");
    }
    return this.one(context, ids.groupId, ids.calendarId);
  }

  /** One pass of the job: the addresses that are due, each read once for all its teams. */
  async checkDue(): Promise<CheckSummary> {
    const now = this.now();
    const sources = await this.db.withSystem(JOB, {}, async (tx) => {
      await repo.clearUnused(tx, new Date(now.getTime() - DAY_MS));
      const due = await repo.claimDue(tx, { now, limit: SOURCES_PER_PASS, leaseMs: LEASE_MS });
      const opened: (repo.SourceRow & { address: string })[] = [];
      for (const s of due) {
        opened.push({
          ...s,
          address: await this.d.encryption.decrypt(tx, s.sealed, addressAad(s.id)),
        });
      }
      return opened;
    });
    const summary: CheckSummary = { sources: sources.length, failed: 0, added: 0, changed: 0 };
    for (let i = 0; i < sources.length; i += AT_ONCE) {
      const some = sources.slice(i, i + AT_ONCE);
      const read = await Promise.all(
        some.map((s) =>
          fetchCalendar(this.d.fetch, s.address, {
            at: this.now(),
            etag: s.etag,
            lastModified: s.lastModified,
          }),
        ),
      );
      for (const [n, source] of some.entries()) {
        // One address that goes wrong does not stop the others.
        try {
          await this.settle(source, read[n]!, summary);
        } catch (error) {
          summary.failed += 1;
          this.d.log?.(
            { sourceId: source.id, code: isDomainError(error) ? error.code : "error" },
            "match calendar not applied",
          );
        }
      }
    }
    return summary;
  }

  private async settle(
    source: repo.SourceRow,
    read: Awaited<ReturnType<typeof fetchCalendar>>,
    summary: CheckSummary,
  ): Promise<void> {
    if (read.kind === "failed") {
      summary.failed += 1;
      this.d.log?.({ sourceId: source.id, code: read.detail }, "match calendar failed");
      await this.db.withSystem(JOB, {}, async (tx) => {
        await repo.sourceFailed(tx, source.id, { at: this.now(), code: read.detail.slice(0, 40) });
        await this.failed(tx, { sourceId: source.id }, read.detail);
      });
      return;
    }
    if (read.kind === "read") {
      const teams = await this.db.withSystem(JOB, {}, (tx) => repo.followersOf(tx, source.id));
      for (const team of teams) {
        const applied = await this.applyTo(team, read, null);
        summary.added += applied.added;
        summary.changed += applied.changed;
      }
    }
    // Only now: had a team failed above, the whole calendar is asked for again.
    await this.db.withSystem(JOB, {}, async (tx) => {
      const now = this.now();
      if (read.kind === "not_modified") await repo.allChecked(tx, source.id, read.at);
      const soon = await repo.matchSoon(tx, source.id, now);
      await repo.sourceRead(tx, source.id, {
        at: now,
        nextAt: new Date(now.getTime() + (soon ? CHECK_SOON_MS : CHECK_EVERY_MS)),
        etag: read.kind === "read" ? read.etag : source.etag,
        lastModified: read.kind === "read" ? read.lastModified : source.lastModified,
      });
    });
  }

  /** Notes that a check failed; the leaders are told when it has for two days. */
  private async failed(
    tx: Tx,
    of: { sourceId: string } | { calendarId: string },
    code: string,
  ): Promise<void> {
    const at = this.now();
    const tell = await repo.calendarsFailed(tx, of, {
      at,
      code: code.slice(0, 40),
      tellBefore: new Date(at.getTime() - MATCH_CALENDAR_LIMITS.tellAfterDays * DAY_MS),
    });
    for (const { id, clubId } of tell) {
      await outbox.publish(tx, "match_calendar.failing", { clubId, calendarId: id });
    }
  }

  private async applyTo(
    team: { id: string; clubId: string },
    read: FetchedCalendar,
    byPersonId: string | null,
  ): Promise<Applied> {
    const { clubId } = team;
    await this.d.activities.hooks.beforeJob(clubId);
    return this.db.withSystem(JOB, { clubId }, (tx) => this.apply(tx, team, read, byPersonId));
  }

  /**
   * One team's link against what its calendar says now. The link is locked,
   * so of two checks at once the second finds nothing to do; and an answer
   * older than the last one that was used is not used.
   */
  private async apply(
    tx: Tx,
    team: { id: string; clubId: string },
    read: FetchedCalendar,
    byPersonId: string | null,
  ): Promise<Applied> {
    const { clubId } = team;
    const nothing = { added: 0, changed: 0 };
    const calendar = await repo.lockCalendar(tx, team.id);
    if (!calendar) return { outcome: "gone", ...nothing };
    if (calendar.checkedAt && calendar.checkedAt >= read.at)
      return { outcome: "stale", ...nothing };
    const [group] = await this.d.activities.clubGroupsInTx(tx, clubId, [calendar.groupId]);
    if (!group || group.archived) return { outcome: "gone", ...nothing };

    const now = this.now();
    const { timeZone } = await this.d.clubs.getClubInTx(tx, clubId);
    const content = read.entries(timeZone);
    const matches = content.entries.flatMap((e) => teamMatch(e, calendar.teamName) ?? []);
    const entries = await repo.entriesOf(tx, clubId, calendar.id);
    // Emptied, or the team has another name in it: that says nothing about the matches.
    if (matches.length === 0 && entries.some((e) => e.state === "linked" && e.startsAt > now)) {
      await this.failed(tx, { calendarId: calendar.id }, "empty");
      return { outcome: "empty", ...nothing };
    }

    const { pairs, fresh, gone } = paired(entries, matches);
    const news = await this.follow(tx, clubId, calendar, pairs, { now, timeZone });
    const added = await this.takeNew(tx, clubId, calendar, fresh, { now, timeZone });

    // Gone from the calendar: a coming match may be waiting for a new time.
    const missing = gone.filter((e) => e.startsAt > now && e.missingSince === null);
    const linked = missing.filter((e) => e.state === "linked");
    const cancelled = new Set(
      (
        await this.d.activities.activitiesInTx(
          tx,
          linked.map((e) => e.activityId!),
        )
      ).flatMap((a) => (a.status === "cancelled" ? [a.id] : [])),
    );
    const settled = linked.filter((e) => cancelled.has(e.activityId!)).map((e) => e.id);
    const open = linked.filter((e) => !cancelled.has(e.activityId!)).map((e) => e.id);
    await repo.markMissing(tx, settled, now, true);
    await repo.markMissing(tx, open, now, false);
    await repo.deleteEntries(
      tx,
      missing.filter((e) => e.state === "waiting").map((e) => e.id),
    );

    await repo.calendarChecked(tx, calendar.id, {
      at: read.at,
      notUnderstood: notUnderstood(content),
    });
    if (added.activityIds.length + news.changedIds.length > 0) {
      await outbox.publish(tx, "match_calendar.changed", {
        clubId,
        calendarId: calendar.id,
        addedIds: added.activityIds,
        changedIds: news.changedIds,
        byPersonId,
      });
    }
    const asks = [...news.askIds, ...added.askIds, ...open];
    if (asks.length > 0) {
      await outbox.publish(tx, "match_calendar.asked", {
        clubId,
        calendarId: calendar.id,
        entryIds: asks,
        byPersonId,
      });
    }
    return {
      outcome: "applied",
      added: added.activityIds.length,
      changed: news.changedIds.length,
    };
  }

  /** Matches known before: what the calendar has changed about them since. */
  private async follow(
    tx: Tx,
    clubId: string,
    calendar: repo.CalendarRow,
    pairs: readonly Pair[],
    at: { now: Date; timeZone: string },
  ): Promise<{ changedIds: string[]; askIds: string[] }> {
    const { now, timeZone } = at;
    const changedIds: string[] = [];
    const askIds: string[] = [];
    const differing = pairs.filter(({ entry, match }) => differs(entry, match));
    if (differing.length === 0) return { changedIds, askIds };
    const activities = new Map(
      (
        await this.d.activities.activitiesInTx(
          tx,
          differing.flatMap(({ entry }) => entry.activityId ?? []),
        )
      ).map((a) => [a.id, a]),
    );
    const places = await this.d.activities.knownPlacesInTx(tx, clubId);
    for (const { entry, match } of differing) {
      const said = { ...entry, ...match, missingSince: null, keptAt: null };
      const activity = entry.activityId ? activities.get(entry.activityId) : undefined;
      if (!activity) {
        await repo.saveEntry(tx, said);
        continue;
      }
      if (activity.startsAt <= now) {
        // Begun here: it is as it was. With a new time ahead it is another match to decide about.
        if (match.startsAt <= now) continue;
        await repo.saveEntry(tx, {
          ...said,
          state: "waiting",
          waitingFor: "begun",
          activityId: null,
        });
        await this.unlinked(tx, [activity.id]);
        askIds.push(entry.id);
        continue;
      }
      const input = changes(entry, match, activity, calendar.teamName, places, timeZone, now);
      if (Object.keys(input).length > 0) {
        await this.d.activities.updateActivityInTx(tx, { clubId }, activity.id, input, {
          fromSource: true,
        });
        if (activity.status === "scheduled") changedIds.push(activity.id);
      }
      const moved = !sameTime(entry.startsAt, match.startsAt);
      const elsewhere = entry.place !== match.place;
      await repo.saveEntry(tx, {
        ...said,
        ...(moved || elsewhere
          ? {
              movedAt: now,
              previousStartsAt: moved ? entry.startsAt : null,
              previousPlace: elsewhere ? entry.place : null,
            }
          : {}),
      });
    }
    return { changedIds, askIds };
  }

  /** Matches that the calendar did not have before: taken in, or asked about. */
  private async takeNew(
    tx: Tx,
    clubId: string,
    calendar: repo.CalendarRow,
    fresh: readonly TeamMatch[],
    at: { now: Date; timeZone: string },
  ): Promise<{ activityIds: string[]; askIds: string[] }> {
    const coming = fresh.filter((m) => m.startsAt > at.now);
    if (coming.length === 0) return { activityIds: [], askIds: [] };
    const { news, own } = await this.sorted(tx, clubId, calendar.groupId, calendar.id, coming);
    const same = sameMatches(news, own, calendar.teamName, at.timeZone);
    // Perhaps one of theirs with an odd time: any unlinked match that day is a question.
    const days = new Set(own.map((m) => localDate(m.startsAt, at.timeZone)));
    const asks = (m: TeamMatch) => same.has(m.key) || days.has(localDate(m.startsAt, at.timeZone));
    const activityIds = await this.take(
      tx,
      { clubId },
      {
        calendar,
        matches: news.filter((m) => !asks(m)).map((match) => ({ match, ownId: null })),
        timeZone: at.timeZone,
        holds: NOBODY,
      },
    );
    const waiting = await repo.insertEntries(
      tx,
      clubId,
      calendar.id,
      news.filter(asks).map((m) => ({
        ...m,
        state: "waiting" as const,
        waitingFor: "same_day" as const,
        activityId: null,
      })),
    );
    return { activityIds, askIds: [...waiting.values()] };
  }

  // --- Shared steps ------------------------------------------------------------------------------

  /** What a calendar would bring the team: its coming matches, and why the others are left. */
  private async plan(
    tx: Tx,
    clubId: string,
    groupId: string,
    calendarId: string | null,
    calendar: ReadCalendar,
    team: string,
    timeZone: string,
  ): Promise<{
    matches: { match: TeamMatch; place: KnownPlace | null; own: OwnMatch | null }[];
    left: { title: string | null; reason: MatchLeftReason }[];
  }> {
    const now = this.now();
    const left: { title: string | null; reason: MatchLeftReason }[] = calendar.skipped.map((s) => ({
      title: s.title,
      reason: s.reason,
    }));
    const coming: TeamMatch[] = [];
    for (const entry of calendar.entries) {
      const match = teamMatch(entry, team);
      if (match && entry.startsAt > now) coming.push(match);
      else {
        left.push({
          title: entry.title,
          reason: match ? "played" : sides(entry.title).length === 0 ? "no_teams" : "other_team",
        });
      }
    }
    const { news, own, already } = await this.sorted(tx, clubId, groupId, calendarId, coming);
    for (const match of already) left.push({ title: titleOf(match), reason: "already" });
    const same = sameMatches(news, own, team, timeZone);
    const places = news.length > 0 ? await this.d.activities.knownPlacesInTx(tx, clubId) : [];
    return {
      matches: news
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
        .map((match) => ({
          match,
          place: placeAmong(match, places),
          own: same.get(match.key) ?? null,
        })),
      left,
    };
  }

  /** Those the team does not have from another link, and its own unlinked matches around them. */
  private async sorted(
    tx: Tx,
    clubId: string,
    groupId: string,
    calendarId: string | null,
    coming: readonly TeamMatch[],
  ): Promise<{ news: TeamMatch[]; already: TeamMatch[]; own: OwnMatch[] }> {
    if (coming.length === 0) return { news: [], already: [], own: [] };
    const times = coming.map((m) => m.startsAt.getTime());
    const now = this.now();
    const own = (
      await this.d.activities.groupMatchesInTx(tx, groupId, {
        from: new Date(Math.min(...times) - DAY_MS),
        to: new Date(Math.max(...times) + DAY_MS),
      })
    ).filter((m) => m.startsAt > now);
    const known = await repo.knownElsewhere(tx, {
      clubId,
      groupId,
      calendarId,
      activityIds: own.map((m) => m.id),
    });
    const has = new Set(known.flatMap((k) => (k.link ? [k.key, k.link] : [k.key])));
    const isKnown = (m: TeamMatch) => has.has(m.key) || (m.link !== null && has.has(m.link));
    const linked = await repo.linkedAmong(
      tx,
      own.map((m) => m.id),
    );
    return {
      news: coming.filter((m) => !isKnown(m)),
      already: coming.filter(isKnown),
      own: own.filter((m) => !linked.has(m.id)),
    };
  }

  /**
   * Takes matches in: new activities in one go, and those the team had, which
   * get the calendar's time, place and opponent. Returns the activities' IDs.
   */
  private async take(
    tx: Tx,
    context: ActingInClub,
    what: {
      calendar: Pick<repo.CalendarRow, "id" | "groupId" | "teamName" | "createdBy">;
      matches: readonly { match: TeamMatch; ownId: string | null }[];
      timeZone: string;
      holds: Holds;
    },
  ): Promise<string[]> {
    const { calendar, matches, timeZone, holds } = what;
    if (matches.length === 0) return [];
    const { clubId } = context;
    const { groupId, teamName } = calendar;
    const places = await this.d.activities.knownPlacesInTx(tx, clubId);
    const taken = matches.map(({ match, ownId }) => ({
      match,
      ownId,
      activityId: ownId ?? uuidv7(),
    }));
    await this.d.activities.createActivitiesInTx(
      tx,
      context,
      taken
        .filter((m) => m.ownId === null)
        .map(({ match, activityId }) => ({
          id: activityId,
          groupIds: [groupId],
          kind: "match" as const,
          kindLabel: null,
          title: titleOf(match),
          notes: null,
          locationId: placeAmong(match, places)?.id ?? null,
          locationText: match.place,
          spaceId: null,
          startsAt: match.startsAt,
          endsAt: match.endsAt,
          meetAt: null,
          meetPlace: null,
          transportMode: null,
          homeAway: homeAwayOf(match, teamName),
          opponent: opponentOf(match, teamName),
          responseMode: null,
          inviteesOnly: false,
        })),
      { createdBy: calendar.createdBy, holds },
    );
    const linked = taken.filter((m) => m.ownId !== null);
    const own = new Map(
      (
        await this.d.activities.activitiesInTx(
          tx,
          linked.map((m) => m.activityId),
        )
      ).map((a) => [a.id, a]),
    );
    for (const { match, activityId } of linked) {
      const activity = own.get(activityId)!;
      const input = firstTime(match, activity, teamName, places, timeZone, this.now());
      await this.d.activities.updateActivityInTx(tx, context, activityId, input, {
        fromSource: true,
        holds,
      });
    }
    await audit.recordMany(
      tx,
      linked.map((m) => ({
        action: "match_calendar.match.linked",
        resourceType: "activity",
        resourceId: m.activityId,
      })),
    );
    await repo.insertEntries(
      tx,
      clubId,
      calendar.id,
      taken.map(({ match, activityId }) => ({
        ...plain(match),
        state: "linked" as const,
        waitingFor: null,
        activityId,
      })),
    );
    return taken.map((m) => m.activityId);
  }

  /** A team or another group with members of its own; a section's activities are planned otherwise. */
  private async requireTeam(tx: Tx, clubId: string, groupId: string): Promise<void> {
    const [group] = await this.d.activities.clubGroupsInTx(tx, clubId, [groupId]);
    if (!group) throw new DomainError("not_found");
    if (group.archived) throw new DomainError("group_archived");
    if (GROUP_KINDS_WITH_REACH.includes(group.kind)) throw new DomainError("not_for_group_kind");
  }

  /**
   * For groups that play matches, by their activity profile (ADR 0105). One
   * that has a link already may add another, which is how it is changed.
   */
  private async offeredInTx(
    tx: Tx,
    groupId: string,
    calendars: readonly repo.CalendarRow[],
  ): Promise<boolean> {
    return calendars.length > 0 || playsMatches(await this.d.profiles.forGroupInTx(tx, groupId));
  }

  /** The links the group has, when it may add one. */
  private async requireOffered(
    tx: Tx,
    clubId: string,
    groupId: string,
  ): Promise<repo.CalendarRow[]> {
    const calendars = await repo.calendarsOfGroup(tx, clubId, groupId);
    if (!(await this.offeredInTx(tx, groupId, calendars))) {
      throw new DomainError("not_for_group_kind");
    }
    return calendars;
  }

  private hashOf(address: string): string {
    return this.d.encryption.blindIndex("match_calendar.address", address);
  }

  private async openToken(
    context: TenantContext,
    groupId: string,
    personId: string,
    token: string,
  ): Promise<string> {
    let content: { a: string; u: number };
    try {
      content = JSON.parse(
        await this.db.withTenant(context, (tx) =>
          this.d.encryption.decrypt(tx, token, tokenAad(groupId, personId)),
        ),
      ) as { a: string; u: number };
    } catch {
      // Somebody else's, another team's, or no token at all: the same answer.
      throw new DomainError("match_calendar_expired");
    }
    if (content.u < this.now().getTime()) throw new DomainError("match_calendar_expired");
    return content.a;
  }

  /** The calendar as this team's leaders saw it a moment ago, or read now. */
  private async read(groupId: string, address: string): Promise<FetchedCalendar> {
    const now = this.now();
    const key = `${groupId}:${this.hashOf(address)}`;
    for (const [k, v] of this.kept) if (v.until <= now.getTime()) this.kept.delete(k);
    const kept = this.kept.get(key);
    if (kept) return kept.read;
    const read = await fetchCalendar(this.d.fetch, address, { at: now });
    if (read.kind !== "read") {
      throw new DomainError(read.kind === "failed" ? read.code : "match_calendar_unreachable");
    }
    if (this.kept.size >= KEPT_MAX) this.kept.delete(this.kept.keys().next().value!);
    this.kept.set(key, { until: now.getTime() + KEPT_MS, read });
    return read;
  }
}

/** Two ways to write the same address are one: it is fetched once. */
function normalised(address: string): string {
  const url = new URL(calendarAddress(address));
  url.hash = "";
  return url.toString();
}

const plain = (m: TeamMatch): TeamMatch => ({
  key: m.key,
  link: m.link,
  home: m.home,
  away: m.away,
  startsAt: m.startsAt,
  endsAt: m.endsAt,
  place: m.place,
  latitude: m.latitude,
  longitude: m.longitude,
});

/** Entries that a person ought to look at: not those that only lack a time yet. */
const notUnderstood = (calendar: ReadCalendar): number =>
  calendar.skipped.filter((s) => s.reason !== "no_time").length +
  calendar.entries.filter((e) => sides(e.title).length === 0).length;

interface Pair {
  entry: repo.EntryRow;
  match: TeamMatch;
}

/** The same entry by its identity; else by the match's page, if the identity is new. */
function paired(
  entries: readonly repo.EntryRow[],
  matches: readonly TeamMatch[],
): { pairs: Pair[]; fresh: TeamMatch[]; gone: repo.EntryRow[] } {
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const pairs: Pair[] = [];
  const rest: TeamMatch[] = [];
  const used = new Set<string>();
  for (const match of matches) {
    const entry = byKey.get(match.key);
    if (entry) {
      pairs.push({ entry, match });
      used.add(entry.id);
    } else rest.push(match);
  }
  const byLink = new Map(
    entries.flatMap((e) => (e.link && !used.has(e.id) ? [[e.link, e] as const] : [])),
  );
  const fresh: TeamMatch[] = [];
  for (const match of rest) {
    const entry = match.link ? byLink.get(match.link) : undefined;
    if (entry && !used.has(entry.id)) {
      pairs.push({ entry, match });
      used.add(entry.id);
    } else fresh.push(match);
  }
  return { pairs, fresh, gone: entries.filter((e) => !used.has(e.id)) };
}

const differs = (entry: repo.EntryRow, match: TeamMatch): boolean =>
  entry.missingSince !== null ||
  entry.key !== match.key ||
  entry.link !== match.link ||
  entry.home !== match.home ||
  entry.away !== match.away ||
  entry.place !== match.place ||
  entry.latitude !== match.latitude ||
  entry.longitude !== match.longitude ||
  !sameTime(entry.startsAt, match.startsAt) ||
  !sameTime(entry.endsAt, match.endsAt);

/**
 * A new time. The gathering keeps its distance to the start, and the last day
 * to answer its days before it and its hour: they are the leader's own, and
 * would be wrong with the old times. A day that has been is not set.
 */
function newTime(
  activity: Pick<ActivityRow, "startsAt" | "endsAt" | "meetAt" | "respondBy">,
  startsAt: Date,
  endsAt: Date,
  timeZone: string,
  now: Date,
): UpdateActivityInput {
  const input: UpdateActivityInput = {};
  if (!sameTime(activity.endsAt, endsAt)) input.endsAt = endsAt.toISOString();
  if (sameTime(activity.startsAt, startsAt)) return input;
  const by = startsAt.getTime() - activity.startsAt.getTime();
  input.startsAt = startsAt.toISOString();
  if (activity.meetAt) input.meetAt = new Date(activity.meetAt.getTime() + by).toISOString();
  if (activity.respondBy) {
    const day = (d: Date) => Date.parse(`${localDate(d, timeZone)}T00:00:00Z`);
    const days = day(startsAt) - day(activity.startsAt);
    const on = new Date(day(activity.respondBy) + days).toISOString().slice(0, 10);
    const moved = zonedTime(on, localTime(activity.respondBy, timeZone), timeZone);
    if (moved && moved > now && moved <= startsAt) input.respondBy = moved.toISOString();
    else if (activity.respondBy > startsAt) input.respondBy = null;
  }
  return input;
}

/** The place the calendar gives, as the activity has it. */
function placeInput(
  match: TeamMatch,
  places: readonly KnownPlace[],
): Pick<UpdateActivityInput, "locationId" | "locationText"> {
  const known = placeAmong(match, places);
  return known
    ? { locationId: known.id, locationText: null }
    : { locationId: null, locationText: match.place };
}

/** What the calendar changed since the last time, and nothing else. */
function changes(
  entry: repo.EntryRow,
  match: TeamMatch,
  activity: ActivityRow,
  team: string,
  places: readonly KnownPlace[],
  timeZone: string,
  now: Date,
): UpdateActivityInput {
  const input: UpdateActivityInput =
    sameTime(entry.startsAt, match.startsAt) && sameTime(entry.endsAt, match.endsAt)
      ? {}
      : newTime(activity, match.startsAt, match.endsAt, timeZone, now);
  const elsewhere =
    entry.place !== match.place ||
    entry.latitude !== match.latitude ||
    entry.longitude !== match.longitude;
  // It no longer says where: the place stays, and is the team's to choose.
  if (elsewhere && match.place !== null) Object.assign(input, placeInput(match, places));
  if (entry.home !== match.home || entry.away !== match.away) {
    input.opponent = opponentOf(match, team);
    input.homeAway = homeAwayOf(match, team);
    // A title that a leader has written stays.
    if (activity.title === titleOf(entry)) input.title = titleOf(match);
  }
  return input;
}

/** A match that the team had: the calendar's time and opponent, and its place if it is known. */
function firstTime(
  match: TeamMatch,
  activity: ActivityRow,
  team: string,
  places: readonly KnownPlace[],
  timeZone: string,
  now: Date,
): UpdateActivityInput {
  const known = placeAmong(match, places);
  const hasPlace = activity.locationId !== null || activity.locationText !== null;
  return {
    ...newTime(activity, match.startsAt, match.endsAt, timeZone, now),
    opponent: opponentOf(match, team),
    homeAway: homeAwayOf(match, team),
    ...(known || (match.place !== null && !hasPlace) ? placeInput(match, places) : {}),
  };
}

function entryView(e: repo.EntryRow, existing: OwnMatch | null, now: Date): MatchCalendarEntry {
  const recent = e.movedAt !== null && now.getTime() - e.movedAt.getTime() < MOVED_SHOWN_MS;
  return {
    id: e.id,
    state: e.state,
    waitingFor: e.waitingFor,
    activityId: e.activityId,
    home: e.home,
    away: e.away,
    startsAt: e.startsAt.toISOString(),
    endsAt: e.endsAt.toISOString(),
    place: e.place,
    link: e.link,
    missing: e.missingSince !== null && e.keptAt === null,
    moved: recent
      ? {
          at: e.movedAt!.toISOString(),
          fromStartsAt: e.previousStartsAt?.toISOString() ?? null,
          fromPlace: e.previousPlace,
        }
      : null,
    existing: existing ? ownView(existing) : null,
  };
}

/** What the activities ask before they are changed, shown or deleted. */
class CalendarDecides implements ActivityHook {
  async checkChangeInTx(tx: Tx, current: ActivityRow, changed: readonly string[]): Promise<void> {
    if (current.kind !== "match") return;
    const decided = changed.some((f) => DECIDED.includes(f));
    if (!decided && !changed.some((f) => DECIDED_PLACE.includes(f))) return;
    const entry = await repo.entryOfActivity(tx, current.id);
    if (entry && (decided || entry.place !== null)) throw new DomainError("match_from_calendar");
  }

  async matchCalendarInTx(tx: Tx, activity: ActivityRow): Promise<MatchCalendarLink | null> {
    const entry = await repo.entryOfActivity(tx, activity.id);
    return (
      entry && {
        name: matchSystemName(entry.host),
        link: entry.link,
        place: entry.place !== null,
        entry: { groupId: entry.groupId, calendarId: entry.calendarId, entryId: entry.id },
      }
    );
  }

  removedInTx(tx: Tx, _clubId: string, activityIds: readonly string[]): Promise<void> {
    return repo.letGo(tx, activityIds);
  }
}
