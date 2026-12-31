// SPDX-License-Identifier: AGPL-3.0-only
// Moving a match between clubs (P3.42 part D, ADR 0104 decisions 14 to 17;
// docs/dpia-moving-matches.md).
// - Everything about a request is stored with the asking club. The asked
//   team's leaders come to it from their own club, one request at a time, and
//   see their own part only.
// - One transaction at a time, and never one club's inside another's: the
//   asking team's match moves with the choice, each of the others' afterwards
//   in a job (`applyJob`), where a calendar that refuses stops nobody else.
// - A match that the federation's calendar decides about is never moved here.

import { createHash, randomBytes } from "node:crypto";

import {
  audit,
  type Database,
  isUniqueViolation,
  outbox,
  type SQL,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import {
  type ActivityPlaceBooking,
  type AnswerMatchMoveInput,
  AnswerMatchMoveSchema,
  type AnswerPublicMatchMoveInput,
  AnswerPublicMatchMoveSchema,
  type AskMatchMoveInput,
  AskMatchMoveSchema,
  type ChangeMatchMoveWordsInput,
  ChangeMatchMoveWordsSchema,
  type CheckMatchMoveTimesInput,
  CheckMatchMoveTimesSchema,
  localDate,
  MATCH_MOVE_LIMITS,
  type MATCH_MOVE_OBSTACLES,
  type MatchMoveOutcome,
  uuidv7,
  zonedTime,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError, isDomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import {
  type ActivitiesService,
  type ActivityHook,
  type ActivityRow,
  type Holds,
  movedTo,
} from "../activities/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import * as repo from "./match-moves.repository.ts";

export type { LeaderRow, MoveRow, OpponentRow } from "./match-moves.repository.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** The match in the asked team's own calendar begins about when the asking team's does. */
const SAME_MATCH_MS = 12 * HOUR_MS;
/** Somebody without an account, by a link. */
const ANYBODY = { actorKind: "anonymous" as const };

type Obstacle = (typeof MATCH_MOVE_OBSTACLES)[number];
type Span = { startsAt: Date; endsAt: Date };
type Overlapping = Awaited<ReturnType<ActivitiesService["overlappingInTx"]>>[number];

export interface TeamView {
  row: repo.TeamRow;
  club: string | null;
  name: string;
  gone: boolean;
  /** Of a team in Laganda. */
  leader: repo.LeaderRow;
  /** As somebody wrote it by the link. */
  linkAnswer: { name: string; role: string } | null;
  /** Counts for what can be chosen. */
  counts: boolean;
}
export interface MoveView {
  row: repo.MoveRow;
  /** Expired, and no job has closed it yet. */
  state: repo.MoveRow["state"];
  words: string | null;
  times: (repo.TimeRow & { agreed: boolean; inTheWay: Overlapping[] })[];
  teams: TeamView[];
}
export interface StatusView {
  timeZone: string;
  obstacle: Obstacle | null;
  applyIn: { name: string; link: string | null } | null;
  move: MoveView | null;
  /** The links just made, by question. */
  links: ReadonlyMap<string, string>;
  placeBooking?: ActivityPlaceBooking | null;
}
export interface AskedView {
  row: repo.WholeAskedRow;
  words: string | null;
  inTheWay: ReadonlyMap<string, Overlapping[]>;
  candidates: Overlapping[];
}

export interface MatchMovesDeps {
  activities: ActivitiesService;
  clubs: ClubsService;
  encryption: FieldEncryption;
  webUrl: string;
  now?: () => Date;
}

const wordsAad = (moveId: string) => `match_moves:${moveId}:words`;
const answerAad = (askId: string, field: "name" | "role") => `match_move_teams:${askId}:${field}`;
const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");
const overlaps = (a: Span, b: Span) => a.startsAt < b.endsAt && a.endsAt > b.startsAt;
const asTime = (t: { id: string; startsAt: string; endsAt: string }): repo.TimeRow => ({
  id: t.id,
  startsAt: new Date(t.startsAt),
  endsAt: new Date(t.endsAt),
});

export class MatchMovesService {
  private readonly db: Database;
  private readonly d: MatchMovesDeps;

  constructor(db: Database, deps: MatchMovesDeps) {
    this.db = db;
    this.d = deps;
    deps.activities.hooks.register(new ShowsMove());
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  /** Midnight at the club, when the day of this instant begins. */
  private dayBegins(at: Date, timeZone: string): Date {
    const day = localDate(at, timeZone);
    // Where the clocks change at midnight, the day begins an hour later.
    return zonedTime(day, "00:00", timeZone) ?? zonedTime(day, "01:00", timeZone)!;
  }

  // --- Asking ------------------------------------------------------------------------------

  /** Whether the match can be asked about, and its open request or the latest. */
  status(context: TenantContext, activityId: string): Promise<StatusView> {
    return this.db.withTenant(context, (tx) => this.statusInTx(tx, context.clubId, activityId));
  }

  private async statusInTx(
    tx: Tx,
    clubId: string,
    activityId: string,
    links: ReadonlyMap<string, string> = new Map(),
  ): Promise<StatusView> {
    const [activity] = await this.d.activities.activitiesInTx(tx, [activityId]);
    if (!activity) throw new DomainError("not_found");
    const { timeZone } = await this.d.clubs.getClubInTx(tx, clubId);
    const calendar = await this.d.activities.hooks.matchCalendarInTx(tx, activity);
    const row = await repo.latestMove(tx, clubId, activityId);
    const move = row && (await this.moveView(tx, row));
    return {
      timeZone,
      obstacle: this.obstacle(activity, timeZone, move),
      applyIn: calendar && { name: calendar.name, link: calendar.link },
      move,
      links,
    };
  }

  private obstacle(
    activity: ActivityRow,
    timeZone: string,
    move: MoveView | null,
  ): Obstacle | null {
    if (activity.kind !== "match") return "not_a_match";
    if (activity.status !== "scheduled") return "cancelled";
    if (activity.allDay) return "all_day";
    if (move && (move.state === "open" || move.state === "applying")) return "open_request";
    // Open until the day before the match at the latest: on its day it is too late.
    return this.dayBegins(activity.startsAt, timeZone) <= this.now() ? "too_late" : null;
  }

  private async moveView(tx: Tx, row: repo.MoveRow): Promise<MoveView> {
    const now = this.now();
    const running = row.state === "open" || row.state === "applying";
    const state = running && row.expiresAt <= now ? "expired" : row.state;
    const names = row.teams.some((t) => t.otherGroupId)
      ? await repo.askedTeams(tx, row.id)
      : new Map<string, never>();
    const open = (sealed: string, aad: string) => this.d.encryption.decrypt(tx, sealed, aad);
    const teams: TeamView[] = [];
    for (const team of row.teams) {
      const known = names.get(team.id);
      const linkAnswer =
        team.nameSealed && team.roleSealed
          ? {
              name: await open(team.nameSealed, answerAad(team.id, "name")),
              role: await open(team.roleSealed, answerAad(team.id, "role")),
            }
          : null;
      teams.push({
        row: team,
        club: known?.club ?? null,
        name: known?.team ?? team.linkName ?? "",
        gone: team.otherGroupId !== null && (known?.gone ?? true),
        leader: known?.leader ?? null,
        linkAnswer,
        counts: team.answeredAt !== null && (team.otherGroupId !== null || team.confirmed),
      });
    }
    const asked = teams.filter((t) => !t.row.removed);
    const can = (team: TeamView, timeId: string) =>
      team.counts && team.row.answers.some((a) => a.timeId === timeId && a.can);
    const inTheWay =
      state === "open"
        ? await this.inTheWay(tx, row.activityId, row.times)
        : row.times.map(() => []);
    return {
      row,
      state,
      words: row.wordsSealed && (await open(row.wordsSealed, wordsAad(row.id))),
      times: row.times.map((time, i) => ({
        ...time,
        agreed: asked.length > 0 && asked.every((team) => can(team, time.id)),
        inTheWay: inTheWay[i]!,
      })),
      teams,
    };
  }

  /** What the activity's own teams have at each of the times. */
  private async inTheWay(
    tx: Tx,
    activityId: string,
    times: readonly Span[],
  ): Promise<Overlapping[][]> {
    const groups = (await this.d.activities.groupsOfActivitiesInTx(tx, [activityId])).get(
      activityId,
    );
    const found = await this.d.activities.overlappingInTx(
      tx,
      (groups ?? []).map((g) => g.id),
      times,
      activityId,
    );
    return times.map((time) => found.filter((a) => overlaps(a, time)));
  }

  /** The proposed times as they would be, or why not. The match keeps its length. */
  private proposed(
    activity: ActivityRow,
    times: readonly { startsAt: string; endsAt?: string | undefined }[],
  ): Span[] {
    const length = activity.endsAt.getTime() - activity.startsAt.getTime();
    const now = this.now().getTime();
    return times.map((t) => {
      const startsAt = new Date(t.startsAt);
      const endsAt = t.endsAt ? new Date(t.endsAt) : new Date(startsAt.getTime() + length);
      const same =
        startsAt.getTime() === activity.startsAt.getTime() &&
        endsAt.getTime() === activity.endsAt.getTime();
      if (
        same ||
        startsAt.getTime() <= now ||
        startsAt.getTime() > now + 366 * DAY_MS ||
        endsAt.getTime() - startsAt.getTime() > Math.max(DAY_MS, length)
      ) {
        throw new DomainError("match_move_time_invalid");
      }
      return { startsAt, endsAt };
    });
  }

  /** What is in the way in the team's own calendar at the times a leader thinks of. */
  checkTimes(
    context: TenantContext,
    activityId: string,
    input: CheckMatchMoveTimesInput,
  ): Promise<{ timeZone: string; items: (Span & { inTheWay: Overlapping[] })[] }> {
    const data = parseInput(CheckMatchMoveTimesSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const [activity] = await this.d.activities.activitiesInTx(tx, [activityId]);
      if (!activity) throw new DomainError("not_found");
      const { timeZone } = await this.d.clubs.getClubInTx(tx, context.clubId);
      const times = this.proposed(activity, data.times);
      const inTheWay = await this.inTheWay(tx, activityId, times);
      return { timeZone, items: times.map((t, i) => ({ ...t, inTheWay: inTheWay[i]! })) };
    });
  }

  /** Teams of clubs that others can find, by the start of the club's name. */
  opponents(context: TenantContext, query: string): Promise<repo.OpponentRow[]> {
    return this.db.withTenant(context, (tx) => repo.opponents(tx, query));
  }

  private newKey(): { key: string; link: string } {
    const key = randomBytes(32).toString("base64url");
    return { key, link: `${this.d.webUrl}/match-move/${key}` };
  }

  async ask(
    context: TenantContext,
    activityId: string,
    input: AskMatchMoveInput,
  ): Promise<StatusView> {
    const data = parseInput(AskMatchMoveSchema, input);
    const personId = actorPersonId(context);
    const { clubId } = context;
    try {
      return await this.db.withTenant(context, async (tx) => {
        // Whoever moves or cancels it meanwhile waits, and finds the request.
        const activity = await this.d.activities.lockActivityInTx(tx, activityId);
        if (!activity) throw new DomainError("not_found");
        const { timeZone } = await this.d.clubs.getClubInTx(tx, clubId);
        const latest = await repo.latestMove(tx, clubId, activityId);
        if (latest && (latest.state === "open" || latest.state === "applying")) {
          if (latest.expiresAt > this.now()) throw new DomainError("match_move_open");
          // Expired, and the job has not come to it yet.
          await repo.closeMove(tx, clubId, latest.id, "expired");
          await repo.tellTeams(tx, latest.id, "expired");
        }
        const obstacle = this.obstacle(activity, timeZone, null);
        if (obstacle === "cancelled") throw new DomainError("activity_cancelled");
        if (obstacle === "not_a_match") throw new DomainError("match_move_not_a_match");
        if (obstacle === "all_day") throw new DomainError("match_move_all_day");
        const times = this.proposed(activity, data.times).map((t) => ({ ...t, id: uuidv7() }));
        const now = this.now();
        const expiresAt = new Date(
          Math.min(
            now.getTime() + MATCH_MOVE_LIMITS.openDays * DAY_MS,
            ...[activity, ...times].map((t) => this.dayBegins(t.startsAt, timeZone).getTime()),
          ),
        );
        if (expiresAt <= now) throw new DomainError("match_move_too_late");
        if ((await repo.askedToday(tx, clubId, personId)) >= MATCH_MOVE_LIMITS.perDay) {
          throw new DomainError("match_move_limit");
        }
        // One answer whatever the cause: there, but not to be found.
        for (const team of data.teams) {
          if (!(await repo.canAsk(tx, team.clubId, team.groupId)))
            throw new DomainError("not_found");
        }
        const groupIds = data.teams.map((t) => t.groupId);
        if (await repo.saidNo(tx, clubId, activityId, groupIds)) {
          throw new DomainError("match_move_declined");
        }

        const id = uuidv7();
        const links = new Map<string, string>();
        const teams = [
          ...data.teams.map((t) => ({ id: uuidv7(), ...t, name: null, keyHash: null })),
          ...data.links.map(({ name }) => {
            const { key, link } = this.newKey();
            const askId = uuidv7();
            links.set(askId, link);
            return { id: askId, clubId: null, groupId: null, name, keyHash: hashKey(key) };
          }),
        ];
        const openFor = expiresAt.getTime() - now.getTime();
        await repo.insertMove(tx, {
          ...{ id, clubId, activityId, reason: data.reason, times, teams, expiresAt },
          wordsSealed:
            data.words && (await this.d.encryption.encrypt(tx, clubId, data.words, wordsAad(id))),
          from: { startsAt: activity.startsAt, endsAt: activity.endsAt },
          // Half way, when there is a day or more to answer in.
          remindAt: openFor < DAY_MS ? null : new Date(now.getTime() + openFor / 2),
          askedBy: personId,
        });
        await audit.record(tx, {
          action: "match_move.asked",
          resourceType: "match_move",
          resourceId: id,
        });
        for (const team of teams) {
          if (!team.clubId || !team.groupId) continue;
          await outbox.publish(tx, "match_move.asked", {
            clubId: team.clubId,
            groupId: team.groupId,
            askId: team.id,
          });
        }
        return this.statusInTx(tx, clubId, activityId, links);
      });
    } catch (error) {
      if (isUniqueViolation(error, "match_moves_one_open"))
        throw new DomainError("match_move_open");
      throw error;
    }
  }

  /** One change of a running request, with its lock; answers the match's status afterwards. */
  private change(
    context: TenantContext,
    ids: { activityId: string; moveId: string },
    fn: (tx: Tx, move: repo.LockedMove) => Promise<ReadonlyMap<string, string> | void>,
  ): Promise<StatusView> {
    return this.db.withTenant(context, async (tx) => {
      const move = await repo.lockMove(tx, context.clubId, ids.activityId, ids.moveId);
      if (!move) throw new DomainError("not_found");
      const links = await fn(tx, move);
      return this.statusInTx(tx, context.clubId, ids.activityId, links ?? undefined);
    });
  }

  changeWords(
    context: TenantContext,
    ids: { activityId: string; moveId: string },
    input: ChangeMatchMoveWordsInput,
  ): Promise<StatusView> {
    const { words } = parseInput(ChangeMatchMoveWordsSchema, input);
    return this.change(context, ids, async (tx, move) => {
      if (!move.open) throw new DomainError("match_move_closed");
      const { clubId } = context;
      const sealed =
        words && (await this.d.encryption.encrypt(tx, clubId, words, wordsAad(move.id)));
      await repo.setWords(tx, clubId, move.id, sealed);
      await audit.record(tx, {
        action: "match_move.words_changed",
        resourceType: "match_move",
        resourceId: move.id,
      });
    });
  }

  withdraw(
    context: TenantContext,
    ids: { activityId: string; moveId: string },
  ): Promise<StatusView> {
    return this.change(context, ids, async (tx, move) => {
      // Twice is as good as once.
      if (move.state === "withdrawn") return;
      if (move.state !== "open" && move.state !== "applying") {
        throw new DomainError("match_move_closed");
      }
      await repo.closeMove(tx, context.clubId, move.id, "withdrawn");
      await audit.record(tx, {
        action: "match_move.withdrawn",
        resourceType: "match_move",
        resourceId: move.id,
      });
      await repo.tellTeams(tx, move.id, "withdrawn");
    });
  }

  confirmAnswer(
    context: TenantContext,
    ids: { activityId: string; moveId: string; askId: string },
    answeredAt: string,
  ): Promise<StatusView> {
    return this.change(context, ids, async (tx, move) => {
      if (!move.open) throw new DomainError("match_move_closed");
      const team = await this.teamOf(tx, context.clubId, ids);
      if (team.otherGroupId || !team.answeredAt) throw new DomainError("not_found");
      if (team.confirmed && team.answeredAt.getTime() === Date.parse(answeredAt)) return;
      if (!(await repo.confirmAnswer(tx, context.clubId, ids.askId, new Date(answeredAt)))) {
        throw new DomainError("match_move_answer_changed");
      }
      await audit.record(tx, {
        action: "match_move.confirmed",
        resourceType: "match_move_team",
        resourceId: ids.askId,
      });
    });
  }

  /** A team that is still asked. */
  private async teamOf(
    tx: Tx,
    clubId: string,
    ids: { activityId: string; moveId: string; askId: string },
  ): Promise<repo.TeamRow> {
    const move = await repo.latestMove(tx, clubId, ids.activityId);
    const team = move?.id === ids.moveId && move.teams.find((t) => t.id === ids.askId);
    if (!team || team.removed) throw new DomainError("not_found");
    return team;
  }

  /** Another link for a team outside Laganda: the old one ends, and its answer. */
  replaceLink(
    context: TenantContext,
    ids: { activityId: string; moveId: string; askId: string },
  ): Promise<StatusView> {
    return this.change(context, ids, async (tx, move) => {
      if (!move.open) throw new DomainError("match_move_closed");
      if ((await this.teamOf(tx, context.clubId, ids)).otherGroupId) {
        throw new DomainError("not_found");
      }
      const { key, link } = this.newKey();
      await repo.replaceKey(tx, context.clubId, ids.askId, hashKey(key));
      await audit.record(tx, {
        action: "match_move.link_replaced",
        resourceType: "match_move_team",
        resourceId: ids.askId,
      });
      return new Map([[ids.askId, link]]);
    });
  }

  /** Asked no more: a link ends at once, a team in Laganda is told. */
  removeTeam(
    context: TenantContext,
    ids: { activityId: string; moveId: string; askId: string },
  ): Promise<StatusView> {
    return this.change(context, ids, async (tx, move) => {
      if (!move.open) throw new DomainError("match_move_closed");
      const team = await this.teamOf(tx, context.clubId, ids);
      const latest = await repo.latestMove(tx, context.clubId, ids.activityId);
      if (latest!.teams.filter((t) => !t.removed).length === 1) {
        throw new DomainError("match_move_last_team");
      }
      await repo.removeTeam(tx, context.clubId, ids.askId);
      await audit.record(tx, {
        action: "match_move.team_removed",
        resourceType: "match_move_team",
        resourceId: ids.askId,
      });
      if (team.otherClubId && team.otherGroupId) {
        await outbox.publish(
          tx,
          "match_move.ended",
          {
            clubId: team.otherClubId,
            groupId: team.otherGroupId,
            askId: ids.askId,
            how: "withdrawn",
          },
          { idempotencyKey: `match_move.ended:${ids.askId}` },
        );
      }
    });
  }

  /**
   * One of the times that every team can. The asking team's match moves at
   * once, with everything a move leads to; the others' follow in `applyJob`. A
   * match from the federation's system is agreed on, and moves when its
   * calendar has the new time.
   */
  choose(
    context: TenantContext,
    ids: { activityId: string; moveId: string },
    timeId: string,
    options: { holds?: Holds } = {},
  ): Promise<StatusView> {
    const personId = actorPersonId(context);
    const { clubId } = context;
    return this.db.withTenant(context, async (tx) => {
      // The match first, then its request, as whoever moves it does.
      const activity = await this.d.activities.lockActivityInTx(tx, ids.activityId);
      const locked = activity && (await repo.lockMove(tx, clubId, ids.activityId, ids.moveId));
      if (!locked) throw new DomainError("not_found");
      if (!locked.open) throw new DomainError("match_move_closed");
      const row = await repo.latestMove(tx, clubId, ids.activityId);
      const view = await this.moveView(tx, row!);
      const time = view.times.find((t) => t.id === timeId);
      if (!time) throw new DomainError("not_found");
      if (!time.agreed) throw new DomainError("match_move_not_agreed");
      const calendar = await this.d.activities.hooks.matchCalendarInTx(tx, activity);
      // Before the match moves: the request has not been overtaken by its own answer.
      await repo.chooseTime(tx, clubId, ids.moveId, {
        ...{ timeId, by: personId },
        state: calendar ? "applying" : "moved",
        expiresAt: calendar ? activity.startsAt : view.row.expiresAt,
      });
      await audit.record(tx, {
        action: "match_move.chosen",
        resourceType: "match_move",
        resourceId: ids.moveId,
      });
      let placeBooking: ActivityPlaceBooking | null = null;
      if (calendar) {
        for (const team of view.teams) {
          const { id: askId, otherClubId, otherGroupId, removed } = team.row;
          if (removed || !otherClubId || !otherGroupId) continue;
          await outbox.publish(tx, "match_move.decided", {
            ...{ clubId: otherClubId, groupId: otherGroupId, askId },
            how: "applying",
          });
        }
      } else {
        const { timeZone } = await this.d.clubs.getClubInTx(tx, clubId);
        const moved = await this.d.activities.updateActivityInTx(
          tx,
          { clubId, personId },
          ids.activityId,
          movedTo(activity, time.startsAt, time.endsAt, timeZone, this.now()),
          options,
        );
        placeBooking = moved.placeBooking ?? null;
        await outbox.publish(
          tx,
          "match_move.agreed",
          { clubId, moveId: ids.moveId },
          { idempotencyKey: `match_move.agreed:${ids.moveId}` },
        );
      }
      return { ...(await this.statusInTx(tx, clubId, ids.activityId)), placeBooking };
    });
  }

  /** "Download my data": what they asked and chose, with their own words in the clear. */
  async askedByInTx(tx: Tx, clubId: string, personId: string): Promise<Record<string, unknown>[]> {
    const result: Record<string, unknown>[] = [];
    for (const row of await repo.askedBy(tx, clubId, personId)) {
      result.push({
        ...{ id: row.id, title: row.title, state: row.state },
        ...{ asked: row.asked, chose: row.chose },
        matchStartsAt: new Date(row.from_starts_at).toISOString(),
        proposedTimes: row.times.map((t) => new Date(t).toISOString()),
        ...(row.asked
          ? {
              reason: row.reason,
              words:
                row.words_sealed &&
                (await this.d.encryption.decrypt(tx, row.words_sealed, wordsAad(row.id))),
            }
          : {}),
        createdAt: new Date(row.created_at).toISOString(),
      });
    }
    return result;
  }

  // --- Being asked -------------------------------------------------------------------------

  askedPage(
    context: TenantContext,
    groupId: string,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<repo.AskedRow[]> {
    return this.db.withTenant(context, (tx) => repo.askedPage(tx, groupId, page));
  }

  /** One request with its reason and words, and what the team has at the times. */
  async asked(context: TenantContext, groupId: string, askId: string): Promise<AskedView> {
    const view = await this.db.withTenant(context, async (tx) => {
      const row = await repo.askedOne(tx, groupId, askId);
      if (!row) throw new DomainError("not_found");
      if (row.state !== "open") return { row, inTheWay: new Map(), candidates: [] };
      const from = { startsAt: new Date(row.fromStartsAt), endsAt: new Date(row.fromEndsAt) };
      const times = row.times.map(asTime);
      const around = aroundOf(from);
      const found = await this.d.activities.overlappingInTx(
        tx,
        [groupId],
        [...times, around],
        null,
      );
      const inTheWay = new Map(
        times.map((t) => [t.id, found.filter((a) => a.id !== row.activityId && overlaps(a, t))]),
      );
      return { row, inTheWay, candidates: candidatesOf(found, from) };
    });
    // Sealed with the asking club's key: read there, when the first one is done.
    const words = await this.askersWords(view.row);
    return { ...view, words };
  }

  private async askersWords(row: repo.WholeAskedRow): Promise<string | null> {
    if (!row.wordsSealed) return null;
    const sealed = row.wordsSealed;
    return this.db.withSystem("match-moves:words", { clubId: row.clubId }, (tx) =>
      this.d.encryption.decrypt(tx, sealed, wordsAad(row.moveId)),
    );
  }

  async answer(
    context: TenantContext,
    groupId: string,
    askId: string,
    input: AnswerMatchMoveInput,
  ): Promise<void> {
    const data = parseInput(AnswerMatchMoveSchema, input);
    actorPersonId(context);
    await this.db.withTenant(context, async (tx) => {
      if (data.activityId) await this.requireMatch(tx, groupId, askId, data.activityId);
      const result = await repo.answerAsTeam(tx, groupId, askId, {
        answers: data.answers,
        seen: data.seenAnsweredAt ? new Date(data.seenAnsweredAt) : null,
        calendar: data.activityId ? "pointed" : data.activityId === null ? "not_there" : null,
        activityId: data.activityId ?? null,
      });
      refuse(result);
      await audit.record(tx, {
        action: "match_move.answered",
        resourceType: "match_move_team",
        resourceId: askId,
      });
    });
  }

  /** Only what is about when the match is, so that a wrong tap moves nothing else. */
  private async requireMatch(
    tx: Tx,
    groupId: string,
    askId: string,
    activityId: string,
  ): Promise<void> {
    const asked = await repo.askedOne(tx, groupId, askId);
    if (!asked) throw new DomainError("not_found");
    const from = { startsAt: new Date(asked.fromStartsAt), endsAt: new Date(asked.fromEndsAt) };
    const [activity] = await this.d.activities.activitiesInTx(tx, [activityId]);
    if (activity?.status !== "scheduled" || !isCandidate(activity, from)) {
      throw new DomainError("match_move_wrong_match");
    }
  }

  // --- By a link ---------------------------------------------------------------------------

  /** One answer, `not_found`, for a link that is wrong, replaced or ended. */
  async byKey(key: string): Promise<{ row: repo.WholeAskedRow; words: string | null }> {
    const row = await this.db.withActor(ANYBODY, (tx) => repo.askedByKey(tx, hashKey(key)));
    if (!row) throw new DomainError("not_found");
    return { row, words: await this.askersWords(row) };
  }

  async answerByKey(key: string, input: AnswerPublicMatchMoveInput): Promise<void> {
    const data = parseInput(AnswerPublicMatchMoveSchema, input);
    const keyHash = hashKey(key);
    const row = await this.db.withActor(ANYBODY, (tx) => repo.askedByKey(tx, keyHash));
    if (!row) throw new DomainError("not_found");
    const { clubId, askId, moveId } = row;
    await this.db.withSystem("match-moves:answer", { clubId }, async (tx) => {
      const seal = (text: string, field: "name" | "role") =>
        this.d.encryption.encrypt(tx, clubId, text, answerAad(askId, field));
      const result = await repo.answerByKey(tx, askId, keyHash, {
        answers: data.answers,
        nameSealed: await seal(data.name, "name"),
        roleSealed: await seal(data.role, "role"),
      });
      if (result === "closed") throw new DomainError("not_found");
      refuse(result);
      await audit.record(tx, {
        action: "match_move.answered",
        resourceType: "match_move_team",
        resourceId: askId,
      });
      await outbox.publish(tx, "match_move.answered", { clubId, moveId, askId });
    });
  }

  // --- The other teams' calendars ----------------------------------------------------------

  /**
   * After the asking team's match has moved: each asked team's own, one club at
   * a time. Run again after a failure it goes on where it stopped.
   */
  async applyJob(clubId: string, moveId: string): Promise<void> {
    const agreed = await this.db.withSystem("match_moves:apply", { clubId }, (tx) =>
      repo.toApply(tx, clubId, moveId),
    );
    if (!agreed) return;
    for (const team of agreed.teams) {
      const outcome = await this.applyTo(team, agreed.from, agreed.to);
      await this.db.withSystem("match_moves:apply", { clubId }, (tx) =>
        repo.setOutcome(tx, clubId, team.askId, outcome),
      );
    }
  }

  private async applyTo(team: repo.ToApply, from: Span, to: Span): Promise<MatchMoveOutcome> {
    const { clubId } = team;
    const run = <T>(fn: (tx: Tx) => Promise<T>) =>
      this.db.withSystem("match_moves:apply", { clubId }, fn);
    const { activityId } = team;
    if (activityId) await this.d.activities.hooks.beforeJob(clubId);
    try {
      return await run(async (tx) => {
        const outcome = activityId
          ? await this.moveTheirs(tx, clubId, activityId, from, to)
          : ("none" as const);
        await this.tellDecided(tx, team, outcome);
        return outcome;
      });
    } catch (error) {
      // Their calendar would not: they are told, and it stops nobody else.
      if (!isDomainError(error)) throw error;
      await run((tx) => this.tellDecided(tx, team, "refused"));
      return "refused";
    }
  }

  private async moveTheirs(
    tx: Tx,
    clubId: string,
    activityId: string,
    from: Span,
    to: Span,
  ): Promise<MatchMoveOutcome> {
    const activity = await this.d.activities.lockActivityInTx(tx, activityId);
    if (activity?.status !== "scheduled") return "gone";
    // Moved already: by them, or by this job before it was interrupted.
    if (activity.startsAt.getTime() === to.startsAt.getTime()) return "moved";
    if (await this.d.activities.hooks.matchCalendarInTx(tx, activity)) return "calendar";
    // They have moved it somewhere else since they answered: theirs to decide.
    if (!isCandidate(activity, from)) return "refused";
    const { timeZone } = await this.d.clubs.getClubInTx(tx, clubId);
    const moved = await this.d.activities.updateActivityInTx(
      tx,
      { clubId },
      activityId,
      movedTo(activity, to.startsAt, to.endsAt, timeZone, this.now()),
    );
    return moved.placeBooking?.status === "taken" ? "no_place" : "moved";
  }

  private async tellDecided(tx: Tx, team: repo.ToApply, how: MatchMoveOutcome): Promise<void> {
    const { askId, clubId, groupId } = team;
    await audit.record(tx, {
      action: "match_move.applied",
      resourceType: "match_move_team",
      resourceId: askId,
    });
    await outbox.publish(
      tx,
      "match_move.decided",
      { clubId, groupId, askId, how },
      { idempotencyKey: `match_move.decided:${askId}` },
    );
  }
}

const aroundOf = (from: Span): Span => ({
  startsAt: new Date(from.startsAt.getTime() - SAME_MATCH_MS),
  endsAt: new Date(from.startsAt.getTime() + SAME_MATCH_MS),
});

/** May be the same match in another team's calendar, by its time. */
const isCandidate = (activity: Pick<ActivityRow, "startsAt" | "allDay">, from: Span) =>
  !activity.allDay &&
  Math.abs(activity.startsAt.getTime() - from.startsAt.getTime()) <= SAME_MATCH_MS;

/** Those that may be the match, the matches first. */
const candidatesOf = (found: readonly Overlapping[], from: Span) =>
  found
    .filter((a) => isCandidate(a, from))
    .toSorted((a, b) => Number(b.kind === "match") - Number(a.kind === "match"));

function refuse(result: repo.AnswerResult): void {
  if (result === "saved") return;
  throw new DomainError(
    {
      closed: "match_move_closed" as const,
      changed: "match_move_answer_changed" as const,
      times: "invalid_input" as const,
      not_asked: "not_found" as const,
    }[result],
  );
}

/** On the activity's own page, for those who plan it: another time is asked about. */
class ShowsMove implements ActivityHook {
  moveSql(activity: ActivityRow): SQL {
    return repo.openMoveSql(activity.clubId, activity.id);
  }
}
