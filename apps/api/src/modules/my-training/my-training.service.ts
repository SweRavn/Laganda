// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25 parts A and C, ADR 0082): a person's own workouts, and the
// clubs' sessions they took part in beside them. The person decides from the
// consent age; below it a parent or legal guardian does. Nobody at a club or
// at the installation reads anything here, and nothing here changes a club's
// attendance or statistics. What says how it felt is sealed with the global
// key and never logged; events and history hold IDs only.
// An exercise at the gym is its name, sealed too and found again by a keyed
// hash of it. A name from a club's training library is copied, so that the
// history reads the same when the person has left or the exercise is gone; a
// name the person wrote is as private as the note.

import { type ActorContext, audit, type Database, type Tx } from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import {
  type AddWorkoutData,
  type AddWorkoutInput,
  AddWorkoutSchema,
  exerciseNameKey,
  type ExerciseSet,
  hasExercises,
  hasSplits,
  TRAINING_CONSENT_TEXT_VERSION,
  TRAINING_WORKOUTS_MAX,
  type TrainingSums,
  type UpdateWorkoutData,
  type UpdateWorkoutInput,
  UpdateWorkoutSchema,
  uuidv7,
  type WorkoutAudience,
  type WorkoutSplit,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { ActivitiesService, TrainingSessionRow } from "../activities/index.ts";
import type { TrainingRights } from "../authorization/index.ts";
import * as repo from "./my-training.repository.ts";
import { openProgramme } from "./programme-content.ts";
import { choiceOf, type DevelopmentChoice } from "./training-development.repository.ts";
import { findProgramme, lockConsent } from "./training-programmes.repository.ts";
import {
  assertMaySayYes,
  audienceOf,
  pickSubject,
  type SubjectView,
  type TrainingAccess,
  trainingSubjects,
} from "./training-subjects.ts";
import {
  EMPTY_PART,
  exerciseAad,
  openWorkoutPart,
  type SealedPart,
  workoutAad,
} from "./workout-parts.ts";
import { tipsFor } from "./workout-sharing.repository.ts";

export interface ExerciseView {
  /** Null, as the name, for whoever may not know what the person calls it. */
  exerciseId: string | null;
  name: string | null;
  fromLibrary: boolean;
  sets: ExerciseSet[];
}

export interface WorkoutView
  extends Omit<repo.WorkoutRow, "sealed" | "exercises" | "splits">, SealedPart {
  exercises?: ExerciseView[];
  /** Forms that have them, on the workout itself. */
  splits?: WorkoutSplit[];
  audience: WorkoutAudience;
  canManage: boolean;
  /** Null also for whoever may not open the programme. */
  programme: repo.WorkoutProgrammeRef | null;
}

/** An exercise one has done, and one of the times. */
export interface ExerciseTimeView {
  id: string;
  workoutId: string;
  startedAt: Date;
  sets: ExerciseSet[];
}
export interface MyExerciseView {
  id: string;
  name: string;
  fromLibrary: boolean;
  last: ExerciseTimeView;
}

/** The titles of the exercises picked in a training library, as the caller may read them there. */
export type LibraryTitles = ReadonlyMap<string, string>;
const NO_TITLES: LibraryTitles = new Map();

export interface TrainingView {
  people: SubjectView[];
  personId: string;
  workouts: WorkoutView[];
  more: boolean;
  sessions: TrainingSessionRow[];
  sums: TrainingSums;
  /** Only about the caller themselves, and when they may turn it on (P3.38 part D). */
  development: { on: boolean } | null;
}

/** Exercises one person is shown; nobody has so many. */
const EXERCISES_MAX = 500;

/** A pool's length and the lengths swum give the distance; other forms have it as entered. */
function distanceOf(data: UpdateWorkoutData | AddWorkoutData): number | null {
  const { poolLengthM, lengths } = data.measures;
  return data.form === "swim" && typeof poolLengthM === "number" && typeof lengths === "number"
    ? poolLengthM * lengths
    : data.distanceM;
}

const timeOf = ({ id, workoutId, startedAt, sets }: repo.ExerciseTimeRow): ExerciseTimeView => ({
  id,
  workoutId,
  startedAt,
  sets,
});

const viewerOf = ({ rights, age }: TrainingAccess) => ({ rights, audience: audienceOf(age) });

export class MyTrainingService {
  private readonly db: Database;
  private readonly encryption: FieldEncryption;
  private readonly activities: ActivitiesService;
  /** FEATURE_MY_TRAINING: off until the installation's DPIA is approved. */
  private readonly switch: Switch;
  private readonly now: () => Date;

  constructor(
    db: Database,
    deps: { encryption: FieldEncryption; activities: ActivitiesService; switchedOn: Switch },
    now?: () => Date,
  ) {
    this.db = db;
    this.encryption = deps.encryption;
    this.activities = deps.activities;
    this.switch = deps.switchedOn;
    this.now = now ?? (() => new Date());
  }

  /** Asked each time: the operators turn it on and off (ADR 0107). */
  get switchedOn(): boolean {
    return isSwitchedOn(this.switch);
  }

  /** The overview of a range: own workouts and the clubs' sessions, beside each other. */
  overview(
    context: ActorContext,
    query: { personId?: string | undefined; from: string; to: string },
  ): Promise<TrainingView> {
    return this.db.withActor(context, async (tx) => {
      const people = await trainingSubjects(tx, actorPersonId(context), this.now(), true);
      const subject = pickSubject(context, people, query.personId);
      const view: TrainingView = {
        people,
        personId: subject.personId,
        workouts: [],
        more: false,
        sessions: [],
        sums: { forms: [], sessions: { count: 0, durationS: 0 } },
        development: null,
      };
      if (!subject.consentedAt) return view;
      if (!context.onBehalfOf) view.development = subject.development ?? null;
      const rows = await repo.workoutsBetween(
        tx,
        subject.personId,
        query,
        TRAINING_WORKOUTS_MAX + 1,
      );
      view.more = rows.length > TRAINING_WORKOUTS_MAX;
      view.workouts = await this.open(tx, rows.slice(0, TRAINING_WORKOUTS_MAX), subject);
      if (rows.length > 0) view.sums.forms = await repo.sumsBetween(tx, subject.personId, query);
      view.sessions = await this.activities.trainingSessionsInTx(tx, subject.personId, query);
      for (const s of view.sessions) {
        if (s.state === "coming") continue;
        view.sums.sessions.count += 1;
        if (!s.allDay) {
          view.sums.sessions.durationS += Math.round(
            (s.endsAt.getTime() - s.startsAt.getTime()) / 1000,
          );
        }
      }
      return view;
    });
  }

  giveConsent(
    context: ActorContext,
    input: { personId?: string | undefined; textVersion: number },
  ): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      const subject = pickSubject(context, await this.people(tx, context), input.personId);
      assertMaySayYes(subject);
      if (input.textVersion !== TRAINING_CONSENT_TEXT_VERSION) {
        throw new DomainError("training_consent_text");
      }
      const id = await repo.giveConsent(tx, {
        personId: subject.personId,
        textVersion: input.textVersion,
        by: actorPersonId(context),
      });
      if (id) await this.record(tx, "training.consent.given", "training_consent", id);
    });
  }

  /** Takes the consent back: every workout and programme is deleted with it. */
  withdraw(context: ActorContext, personId: string | undefined): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      const subject = pickSubject(context, await this.people(tx, context), personId);
      if (!subject.rights.consent) throw new DomainError("training_consent_age");
      // Whoever is adding something is done first, and what they added goes too.
      await lockConsent(tx, subject.personId);
      if (await repo.removeAll(tx, subject.personId)) {
        await this.record(tx, "training.consent.withdrawn", "person", subject.personId);
      }
    });
  }

  list(
    context: ActorContext,
    query: { personId?: string | undefined; cursor?: string | undefined; limit: number },
  ): Promise<{ items: WorkoutView[]; nextCursor: string | null }> {
    return this.db.withActor(context, async (tx) => {
      const subject = pickSubject(context, await this.people(tx, context), query.personId);
      const rows = await repo.workoutPage(
        tx,
        subject.personId,
        query.cursor ?? null,
        query.limit + 1,
      );
      const page = rows.slice(0, query.limit);
      return {
        items: await this.open(tx, page, subject),
        nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
      };
    });
  }

  /** Adds a workout; the same `clientId` again answers with the one that is there. */
  add(
    context: ActorContext,
    input: AddWorkoutInput,
    titles: LibraryTitles = NO_TITLES,
  ): Promise<WorkoutView> {
    return this.db.withActor(context, async (tx) => {
      const data = parseInput(AddWorkoutSchema, input);
      const subject = pickSubject(context, await this.people(tx, context), data.personId);
      if (!subject.rights.manage) throw new DomainError("training_consent_age");
      if (!subject.consentedAt) throw new DomainError("training_consent_required");
      if (data.activityId) await this.requireSession(tx, subject.personId, data.activityId);
      const id = uuidv7();
      const { distanceM, ...values } = await this.values(tx, id, data);
      const created = await repo.insertWorkout(tx, {
        id,
        personId: subject.personId,
        clientId: data.clientId,
        activityId: data.activityId,
        programme: data.programme
          ? await this.programmeOf(tx, subject.personId, data.programme)
          : null,
        tipId:
          data.tipId && (await tipsFor(tx, subject.personId, data.tipId)).length > 0
            ? data.tipId
            : null,
        distanceM,
        ...values,
      });
      if (created) {
        await this.record(tx, "workout.created", "workout", id);
        if (hasExercises(data.form)) {
          created.exercises = await this.exerciseRows(
            tx,
            subject.personId,
            data.exercises ?? [],
            titles,
          );
          await repo.insertExercises(
            tx,
            { id, personId: subject.personId, startedAt: data.startedAt },
            created.exercises,
          );
        }
      }
      const row = created ?? (await repo.findByClientId(tx, subject.personId, data.clientId));
      if (!row) throw new DomainError("not_found");
      return (await this.open(tx, [row], subject))[0]!;
    });
  }

  /** One workout, for a caller whom `workout.read` let in with these rights. */
  get(context: ActorContext, workoutId: string, access: TrainingAccess): Promise<WorkoutView> {
    return this.db.withActor(context, async (tx) => {
      const row = await repo.findWorkout(tx, workoutId);
      if (!row) throw new DomainError("not_found");
      return (await this.open(tx, [row], viewerOf(access)))[0]!;
    });
  }

  update(
    context: ActorContext,
    workoutId: string,
    input: UpdateWorkoutInput,
    access: TrainingAccess,
    titles: LibraryTitles = NO_TITLES,
  ): Promise<WorkoutView> {
    return this.db.withActor(context, async (tx) => {
      const data = parseInput(UpdateWorkoutSchema, input);
      const row = await repo.updateWorkout(tx, {
        id: workoutId,
        ...(await this.values(tx, workoutId, data)),
      });
      if (!row) throw new DomainError("not_found");
      await this.record(tx, "workout.updated", "workout", workoutId);
      if (!hasExercises(data.form)) {
        await repo.deleteExercises(tx, workoutId);
      } else if (data.exercises) {
        // Before the old ones go: they may be what says that a name is from the library.
        row.exercises = await this.exerciseRows(tx, row.personId, data.exercises, titles);
        await repo.deleteExercises(tx, workoutId);
        await repo.insertExercises(
          tx,
          { id: workoutId, personId: row.personId, startedAt: data.startedAt },
          row.exercises,
        );
      } else {
        await repo.moveExercises(tx, workoutId, data.startedAt);
        row.exercises = (await repo.findWorkout(tx, workoutId))?.exercises ?? [];
      }
      return (await this.open(tx, [row], viewerOf(access)))[0]!;
    });
  }

  remove(context: ActorContext, workoutId: string): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      if (!(await repo.deleteWorkout(tx, workoutId))) throw new DomainError("not_found");
      await this.record(tx, "workout.deleted", "workout", workoutId);
    });
  }

  /** Every exercise the person has done, with the last time. */
  exercises(
    context: ActorContext,
    personId: string | undefined,
  ): Promise<{ personId: string; items: MyExerciseView[] }> {
    return this.db.withActor(context, async (tx) => {
      const subject = pickSubject(context, await this.people(tx, context), personId);
      const rows = await repo.exercisesOf(tx, subject.personId, {
        onlyLibrary: !subject.rights.personal,
        limit: EXERCISES_MAX,
      });
      const items: MyExerciseView[] = [];
      for (const row of rows) {
        items.push({
          id: row.exerciseKey,
          name: await this.exerciseName(tx, row),
          fromLibrary: row.fromLibrary,
          last: timeOf(row),
        });
      }
      return { personId: subject.personId, items };
    });
  }

  /** The times one exercise was done, newest first. */
  progress(
    context: ActorContext,
    exerciseId: string,
    query: { personId?: string | undefined; cursor?: string | undefined; limit: number },
  ): Promise<{
    personId: string;
    exercise: Omit<MyExerciseView, "last">;
    items: ExerciseTimeView[];
    nextCursor: string | null;
  }> {
    return this.db.withActor(context, async (tx) => {
      const subject = pickSubject(context, await this.people(tx, context), query.personId);
      const rows = await repo.exerciseTimes(tx, subject.personId, exerciseId, {
        onlyLibrary: !subject.rights.personal,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const [first] = rows;
      if (!first) throw new DomainError("not_found");
      const page = rows.slice(0, query.limit);
      return {
        personId: subject.personId,
        exercise: {
          id: exerciseId,
          name: await this.exerciseName(tx, first),
          fromLibrary: first.fromLibrary,
        },
        items: page.map(timeOf),
        nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
      };
    });
  }

  /**
   * Everything, for a "Download my data" file (never logged), as the one who
   * asked for the file may read it: a guardian's is without the note of a
   * child who decides for themselves. Null without a consent, or for others.
   */
  async exportInTx(
    tx: Tx,
    personId: string,
    requesterId: string,
  ): Promise<{
    textVersion: number;
    consentedAt: Date;
    workouts: WorkoutView[];
    /** Only in one's own file: a guardian is not told that it is on. */
    development: DevelopmentChoice | null;
  } | null> {
    const subjects = await this.subjects(tx, requesterId);
    const subject = subjects.find((s) => s.personId === personId);
    const consent = subject ? await repo.consentOf(tx, personId) : null;
    if (!subject || !consent) return null;
    const workouts: WorkoutView[] = [];
    let cursor: string | null = null;
    do {
      const rows: repo.WorkoutRow[] = await repo.workoutPage(tx, personId, cursor, 500, true);
      workouts.push(...(await this.open(tx, rows, subject)));
      cursor = rows.length === 500 ? rows.at(-1)!.id : null;
    } while (cursor);
    return {
      ...consent,
      workouts,
      development: subject.self ? await choiceOf(tx, personId) : null,
    };
  }

  /** The caller and the children whose training they reach, with what they may do. */
  private people(tx: Tx, context: ActorContext): Promise<SubjectView[]> {
    return this.subjects(tx, actorPersonId(context));
  }

  private subjects(tx: Tx, viewerId: string): Promise<SubjectView[]> {
    return trainingSubjects(tx, viewerId, this.now());
  }

  /** The programme's session it was done from; null when it is not (any more) the person's. */
  private async programmeOf(
    tx: Tx,
    personId: string,
    asked: repo.WorkoutProgrammeRef,
  ): Promise<repo.WorkoutProgrammeRef | null> {
    const row = await findProgramme(tx, asked.programmeId, personId);
    if (!row) return null;
    const { sessions } = await openProgramme(this.encryption, tx, row);
    return sessions.some((s) => s.id === asked.sessionId) ? asked : null;
  }

  /** A result of one's own needs a session one took part in. */
  private async requireSession(tx: Tx, personId: string, activityId: string): Promise<void> {
    const sessions = await this.activities.trainingSessionsInTx(
      tx,
      personId,
      {
        from: "1950-01-01T00:00:00Z",
        to: new Date(this.now().getTime() + 86_400_000).toISOString(),
      },
      activityId,
    );
    if (sessions.length === 0) throw new DomainError("training_session_unknown");
  }

  private async values(tx: Tx, id: string, data: UpdateWorkoutData | AddWorkoutData) {
    const part: SealedPart = {
      title: data.title || null,
      note: data.note || null,
      feeling: data.feeling,
      pulse: data.pulse,
    };
    const empty = Object.values(part).every((v) => v === null);
    return {
      form: data.form,
      startedAt: data.startedAt,
      timeZone: data.timeZone,
      durationS: data.durationS,
      distanceM: distanceOf(data),
      climbM: data.climbM,
      measures: data.measures,
      // Left out: as they are, but for a form that has none.
      splits: hasSplits(data.form) ? data.splits : null,
      sealed: empty
        ? null
        : await this.encryption.encrypt(tx, null, JSON.stringify(part), workoutAad(id)),
    };
  }

  /** The exercises as they are kept: named, sealed and with the key they are found by. */
  private async exerciseRows(
    tx: Tx,
    personId: string,
    exercises: NonNullable<UpdateWorkoutData["exercises"]>,
    titles: LibraryTitles,
  ): Promise<repo.ExerciseRow[]> {
    if (exercises.length === 0) return [];
    const named = exercises.map(({ name, library, sets }) => {
      const title = library ? titles.get(library.itemId) : undefined;
      return { name: title ?? name, title, sets, key: this.exerciseKey(personId, title ?? name) };
    });
    // Chosen again among one's own: still the library's word, wherever one is a member now.
    const known = await repo.knownFromLibrary(
      tx,
      personId,
      named.map((e) => e.key),
    );
    const ids = named.map(() => uuidv7());
    const sealed = await this.encryption.encryptMany(
      tx,
      null,
      named.map((e, i) => ({ plaintext: e.name, aad: exerciseAad(ids[i]!) })),
    );
    return named.map((e, i) => ({
      id: ids[i]!,
      exerciseKey: e.key,
      fromLibrary: e.title !== undefined || known.has(e.key),
      sealedName: sealed[i]!,
      sets: e.sets,
    }));
  }

  /**
   * The same for the same person's same name: somebody who reads the database
   * must not find others by writing a name of their own. Written as a UUID (v8).
   */
  private exerciseKey(personId: string, name: string): string {
    const hash = Buffer.from(
      this.encryption.blindIndex("workout_exercise", `${personId}:${exerciseNameKey(name)}`),
      "base64url",
    );
    hash[6] = (hash[6]! & 0x0f) | 0x80;
    hash[8] = (hash[8]! & 0x3f) | 0x80;
    return hash
      .toString("hex", 0, 16)
      .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  }

  private exerciseName(tx: Tx, row: repo.ExerciseRow): Promise<string> {
    return this.encryption.decrypt(tx, row.sealedName, exerciseAad(row.id));
  }

  private async exerciseViews(
    tx: Tx,
    rows: readonly repo.ExerciseRow[],
    personal: boolean,
  ): Promise<ExerciseView[]> {
    const views: ExerciseView[] = [];
    for (const row of rows) {
      const shown = personal || row.fromLibrary;
      views.push({
        exerciseId: shown ? row.exerciseKey : null,
        name: shown ? await this.exerciseName(tx, row) : null,
        fromLibrary: row.fromLibrary,
        sets: row.sets,
      });
    }
    return views;
  }

  private async open(
    tx: Tx,
    rows: readonly repo.WorkoutRow[],
    access: { rights: TrainingRights; audience: WorkoutAudience },
  ): Promise<WorkoutView[]> {
    const views: WorkoutView[] = [];
    for (const { sealed, exercises, splits, ...row } of rows) {
      const part = sealed ? await openWorkoutPart(this.encryption, tx, row.id, sealed) : EMPTY_PART;
      views.push({
        ...row,
        ...part,
        // From 13 the guardians get what was done, not how it felt.
        ...(access.rights.personal ? {} : { note: null, feeling: null, pulse: null }),
        audience: access.audience,
        canManage: access.rights.manage,
        programme: access.rights.personal ? row.programme : null,
        ...(exercises
          ? { exercises: await this.exerciseViews(tx, exercises, access.rights.personal) }
          : {}),
        ...(splits !== undefined && hasSplits(row.form) ? { splits: splits ?? [] } : {}),
      });
    }
    return views;
  }

  private record(
    tx: Tx,
    action:
      | "training.consent.given"
      | "training.consent.withdrawn"
      | "workout.created"
      | "workout.updated"
      | "workout.deleted",
    resourceType: string,
    resourceId: string,
  ): Promise<void> {
    return audit.record(tx, { action, resourceType, resourceId });
  }
}
