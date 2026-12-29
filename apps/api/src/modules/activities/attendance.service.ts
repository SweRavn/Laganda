// SPDX-License-Identifier: AGPL-3.0-only
// Responses and attendance (P1.5, ADR 0035). An answer is a member's (or
// guardian's) intent for one activity; attendance is the leaders' record of
// who was there. Both refer to the roster: who was in the activity's groups
// on its start. Writes are idempotent by content (sending the same answer or
// mark again changes nothing and records nothing), so the app's offline
// outbox can resend safely; marks taken offline are ordered by the time on
// the device (the newer mark wins), answers by when they arrive.

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import {
  type ActivityCancellation,
  attendanceBelow,
  type AttendanceGridMark,
  type AttendanceGridQuery,
  type AttendanceRole,
  type AttendanceStatus,
  attendanceWindow,
  CALENDAR_MAX_DAYS,
  CLOCK_SKEW_MINUTES,
  type GrantHint,
  INVITEES_MAX,
  NOTICE_HORIZON_DAYS,
  OFFLINE_MAX_AGE_DAYS,
  type PartCounts,
  type RecordAttendanceInput,
  RecordAttendanceSchema,
  type ResponseStatus,
  type SetInviteeInput,
  SetInviteeSchema,
  type SetInviteesInput,
  SetInviteesSchema,
  type SetResponseInput,
  SetResponseSchema,
  type SetSeriesInviteesInput,
  SetSeriesInviteesSchema,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { HintInput } from "../grants/index.ts";
import type { GroupPartRow, GroupPartsService } from "../groups/index.ts";
import type { MembershipsService } from "../memberships/index.ts";
import type { PeopleService } from "../people/index.ts";
import { type AbsenceNotices, absenceNoticesInTx } from "./absence-notices.ts";
import * as repo from "./activities.repository.ts";
import * as records from "./attendance.repository.ts";
import {
  applyCallUpInTx,
  applyCallUpsInTx,
  callUpAnnounced,
  type CallUpChange,
  callUpGoesOutAt,
  callUpSentAt,
  exceptionsOf,
  type GroupPeople,
  keptMode,
  modeOf,
  requireCallable,
  type Standing,
  standingOf,
  standingPeople,
  WHOLE_GROUP,
  withExceptions,
} from "./call-ups.ts";

const MINUTE_MS = 60_000;

/** The grant plugins' hints per session (P2.7: GrantsService.sessionHints). */
export type GrantHintsProvider = (
  context: TenantContext,
  inputs: readonly HintInput[],
) => Promise<Map<string, GrantHint[]>>;
const DAY_MS = 86_400_000;

export type ResponseRow = records.ResponseRow;
export type MarkRow = records.MarkRow;

/** Whether answers are taken now, and whether the deadline has passed. */
export interface AnswerState {
  open: boolean;
  deadlinePassed: boolean;
}

export function answerState(
  activity: {
    status: string;
    responseMode: string;
    endsAt: Date;
    respondBy: Date | null;
  },
  now: Date,
): AnswerState {
  return {
    open:
      activity.status === "scheduled" &&
      activity.responseMode !== "none" &&
      activity.endsAt.getTime() > now.getTime(),
    deadlinePassed: activity.respondBy !== null && now.getTime() > activity.respondBy.getTime(),
  };
}

export interface ResponseSummaryView {
  activity: repo.ActivityRow;
  state: AnswerState;
  counts: {
    attending: number;
    notAttending: number;
    notAnswered: number;
    roster: number;
    /** The roster's leaders, who answer too (P2.7b); summaries only. */
    leaders?: { attending: number; notAttending: number; notAnswered: number; roster: number };
  };
  /** People attending (IDs; the caller presents those the viewer may see). */
  attending: string[];
  /** The answers of these people (the viewer's own and wards'), when on the roster. */
  mine: { personId: string; response: ResponseRow | null }[];
  /** The participants' answers by the groups' parts (P3.23). */
  parts: PartCounts[];
}

export interface AttendanceView {
  activity: repo.ActivityRow;
  locked: boolean;
  open: boolean;
  lockDays: number;
  participants: AttendanceEntry[];
  leaders: AttendanceEntry[];
  /** The groups' parts in order (P3.23), with who is in them. */
  parts: GroupPartRow[];
  hints: GrantHint[];
  /** What "Done" would tell the parents (P3.33); null where the club has not turned it on. */
  absenceNotices: AbsenceNotices | null;
}

export interface AttendanceEntry {
  personId: string;
  role: AttendanceRole;
  mark: MarkRow | null;
  suggested: AttendanceStatus | null;
  guest: boolean;
}

/** What the caller may do with an activity's attendance (decided from the policy's resource). */
export interface AttendanceRights {
  /** Leads one of its groups, or manages the club: records until the lock. */
  leads: boolean;
  /** Club manager or registrar: corrects after the lock, with a reason. */
  corrects: boolean;
  /**
   * Leads only these groups, which a section's activity reaches: marks their
   * people and nobody else (ADR 0101 decision 8). Null: everybody.
   */
  within: readonly string[] | null;
}

export interface GroupAttendanceView {
  timeZone: string;
  lockDays: number;
  sessions: {
    session: records.SessionRow;
    recorded: boolean;
    /** On the roster without a mark (P3.34); null once locked. */
    unmarked: string[] | null;
    present: number;
    leadersPresent: number;
    hints: GrantHint[];
  }[];
  members: records.MemberSummaryRow[];
  nextCursor: string | null;
}

/** A group's attendance as a grid (P3.40): people by sessions, the newest session first. */
export interface AttendanceGridView {
  timeZone: string;
  sessions: records.SessionRow[];
  sessionCount: number;
  olderCursor: string | null;
  people: (records.MemberSummaryRow & { marks: (AttendanceGridMark | null)[] })[];
  nextCursor: string | null;
}

/** Which of the people a call-up shows: from after `cursor`, and others found by name. */
export interface InviteesPage {
  q?: string | undefined;
  cursor?: string | undefined;
}

export interface InviteesView {
  activity: repo.ActivityRow;
  candidates: {
    personId: string;
    invited: boolean;
    guest: boolean;
    groups: { id: string; name: string }[];
  }[];
  /** More of them after this one. */
  nextCursor: string | null;
  invitedCount: number;
  /** Found by name (`q`): active members not on the list. */
  others: { personId: string; groups: { id: string; name: string }[] }[];
  callUpSentAt: Date | null;
  callUpGoesOutAt: Date | null;
  announced: boolean;
  editable: boolean;
  /** A series session following its series' call-up. */
  seriesId: string | null;
  revocations: records.RevocationRow[];
}

export interface SeriesInviteesView {
  seriesId: string;
  inviteesOnly: boolean;
  followsGroups: boolean;
  people: { personId: string; inSeries: boolean; guest: boolean }[];
  sessions: {
    activity: repo.ActivityRow;
    callUpSentAt: Date | null;
    callUpGoesOutAt: Date | null;
    announced: boolean;
    calledUp: Set<string>;
    overrides: Map<string, records.OverrideKind>;
  }[];
  nextCursor: string | null;
  /** More people after this one. */
  nextPersonCursor: string | null;
}

/** The people of the groups, whom a call-up calls up now, and what it starts from. */
interface CallUpState {
  people: GroupPeople;
  calledUp: ReadonlySet<string>;
  standing: Standing;
}

/**
 * Whom a request to change a call-up wants called up; without people, those
 * who are now. Who was not on the list that was sent back stays as they are:
 * `offeredIds` is what the list held, else all but the `hidden`.
 */
function wantedOf(
  data: {
    inviteesOnly: boolean;
    personIds?: string[] | undefined;
    offeredIds?: string[] | undefined;
  },
  state: CallUpState,
  hidden: ReadonlySet<string>,
): Set<string> {
  if (!data.inviteesOnly) return new Set(state.people.players);
  if (!data.personIds) return new Set(state.calledUp);
  const offered = data.offeredIds && new Set(data.offeredIds);
  const others = [...state.calledUp].filter((id) => (offered ? !offered.has(id) : hidden.has(id)));
  return new Set([...data.personIds, ...others]);
}

/** The range of a group's attendance, at most as long as a calendar's. */
function rangeOf(query: { from: string; to: string }): { from: Date; to: Date } {
  const from = new Date(query.from);
  const to = new Date(query.to);
  if (to.getTime() <= from.getTime()) throw new DomainError("invalid_input");
  if (to.getTime() - from.getTime() > CALENDAR_MAX_DAYS * DAY_MS) {
    throw new DomainError("range_too_long");
  }
  return { from, to };
}

const SUGGESTION: Record<ResponseStatus, AttendanceStatus> = {
  attending: "present",
  not_attending: "excused",
};

/** People whose marks are counted in one statement (P3.40 B). */
const ASKS = 500;

export class AttendanceService {
  private readonly db: Database;
  private readonly clubs: ClubsService;
  private readonly people: PeopleService;
  private readonly memberships: MembershipsService;
  private readonly groupParts: GroupPartsService;
  private readonly grantHints: GrantHintsProvider | undefined;
  private readonly now: () => Date;

  constructor(
    db: Database,
    deps: {
      clubs: ClubsService;
      people: PeopleService;
      memberships: MembershipsService;
      groupParts: GroupPartsService;
      /** The club's enabled grant plugins' hints (P2.7); none without. */
      grantHints?: GrantHintsProvider;
    },
    now: () => Date = () => new Date(),
  ) {
    this.db = db;
    this.clubs = deps.clubs;
    this.people = deps.people;
    this.memberships = deps.memberships;
    this.groupParts = deps.groupParts;
    this.grantHints = deps.grantHints;
    this.now = now;
  }

  // --- Before invoicing (P3.40 B, ADR 0102) ------------------------------------------

  /**
   * Whether each of these people comes less often than the limit, in the order
   * asked, with the groups it is about. The figures stay here: the caller
   * learns no share, date or count.
   */
  async belowInTx(
    tx: Tx,
    asks: readonly records.AttendanceAsk[],
    limitPercent: number,
    timeZone: string,
  ): Promise<{ attendance: ReturnType<typeof attendanceBelow>; groupIds: string[] }[]> {
    const result: { attendance: ReturnType<typeof attendanceBelow>; groupIds: string[] }[] = [];
    for (let i = 0; i < asks.length; i += ASKS) {
      for (const m of await records.marksOfPeople(tx, asks.slice(i, i + ASKS), timeZone)) {
        result.push({ attendance: attendanceBelow(m, limitPercent), groupIds: m.groupIds });
      }
    }
    return result;
  }

  // --- Responses -------------------------------------------------------------------

  /**
   * Sets a person's answer (the caller has checked that the actor may answer
   * for them). Until the deadline any answer; after it only "not attending"
   * (illness). A leader of the activity's groups answers for a participant
   * at any time (`byLeader`, P1.6b). Without a note the current note stays.
   * Sending the same answer again changes nothing.
   */
  respond(
    context: TenantContext,
    activityId: string,
    personId: string,
    input: SetResponseInput,
    /** `via`: answered from a calendar's answer link (P1.11; audited with it). */
    options: { byLeader?: boolean; via?: "calendar_link" } = {},
  ): Promise<ResponseRow> {
    const txContext = options.byLeader ? context : onBehalf(context, personId);
    return this.db.withTenant(txContext, async (tx) => {
      const data = parseInput(SetResponseSchema, input);
      const activity = await this.answerable(tx, activityId, personId);
      const state = answerState(activity, this.now());
      const [current] = await records.responses(tx, activityId, [personId]);
      const note = data.note === undefined ? (current?.note ?? null) : data.note;
      if (current?.status === data.status && current.note === note) return current;
      if (!options.byLeader && state.deadlinePassed && data.status !== "not_attending") {
        throw new DomainError("response_closed");
      }
      const response = await records.upsertResponse(tx, {
        clubId: context.clubId,
        activityId,
        personId,
        status: data.status,
        note,
        respondedByPersonId: actorPersonId(context),
      });
      await audit.record(tx, {
        action: options.byLeader ? "activity.response.set_by_leader" : "activity.response.set",
        resourceType: "activity_response",
        resourceId: response.id,
        changedFields: current
          ? [
              ...(current.status === data.status ? [] : ["status"]),
              ...(current.note === note ? [] : ["note"]),
            ]
          : ["status", ...(note ? ["note"] : [])],
      });
      if (options.via) {
        await audit.record(tx, {
          action: "activity.response.set",
          resourceType: "activity_response",
          resourceId: response.id,
          changedFields: ["via_calendar_link"],
        });
      }
      await outbox.publish(tx, "activity.response.changed", {
        clubId: context.clubId,
        activityId,
        personId,
        change: "set",
      });
      return response;
    });
  }

  /** Withdraws an answer (until the deadline). Withdrawing none changes nothing. */
  withdraw(context: TenantContext, activityId: string, personId: string): Promise<void> {
    return this.db.withTenant(onBehalf(context, personId), async (tx) => {
      const activity = await this.answerable(tx, activityId, personId);
      const [current] = await records.responses(tx, activityId, [personId]);
      if (!current) return;
      if (answerState(activity, this.now()).deadlinePassed) {
        throw new DomainError("response_closed");
      }
      await records.deleteResponse(tx, activityId, personId);
      await audit.record(tx, {
        action: "activity.response.withdrawn",
        resourceType: "activity_response",
        resourceId: current.id,
      });
      await outbox.publish(tx, "activity.response.changed", {
        clubId: context.clubId,
        activityId,
        personId,
        change: "withdrawn",
      });
    });
  }

  /** Counts, who is attending, and the answers of `personIds` (the viewer's family). */
  summary(
    context: TenantContext,
    activityId: string,
    personIds: readonly string[],
  ): Promise<ResponseSummaryView> {
    return this.db.withTenant(context, async (tx) => {
      const activity = await repo.findActivity(tx, activityId);
      if (!activity) throw new DomainError("not_found");
      const everyone = await records.roster(tx, activityId, { unordered: true });
      const roster = everyone.filter((r) => r.role === "participant");
      const leaders = new Set(everyone.filter((r) => r.role === "leader").map((r) => r.personId));
      const onRoster = new Set(roster.map((r) => r.personId));
      const all = await records.responses(tx, activityId);
      const answers = all.filter((r) => onRoster.has(r.personId));
      const leaderAnswers = all.filter((r) => leaders.has(r.personId));
      const byPerson = new Map(all.map((r) => [r.personId, r]));
      const attending = answers.filter((r) => r.status === "attending").map((r) => r.personId);
      const notAttending = answers.filter((r) => r.status === "not_attending").length;
      const leadersAttending = leaderAnswers.filter((r) => r.status === "attending").length;
      const leadersNotAttending = leaderAnswers.filter((r) => r.status === "not_attending").length;
      const parts = await this.partsOfInTx(tx, activityId);
      return {
        activity,
        state: answerState(activity, this.now()),
        // Participants as before; leaders answer too and are counted apart (P2.7b).
        counts: {
          attending: attending.length,
          notAttending,
          notAnswered: roster.length - answers.length,
          roster: roster.length,
          leaders: {
            attending: leadersAttending,
            notAttending: leadersNotAttending,
            notAnswered: leaders.size - leaderAnswers.length,
            roster: leaders.size,
          },
        },
        attending,
        parts: parts.map((p) => {
          const statuses = [...new Set(p.members.map((m) => m.personId))]
            .filter((id) => onRoster.has(id))
            .map((id) => byPerson.get(id)?.status);
          const count = (status: ResponseStatus | undefined) =>
            statuses.filter((s) => s === status).length;
          return {
            id: p.id,
            name: p.name,
            attending: count("attending"),
            notAttending: count("not_attending"),
            notAnswered: count(undefined),
            roster: statuses.length,
          };
        }),
        mine: personIds
          .filter((id) => onRoster.has(id) || leaders.has(id))
          .map((id) => ({ personId: id, response: byPerson.get(id) ?? null })),
      };
    });
  }

  /** The leaders' list: the roster with every answer (keyset by person). */
  responseList(
    context: TenantContext,
    activityId: string,
    query: {
      status?: ResponseStatus | "none" | undefined;
      cursor?: string | undefined;
      limit: number;
    },
    /** Only the people of these groups (`AttendanceRights.within`). */
    within: readonly string[] | null = null,
  ): Promise<{
    items: { personId: string; role: "participant" | "leader"; response: ResponseRow | null }[];
    nextCursor: string | null;
    counts: ResponseSummaryView["counts"];
  }> {
    return this.db.withTenant(context, async (tx) => {
      const activity = await repo.findActivity(tx, activityId);
      if (!activity) throw new DomainError("not_found");
      const rows = await records.responseList(
        tx,
        activityId,
        {
          status: query.status ?? null,
          cursor: query.cursor ?? null,
          limit: query.limit + 1,
        },
        { within },
      );
      const counts = (await records.responseCounts(tx, [activityId], { within })).get(activityId);
      const items = rows.slice(0, query.limit);
      return {
        items: items.map((r) => ({ personId: r.personId, role: r.role, response: r.response })),
        nextCursor: rows.length > query.limit ? items.at(-1)!.personId : null,
        counts: countsOf(counts),
      };
    });
  }

  /** Counts for a page of a calendar (one grouped statement). */
  countsFor(
    context: TenantContext,
    activityIds: readonly string[],
  ): Promise<Map<string, ResponseSummaryView["counts"]>> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await records.responseCounts(tx, activityIds);
      return new Map(activityIds.map((id) => [id, countsOf(rows.get(id))]));
    });
  }

  // --- Attendance -------------------------------------------------------------------

  /** `within`: only the people of these groups and those below them (`AttendanceRights`). */
  async getAttendance(
    context: TenantContext,
    activityId: string,
    within: readonly string[] | null = null,
  ): Promise<AttendanceView> {
    const { view, inputs } = await this.db.withTenant(context, async (tx) => {
      const activity = await repo.findActivity(tx, activityId);
      if (!activity) throw new DomainError("not_found");
      return this.attendanceView(tx, context, activity, within);
    });
    return this.withHints(context, view, inputs);
  }

  /**
   * Who can play a match (P3.22): everyone who takes part in its groups or is
   * called up, and whether they are expected: those marked present; before
   * any mark those who answered yes; before any answer everyone called up.
   */
  async matchSquadInTx(
    tx: Tx,
    activityId: string,
  ): Promise<{ personId: string; expected: boolean }[]> {
    const everyone = await records.roster(tx, activityId, { wholeGroups: true });
    const present = new Set(
      (await records.marks(tx, activityId))
        .filter((m) => m.status === "present")
        .map((m) => m.personId),
    );
    const players = everyone.filter((p) => p.role === "participant").map((p) => p.personId);
    if (players.some((id) => present.has(id))) {
      return players.map((personId) => ({ personId, expected: present.has(personId) }));
    }
    const answers = new Map(
      (await records.responses(tx, activityId)).map((r) => [r.personId, r.status]),
    );
    const anyYes = players.some((id) => answers.get(id) === "attending");
    const called = await records.onRoster(tx, activityId, players);
    return players.map((personId) => ({
      personId,
      expected: anyYes
        ? answers.get(personId) === "attending"
        : called.has(personId) && answers.get(personId) !== "not_attending",
    }));
  }

  /** The grant plugins' hints, asked after the transaction (a plugin call never holds one). */
  private async hints(
    context: TenantContext,
    inputs: readonly HintInput[],
  ): Promise<Map<string, GrantHint[]>> {
    if (!this.grantHints || inputs.length === 0) return new Map();
    return this.grantHints(context, inputs);
  }

  private async withHints(
    context: TenantContext,
    view: AttendanceView,
    inputs: readonly HintInput[],
  ): Promise<AttendanceView> {
    const hints = await this.hints(context, inputs);
    return { ...view, hints: hints.get(view.activity.id) ?? [] };
  }

  /**
   * Records marks. Leaders record from an hour before the start until the
   * club's lock; after it club managers and registrars correct, with a
   * reason. Marks older than the one stored (taken offline earlier) are not
   * applied and come back in `stale`; unchanged marks change nothing.
   */
  async recordAttendance(
    context: TenantContext,
    activityId: string,
    input: RecordAttendanceInput,
    rights: AttendanceRights,
  ): Promise<{ attendance: AttendanceView; stale: string[] }> {
    const result = await this.db.withTenant(context, async (tx) => {
      const data = parseInput(RecordAttendanceSchema, input);
      const activity = await repo.lockActivity(tx, activityId);
      if (!activity) throw new DomainError("not_found");
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const now = this.now();
      const { open, locked } = attendanceWindow(
        activity.startsAt,
        club.attendanceLockDays,
        now.getTime(),
      );
      if (activity.status === "cancelled") throw new DomainError("activity_cancelled");
      if (!open) throw new DomainError("activity_not_started");
      if (locked ? !rights.corrects : !rights.leads) throw new DomainError("attendance_locked");
      if (locked && !data.correctedReason) throw new DomainError("correction_reason_required");

      const roster = new Map(
        (await records.roster(tx, activityId, { within: rights.within, unordered: true })).map(
          (r) => [r.personId, r.role],
        ),
      );
      if (rights.within && data.marks.some((m) => !roster.has(m.personId))) {
        throw new DomainError("not_on_roster");
      }
      const existing = new Map((await records.marks(tx, activityId)).map((m) => [m.personId, m]));
      const guests = [
        ...new Set(
          data.marks.map((m) => m.personId).filter((id) => !roster.has(id) && !existing.has(id)),
        ),
      ];
      for (const personId of guests) {
        if (!(await this.memberships.isMemberInTx(tx, context.clubId, personId))) {
          throw new DomainError("not_a_club_member");
        }
      }

      const stale: string[] = [];
      const changes: Parameters<typeof records.upsertMarks>[3][number][] = [];
      const corrected: MarkRow[] = [];
      for (const mark of data.marks) {
        // Corrections are made online now; offline marks keep the device's time.
        const recordedAt = locked || !mark.recordedAt ? now : new Date(mark.recordedAt);
        if (
          recordedAt.getTime() > now.getTime() + CLOCK_SKEW_MINUTES * MINUTE_MS ||
          recordedAt.getTime() < now.getTime() - OFFLINE_MAX_AGE_DAYS * DAY_MS
        ) {
          throw new DomainError("recorded_at_out_of_range");
        }
        const current = existing.get(mark.personId);
        const role = roster.get(mark.personId) ?? current?.role ?? mark.role;
        if (current?.status === mark.status && current.role === role) continue;
        if (current && !locked && current.recordedAt.getTime() > recordedAt.getTime()) {
          stale.push(mark.personId);
          continue;
        }
        if (locked && current) corrected.push(current);
        changes.push({
          personId: mark.personId,
          status: mark.status,
          role,
          guest: current?.guest ?? !roster.has(mark.personId),
          recordedByPersonId: actorPersonId(context),
          recordedAt: new Date(Math.min(recordedAt.getTime(), now.getTime())),
          correctedReason: locked ? data.correctedReason! : null,
        });
      }
      await records.upsertMarks(tx, context.clubId, activityId, changes);
      if (changes.length > 0) {
        if (locked) {
          for (const mark of corrected) {
            await audit.record(tx, {
              action: "attendance.corrected",
              resourceType: "attendance_record",
              resourceId: mark.id,
              changedFields: ["status", "corrected_reason"],
            });
          }
          const added = changes.length - corrected.length;
          if (added > 0) {
            await audit.record(tx, {
              action: "attendance.corrected",
              resourceType: "activity",
              resourceId: activityId,
              changedFields: ["status", "corrected_reason"],
            });
          }
        } else {
          await audit.record(tx, {
            action: "attendance.recorded",
            resourceType: "activity",
            resourceId: activityId,
            changedFields: ["status"],
          });
        }
        await outbox.publish(tx, "attendance.recorded", { clubId: context.clubId, activityId });
      }
      const { view, inputs } = await this.attendanceView(tx, context, activity, rights.within);
      return { view, inputs, stale: [...new Set(stale)] };
    });
    return {
      attendance: await this.withHints(context, result.view, result.inputs),
      stale: result.stale,
    };
  }

  /**
   * The leader says that the list is done (P3.33, ADR 0035): the parents of
   * the children who were expected and did not come are told, and those who
   * heard that of a child who came after all. Each is told once: pressed
   * again, only what is new. Only where the club has turned it on, from the
   * start until a day after the end.
   */
  async finishAttendance(
    context: TenantContext,
    activityId: string,
    rights: AttendanceRights,
  ): Promise<{ attendance: AttendanceView; told: number; arrived: number }> {
    const result = await this.db.withTenant(context, async (tx) => {
      const activity = await repo.lockActivity(tx, activityId);
      if (!activity) throw new DomainError("not_found");
      if (activity.status === "cancelled") throw new DomainError("activity_cancelled");
      const { view, inputs } = await this.attendanceView(tx, context, activity, rights.within);
      if (!rights.leads || view.locked) throw new DomainError("attendance_locked");
      const notices = view.absenceNotices;
      if (!notices) throw new DomainError("absence_notices_off");
      if (!notices.open) throw new DomainError("absence_notices_closed");
      const { absent, arrived } = notices;
      if (absent.length + arrived.length > 0) {
        await records.setGuardiansTold(
          tx,
          context.clubId,
          activityId,
          [...absent, ...arrived],
          this.now(),
        );
        await audit.record(tx, {
          action: "attendance.guardians_told",
          resourceType: "activity",
          resourceId: activityId,
          changedFields: ["guardians_told"],
        });
        await outbox.publish(tx, "attendance.done", {
          clubId: context.clubId,
          activityId,
          byPersonId: actorPersonId(context),
          absent,
          arrived,
        });
      }
      return {
        view: {
          ...view,
          absenceNotices: {
            ...notices,
            absent: [],
            arrived: [],
            told: [...notices.told, ...absent],
          },
        },
        inputs,
        told: absent.length,
        arrived: arrived.length,
      };
    });
    return {
      attendance: await this.withHints(context, result.view, result.inputs),
      told: result.told,
      arrived: result.arrived,
    };
  }

  /** A group's attendance over a range: sessions held with their counts, and members (keyset). */
  async groupAttendance(
    context: TenantContext,
    groupId: string,
    query: { from: string; to: string; cursor?: string | undefined; limit: number },
  ): Promise<GroupAttendanceView> {
    const view = await this.db.withTenant(context, async (tx) => {
      const { from, to } = rangeOf(query);
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const sessions = await records.groupSessions(tx, groupId, { from, to });
      const ids = sessions.map((s) => s.activityId);
      const present = await records.presentIn(tx, context.clubId, ids);
      const now = this.now().getTime();
      const locked = new Set(
        sessions
          .filter((x) => attendanceWindow(x.startsAt, club.attendanceLockDays, now).locked)
          .map((x) => x.activityId),
      );
      const recorded = await records.recordedSessions(
        tx,
        context.clubId,
        ids,
        ids.filter((id) => !locked.has(id)),
      );
      const inputs = hintInputs(
        sessions.map((s) => ({ ...s, recorded: recorded.get(s.activityId)?.recorded === true })),
        present,
      );
      const rows = await records.memberSummary(
        tx,
        context.clubId,
        groupId,
        { from, to },
        { cursor: query.cursor ?? null, limit: query.limit + 1 },
      );
      const members = rows.slice(0, query.limit);
      return {
        timeZone: club.timeZone,
        lockDays: club.attendanceLockDays,
        sessions: sessions.map((session) => {
          const here = present.filter((p) => p.activityId === session.activityId);
          return {
            session,
            recorded: recorded.get(session.activityId)?.recorded === true,
            unmarked: locked.has(session.activityId)
              ? null
              : (recorded.get(session.activityId)?.unmarked ?? []),
            present: here.filter((p) => p.role === "participant").length,
            leadersPresent: here.filter((p) => p.role === "leader").length,
            hints: [] as GrantHint[],
          };
        }),
        members,
        nextCursor: rows.length > query.limit ? members.at(-1)!.personId : null,
        inputs,
      };
    });
    const hints = await this.hints(context, view.inputs);
    const { inputs: _inputs, ...rest } = view;
    return {
      ...rest,
      sessions: rest.sessions.map((s) => ({ ...s, hints: hints.get(s.session.activityId) ?? [] })),
    };
  }

  /**
   * A group's attendance as a grid (P3.40, ADR 0102): a page of people by a
   * page of the sessions held, the newest first; the counts are of the whole
   * range. The guests come last.
   */
  attendanceGrid(
    context: TenantContext,
    groupId: string,
    query: AttendanceGridQuery,
  ): Promise<AttendanceGridView> {
    return this.db.withTenant(context, async (tx) => {
      const range = rangeOf(query);
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const held = (await records.groupSessions(tx, groupId, range)).reverse();
      // Unknown (the session was cancelled or moved out of the range): the newest again.
      const start = query.before ? held.findIndex((s) => s.activityId === query.before) + 1 : 0;
      const sessions = held.slice(start, start + query.sessionLimit);
      const rows = await records.memberSummary(
        tx,
        context.clubId,
        groupId,
        range,
        { cursor: query.cursor ?? null, limit: query.limit + 1 },
        { guestsLast: true },
      );
      const people = rows.slice(0, query.limit);
      const marks = await records.gridMarks(
        tx,
        context.clubId,
        sessions.map((s) => s.activityId),
        people.map((p) => p.personId),
      );
      return {
        timeZone: club.timeZone,
        sessions,
        sessionCount: held.length,
        olderCursor:
          start + sessions.length < held.length ? (sessions.at(-1)?.activityId ?? null) : null,
        people: people.map((p) => ({ ...p, marks: marks.get(p.personId) ?? [] })),
        nextCursor: rows.length > query.limit ? people.at(-1)!.personId : null,
      };
    });
  }

  /** How many are told if the activity is cancelled now (P3.33): as the worker sends (P1.7). */
  cancellation(context: TenantContext, activityId: string): Promise<ActivityCancellation> {
    return this.db.withTenant(context, async (tx) => {
      const activity = await repo.findActivity(tx, activityId);
      if (!activity) throw new DomainError("not_found");
      const ahead = activity.startsAt.getTime() - this.now().getTime();
      if (ahead <= 0) return { recipients: 0, untold: "started" };
      if (ahead > NOTICE_HORIZON_DAYS * DAY_MS) return { recipients: 0, untold: "far_ahead" };
      return { recipients: await records.scheduleRecipientCount(tx, activityId), untold: null };
    });
  }

  // --- Internals ----------------------------------------------------------------------

  /** The activity locked for an answer from this person: scheduled, asking, not over, on the roster. */
  // --- Call-ups (#19, P2.10, ADR 0056) ------------------------------------------------

  /**
   * Who may be called up (the groups' participants, guests marked, and those
   * called up from elsewhere), who is, when the call-up went out, its
   * revocations; with `q` also active members of the club found by name.
   */
  invitees(
    context: TenantContext,
    activityId: string,
    query: InviteesPage = {},
  ): Promise<InviteesView> {
    return this.db.withTenant(context, async (tx) => {
      const activity = await repo.findActivity(tx, activityId);
      if (!activity) throw new DomainError("not_found");
      return this.inviteesView(tx, activity, query);
    });
  }

  /**
   * Calls up people (any active member of the club, never the groups'
   * leaders), or the groups' players again; with `followsGroups` who joins
   * later is called up too. Until the start; not an event's session. After
   * the call-up went out, removals are revocations and need a reason. What
   * differs from the groups, or from the series' standing call-up, is kept
   * as the session's own exceptions. `hidden`: people the caller cannot see,
   * who stay as they are.
   */
  setInvitees(
    context: TenantContext,
    activityId: string,
    input: SetInviteesInput,
    hidden: ReadonlySet<string> = new Set(),
  ): Promise<InviteesView> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(SetInviteesSchema, input);
      const activity = await this.callUpTarget(tx, activityId);
      const state = await this.callUpState(tx, activity);
      const wanted = wantedOf(data, state, hidden);
      await this.requireCallable(tx, context.clubId, state, wanted);
      await this.writeCallUp(tx, context, activity, state, {
        followsGroups: data.inviteesOnly
          ? (data.followsGroups ?? modeOf(activity).followsGroups)
          : true,
        wanted,
        reason: data.revocationReason,
      });
      return this.inviteesView(tx, (await repo.findActivity(tx, activityId))!, {});
    });
  }

  /** One person on one activity (a series session: an exception to its series' list). */
  setInvitee(
    context: TenantContext,
    activityId: string,
    personId: string,
    input: SetInviteeInput,
  ): Promise<InviteesView> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(SetInviteeSchema, input);
      const activity = await this.callUpTarget(tx, activityId);
      const state = await this.callUpState(tx, activity);
      const wanted = new Set(state.calledUp);
      if (data.calledUp) wanted.add(personId);
      else wanted.delete(personId);
      if (data.calledUp) {
        await this.requireCallable(tx, context.clubId, state, new Set([personId]));
      }
      await this.writeCallUp(tx, context, activity, state, {
        followsGroups: modeOf(activity).followsGroups,
        wanted,
        reason: data.revocationReason,
      });
      return this.inviteesView(tx, (await repo.findActivity(tx, activityId))!, {});
    });
  }

  /**
   * Whom a leader of the group may call up besides its own people (ADR 0101
   * decision 2): active members of the club by name, and those of `personIds`
   * who still are; never who takes part in or leads the group.
   */
  callablePeople(
    context: TenantContext,
    groupId: string,
    query: { q?: string | undefined; personIds?: readonly string[] | undefined },
  ): Promise<{ personId: string; groups: { id: string; name: string }[] }[]> {
    return this.db.withTenant(context, async (tx) => {
      const people = await records.peopleOfGroups(tx, [groupId]);
      const chosen = query.personIds?.length
        ? await this.memberships.activeMembersInTx(tx, context.clubId, query.personIds)
        : new Set<string>();
      const found = query.q
        ? await this.memberships.activeMembersMatchingInTx(tx, context.clubId, query.q, 25)
        : [];
      const ids = [...new Set([...chosen, ...found])].filter(
        (id) => !people.players.has(id) && !people.guests.has(id) && !people.leaders.has(id),
      );
      const groups = await repo.groupsOfPeople(tx, context.clubId, ids);
      return ids.map((personId) => ({ personId, groups: groups.get(personId) ?? [] }));
    });
  }

  /**
   * A series' call-up and the grid of its coming sessions (a page by start):
   * the groups' participants and the series' guests by session.
   */
  seriesInvitees(
    context: TenantContext,
    seriesId: string,
    page: { cursor?: string | undefined; personCursor?: string | undefined; limit: number },
  ): Promise<SeriesInviteesView> {
    return this.db.withTenant(context, async (tx) => {
      const series = await repo.findSeries(tx, seriesId);
      if (!series) throw new DomainError("not_found");
      const now = this.now();
      const rows = await repo.seriesComingSessions(tx, seriesId, now, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      const sessions = rows.slice(0, page.limit);
      const ids = sessions.map((a) => a.id);
      const standing = await this.standingOfSeries(tx, series);
      const group = await repo.seriesGroupPeople(tx, seriesId);
      const listed = standingPeople(standing, group.players);
      const invited = await records.inviteesOf(tx, ids);
      const overrides = await records.overridesOf(tx, ids);
      const extra = new Set([...listed, ...[...invited.values()].flatMap((s) => [...s])]);
      const everyone = [...new Set([...group.players, ...group.guests, ...extra])];
      // A large section's people come by name, a page at a time.
      const sorted =
        everyone.length > INVITEES_MAX ? await repo.byGivenName(tx, everyone) : everyone;
      const from = page.personCursor ? sorted.indexOf(page.personCursor) + 1 : 0;
      const people = sorted.slice(from, from + INVITEES_MAX);
      return {
        seriesId,
        ...modeOf(series),
        people: people.map((personId) => ({
          personId,
          // Only with a call-up, as an activity's: without one the players are.
          inSeries: series.inviteesOnly && listed.has(personId),
          guest: !group.players.has(personId),
        })),
        sessions: sessions.map((activity) => ({
          activity,
          callUpSentAt: callUpSentAt(activity, now),
          callUpGoesOutAt: callUpGoesOutAt(activity, now),
          announced: callUpAnnounced(activity, now),
          calledUp: activity.inviteesOnly
            ? (invited.get(activity.id) ?? new Set())
            : new Set(group.players),
          overrides: overrides.get(activity.id) ?? new Map(),
        })),
        nextCursor: rows.length > page.limit ? sessions.at(-1)!.id : null,
        nextPersonCursor: from + INVITEES_MAX < sorted.length ? people.at(-1)! : null,
      };
    });
  }

  /**
   * Sets a series' standing call-up: every coming session that follows the
   * series (not detached, not an event's) gets it with its own exceptions, in
   * one go; an exception made for a session always stays (ADR 0101 decision
   * 3), also a session that is called up another way than its series ("only
   * those I pick"). Removals from sessions whose call-up went out are
   * revocations with one reason and one notice per person (ADR 0056 decision 6).
   */
  setSeriesInvitees(
    context: TenantContext,
    seriesId: string,
    input: SetSeriesInviteesInput,
    hidden: ReadonlySet<string> = new Set(),
  ): Promise<{ sessions: number; revoked: number }> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(SetSeriesInviteesSchema, input);
      const { series, state } = await this.seriesTarget(tx, seriesId);
      const wanted = wantedOf(data, state, hidden);
      await this.requireCallable(tx, context.clubId, state, wanted);
      return this.writeSeriesCallUp(tx, context, series, state, {
        followsGroups: data.inviteesOnly
          ? (data.followsGroups ?? modeOf(series).followsGroups)
          : true,
        wanted,
        reason: data.revocationReason,
      });
    });
  }

  /** One person on a series' standing call-up (one tap). */
  setSeriesInvitee(
    context: TenantContext,
    seriesId: string,
    personId: string,
    input: SetInviteeInput,
  ): Promise<{ sessions: number; revoked: number }> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(SetInviteeSchema, input);
      const { series, state } = await this.seriesTarget(tx, seriesId);
      const wanted = new Set(state.calledUp);
      if (data.calledUp) wanted.add(personId);
      else wanted.delete(personId);
      if (data.calledUp) {
        await this.requireCallable(tx, context.clubId, state, new Set([personId]));
      }
      return this.writeSeriesCallUp(tx, context, series, state, {
        followsGroups: modeOf(series).followsGroups,
        wanted,
        reason: data.revocationReason,
      });
    });
  }

  /** The series, its groups' people and whom it calls up now, held for a change. */
  private async seriesTarget(
    tx: Tx,
    seriesId: string,
  ): Promise<{ series: repo.SeriesRow; state: CallUpState }> {
    await records.lockCallUps(tx, await records.groupIdsOf(tx, { seriesId }));
    const series = await repo.lockSeries(tx, seriesId);
    if (!series) throw new DomainError("not_found");
    const people = await repo.seriesGroupPeople(tx, seriesId);
    const standing = await this.standingOfSeries(tx, series);
    return {
      series,
      state: { people, calledUp: standingPeople(standing, people.players), standing },
    };
  }

  private async writeSeriesCallUp(
    tx: Tx,
    context: TenantContext,
    series: repo.SeriesRow,
    state: CallUpState,
    input: {
      followsGroups: boolean;
      wanted: ReadonlySet<string>;
      reason?: string | null | undefined;
    },
  ): Promise<{ sessions: number; revoked: number }> {
    const by = actorPersonId(context);
    const { players } = state.people;
    const mode = keptMode(input.followsGroups, input.wanted, players);
    const standing = standingOf(input.followsGroups, input.wanted, players);
    await repo.updateSeries(tx, series.id, {
      inviteesOnly: mode.inviteesOnly,
      callupFollowsGroups: mode.inviteesOnly && mode.followsGroups,
    });
    await records.replaceSeriesInvitees(tx, context.clubId, series.id, standing, by);
    const now = this.now();
    const coming = (await repo.seriesComingSessions(tx, series.id, now, null)).filter(
      (a) => !a.detached && a.status === "scheduled",
    );
    const events = await records.eventSessions(
      tx,
      coming.map((a) => a.id),
    );
    const sessions = coming.filter((a) => !events.has(a.id));
    const ids = sessions.map((a) => a.id);
    const overrides = await records.overridesOf(tx, ids);
    const people = await records.groupPeopleOf(tx, ids);
    const invited = await records.inviteesOf(tx, ids);
    // Sessions called up another way than the series was are exceptions as a
    // whole: they stay, and are noted as such if they now go the same way.
    const was = modeOf(series).followsGroups;
    const follows = sessions.filter((a) => modeOf(a).followsGroups === was);
    const own = new Map<string, ReadonlyMap<string, records.OverrideKind>>();
    for (const a of sessions) {
      const way = modeOf(a).followsGroups;
      if (way === was || way !== input.followsGroups) continue;
      const sessionPlayers = people.get(a.id)!.players;
      own.set(
        a.id,
        exceptionsOf(
          a.inviteesOnly ? invited.get(a.id)! : sessionPlayers,
          standingPeople(standing, sessionPlayers),
        ),
      );
    }
    await records.replaceOverrides(tx, context.clubId, own, by);
    const changes: CallUpChange[] = follows.map((activity) => {
      const sessionPlayers = people.get(activity.id)!.players;
      const exceptions = overrides.get(activity.id) ?? new Map();
      const wanted = withExceptions(standingPeople(standing, sessionPlayers), exceptions);
      return {
        activity,
        mode: keptMode(input.followsGroups, wanted, sessionPlayers, exceptions),
        wanted,
      };
    });
    const result = await applyCallUpsInTx(tx, context, changes, {
      invitedBy: by,
      now,
      reason: input.reason ?? null,
      seriesId: series.id,
    });
    await audit.record(tx, {
      action: "activity.series.invitees.changed",
      resourceType: "activity_series",
      resourceId: series.id,
      changedFields: ["invitees"],
    });
    return {
      sessions: changes.length,
      revoked: [...result.revoked.values()].reduce((n, people) => n + people.length, 0),
    };
  }

  /** An activity whose call-up may change now: scheduled, not started, not an event's. */
  private async callUpTarget(tx: Tx, activityId: string): Promise<repo.ActivityRow> {
    await records.lockCallUps(tx, await records.groupIdsOf(tx, { activityId }));
    const activity = await repo.lockActivity(tx, activityId);
    if (!activity) throw new DomainError("not_found");
    if (activity.status === "cancelled") throw new DomainError("activity_cancelled");
    if (activity.startsAt.getTime() <= this.now().getTime()) {
      throw new DomainError("activity_started");
    }
    if ((await records.eventSessions(tx, [activity.id])).size > 0) {
      throw new DomainError("event_session");
    }
    return activity;
  }

  /** The series the session follows (not detached), if any. */
  private async followedSeries(tx: Tx, activity: repo.ActivityRow): Promise<repo.SeriesRow | null> {
    if (!activity.seriesId || activity.detached) return null;
    return repo.findSeries(tx, activity.seriesId);
  }

  private async standingOfSeries(tx: Tx, series: repo.SeriesRow): Promise<Standing> {
    if (!series.inviteesOnly) return WHOLE_GROUP;
    return {
      followsGroups: series.callupFollowsGroups,
      ...(await records.seriesInvitees(tx, series.id)),
    };
  }

  /** The people of an activity's groups, whom it calls up now and what it starts from. */
  private async callUpState(tx: Tx, activity: repo.ActivityRow): Promise<CallUpState> {
    const people = (await records.groupPeopleOf(tx, [activity.id])).get(activity.id)!;
    const series = await this.followedSeries(tx, activity);
    return {
      people,
      calledUp: activity.inviteesOnly
        ? new Set(await records.invitees(tx, activity.id))
        : new Set(people.players),
      standing: series ? await this.standingOfSeries(tx, series) : WHOLE_GROUP,
    };
  }

  /**
   * Writes one activity's call-up and its exceptions: to its series' standing
   * call-up when it is made the same way, else to its groups' players. "Only
   * those I pick" outside such a series has none: the list says it all.
   */
  private async writeCallUp(
    tx: Tx,
    context: TenantContext,
    activity: repo.ActivityRow,
    state: CallUpState,
    input: {
      followsGroups: boolean;
      wanted: ReadonlySet<string>;
      reason?: string | null | undefined;
    },
  ): Promise<void> {
    const { players } = state.people;
    const by = actorPersonId(context);
    const standing =
      state.standing.followsGroups === input.followsGroups ? state.standing : WHOLE_GROUP;
    const exceptions =
      standing.followsGroups === input.followsGroups
        ? exceptionsOf(input.wanted, standingPeople(standing, players))
        : new Map<string, records.OverrideKind>();
    await records.replaceOverrides(tx, context.clubId, new Map([[activity.id, exceptions]]), by);
    await applyCallUpInTx(
      tx,
      context,
      activity,
      keptMode(input.followsGroups, input.wanted, players, exceptions),
      input.wanted,
      by,
      { now: this.now(), reason: input.reason ?? null },
    );
  }

  /** Those called up from outside the groups are active members, never the groups' leaders. */
  private requireCallable(
    tx: Tx,
    clubId: string,
    state: CallUpState,
    wanted: ReadonlySet<string>,
  ): Promise<void> {
    return requireCallable(
      tx,
      clubId,
      state.people,
      new Set([...wanted].filter((id) => !state.calledUp.has(id))),
      (t, club, ids) => this.memberships.activeMembersInTx(t, club, ids),
    );
  }

  // --- Events (P1.6, ADR 0038) --------------------------------------------------------

  /** These activities with what linking them to an event needs. */
  async callUpTargetsInTx(
    tx: Tx,
    activityIds: readonly string[],
  ): Promise<
    {
      id: string;
      status: string;
      endsAt: Date;
      inviteesOnly: boolean;
      invitedCount: number;
      groupIds: string[];
    }[]
  > {
    const rows = await repo.findActivities(tx, activityIds);
    const groups = await repo.groupsOfActivities(tx, activityIds);
    const invited = await records.inviteeCounts(tx, activityIds);
    return rows.map((a) => ({
      id: a.id,
      status: a.status,
      endsAt: a.endsAt,
      inviteesOnly: a.inviteesOnly,
      invitedCount: invited.get(a.id) ?? 0,
      // A group for one occasion alone leads its own; an event of it names no other.
      groupIds: (groups.get(a.id) ?? [])
        .filter((g, _, all) => g.kind === "occasion" || !all.some((o) => o.kind === "occasion"))
        .map((g) => g.id),
    }));
  }

  /**
   * An event's activity: those called up are the event's confirmed
   * participants (no roster check; they may come from the whole club), or,
   * with null, the call-up is lifted. Ended or cancelled activities are left
   * as they are.
   */
  async setCallUpInTx(
    tx: Tx,
    context: TenantContext,
    activityId: string,
    personIds: readonly string[] | null,
    options: { invitedBy?: string } = {},
  ): Promise<void> {
    const activity = await repo.lockActivity(tx, activityId);
    if (!activity || activity.status === "cancelled") return;
    if (activity.endsAt.getTime() <= this.now().getTime()) return;
    const wanted = personIds
      ? new Set(personIds)
      : (await records.groupPeopleOf(tx, [activityId])).get(activityId)!.players;
    await applyCallUpInTx(
      tx,
      context,
      activity,
      { inviteesOnly: personIds !== null, followsGroups: personIds === null },
      wanted,
      options.invitedBy ?? actorPersonId(context),
      { now: this.now() },
    );
  }

  /** A page of who can be called up, and who is: a section can reach a thousand (ADR 0101). */
  private async inviteesView(
    tx: Tx,
    activity: repo.ActivityRow,
    { q, cursor }: InviteesPage,
  ): Promise<InviteesView> {
    const whole = await records.roster(tx, activity.id, { wholeGroups: true });
    const roster = whole.filter((r) => r.role === "participant");
    const invited = new Set(await records.invitees(tx, activity.id));
    // Members first, then guests (ADR 0056: "Gäster" apart).
    const everyone = [...roster.filter((r) => !r.guest), ...roster.filter((r) => r.guest)];
    const from = cursor ? everyone.findIndex((r) => r.personId === cursor) + 1 : 0;
    const ordered = everyone.slice(from, from + INVITEES_MAX);
    const onList = new Set(everyone.map((r) => r.personId));
    const leaders = new Set(whole.filter((r) => r.role === "leader").map((r) => r.personId));
    const found = q
      ? (await this.memberships.activeMembersMatchingInTx(tx, activity.clubId, q, 25)).filter(
          (id) => !onList.has(id) && !leaders.has(id),
        )
      : [];
    const groups = await repo.groupsOfPeople(tx, activity.clubId, [
      ...ordered.filter((r) => r.guest).map((r) => r.personId),
      ...found,
    ]);
    const now = this.now();
    const series = await this.followedSeries(tx, activity);
    return {
      activity,
      candidates: ordered.map((r) => ({
        personId: r.personId,
        invited: invited.has(r.personId),
        guest: r.guest,
        groups: groups.get(r.personId) ?? [],
      })),
      nextCursor: from + INVITEES_MAX < everyone.length ? ordered.at(-1)!.personId : null,
      invitedCount: everyone.filter((r) => invited.has(r.personId)).length,
      others: found.map((personId) => ({ personId, groups: groups.get(personId) ?? [] })),
      callUpSentAt: callUpSentAt(activity, now),
      callUpGoesOutAt: callUpGoesOutAt(activity, now),
      announced: callUpAnnounced(activity, now),
      editable:
        activity.status === "scheduled" &&
        activity.startsAt.getTime() > now.getTime() &&
        (await records.eventSessions(tx, [activity.id])).size === 0,
      seriesId: series?.id ?? null,
      revocations: await records.revocations(tx, [activity.id]),
    };
  }

  private async answerable(
    tx: Tx,
    activityId: string,
    personId: string,
  ): Promise<repo.ActivityRow> {
    const activity = await repo.lockActivity(tx, activityId);
    if (!activity) throw new DomainError("not_found");
    if (activity.status === "cancelled") throw new DomainError("activity_cancelled");
    if (activity.responseMode === "none") throw new DomainError("response_not_requested");
    if (activity.endsAt.getTime() <= this.now().getTime()) {
      throw new DomainError("response_closed");
    }
    if (!(await records.onRoster(tx, activityId, [personId])).has(personId)) {
      throw new DomainError("not_on_roster");
    }
    return activity;
  }

  /** The parts of the activity's groups as they are now. */
  private partsOfInTx(tx: Tx, activityId: string): Promise<GroupPartRow[]> {
    return this.groupParts.partsInTx(tx, repo.groupIdsQuery(activityId));
  }

  private async attendanceView(
    tx: Tx,
    context: TenantContext,
    activity: repo.ActivityRow,
    within: readonly string[] | null,
  ): Promise<{ view: AttendanceView; inputs: HintInput[] }> {
    const club = await this.clubs.getClubInTx(tx, activity.clubId);
    const { open, locked } = attendanceWindow(
      activity.startsAt,
      club.attendanceLockDays,
      this.now().getTime(),
    );
    const roster = await records.roster(tx, activity.id, { within });
    const marks = new Map((await records.marks(tx, activity.id)).map((m) => [m.personId, m]));
    const answers = new Map(
      (await records.responses(tx, activity.id)).map((r) => [r.personId, r.status]),
    );
    const entries: AttendanceEntry[] = roster.map((r) => {
      const answer = answers.get(r.personId);
      return {
        personId: r.personId,
        role: r.role,
        mark: marks.get(r.personId) ?? null,
        // Leaders answer too (P2.7b): their answer pre-fills their mark as well.
        suggested: answer ? SUGGESTION[answer] : null,
        guest: false,
      };
    });
    const onRoster = new Set(roster.map((r) => r.personId));
    for (const mark of marks.values()) {
      if (within || onRoster.has(mark.personId)) continue;
      entries.push({
        personId: mark.personId,
        role: mark.role,
        mark,
        suggested: null,
        guest: true,
      });
    }
    // The grant rules look at the whole group that met: not at a part of it.
    const present = [...marks.values()]
      .filter((m) => m.status === "present")
      .map((m) => ({ activityId: activity.id, personId: m.personId, role: m.role }));
    const inputs = within
      ? []
      : hintInputs([{ ...activity, activityId: activity.id, recorded: marks.size > 0 }], present);
    return {
      view: {
        activity,
        locked,
        open: open && activity.status === "scheduled",
        lockDays: club.attendanceLockDays,
        participants: entries.filter((e) => e.role === "participant"),
        leaders: entries.filter((e) => e.role === "leader"),
        parts: within
          ? await this.groupParts.partsInTx(tx, within)
          : await this.partsOfInTx(tx, activity.id),
        hints: [],
        absenceNotices:
          club.absenceNotices && open && !locked
            ? await absenceNoticesInTx(tx, activity, entries, actorPersonId(context), this.now())
            : null,
      },
      inputs,
    };
  }
}

/** The recorded sessions as the grant plugins' hints need them (who was present). */
function hintInputs(
  sessions: readonly { activityId: string; startsAt: Date; endsAt: Date; recorded: boolean }[],
  present: readonly { activityId: string; personId: string; role: AttendanceRole }[],
): HintInput[] {
  return sessions
    .filter((s) => s.recorded)
    .map((s) => {
      const here = present.filter((p) => p.activityId === s.activityId);
      return {
        activityId: s.activityId,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        participantIds: here.filter((p) => p.role === "participant").map((p) => p.personId),
        leaderIds: here.filter((p) => p.role === "leader").map((p) => p.personId),
      };
    });
}

function countsOf(row: records.ResponseCountRow | undefined): ResponseSummaryView["counts"] {
  if (!row) return { attending: 0, notAttending: 0, notAnswered: 0, roster: 0 };
  return {
    attending: row.attending,
    notAttending: row.notAttending,
    notAnswered: row.roster - row.attending - row.notAttending,
    roster: row.roster,
  };
}

/** A guardian answering for a ward is recorded as acting on their behalf (ADR 0006). */
function onBehalf(context: TenantContext, personId: string): TenantContext {
  if (context.onBehalfOf || context.personId === personId) return context;
  return { ...context, onBehalfOf: personId };
}
