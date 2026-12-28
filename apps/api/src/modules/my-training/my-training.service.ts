// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25 part A, ADR 0082): a person's own workouts, and the
// clubs' sessions they took part in beside them. The person decides from the
// consent age; below it a parent or legal guardian does. Nobody at a club or
// at the installation reads anything here, and nothing here changes a club's
// attendance or statistics. What says how it felt is sealed with the global
// key and never logged; events and history hold IDs only.

import { type ActorContext, audit, type Database, type Tx } from "@laganda/db";
import {
  type AddWorkoutData,
  type AddWorkoutInput,
  AddWorkoutSchema,
  FEELINGS,
  TRAINING_CONSENT_TEXT_VERSION,
  TRAINING_WORKOUTS_MAX,
  type TrainingSums,
  type UpdateWorkoutData,
  type UpdateWorkoutInput,
  UpdateWorkoutSchema,
  uuidv7,
  type WorkoutAudience,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { ActivitiesService, TrainingSessionRow } from "../activities/index.ts";
import {
  guardiansSeeTraining,
  trainingAge,
  type TrainingRights,
  trainingRights,
} from "../authorization/index.ts";
import * as repo from "./my-training.repository.ts";

/** What is sealed: how it felt, in one's own words and numbers. */
interface SealedPart {
  title: string | null;
  note: string | null;
  feeling: string | null;
  pulse: number | null;
}

export interface WorkoutView extends Omit<repo.WorkoutRow, "sealed">, SealedPart {
  audience: WorkoutAudience;
  canManage: boolean;
}

export interface SubjectView {
  personId: string;
  self: boolean;
  consentedAt: Date | null;
  audience: WorkoutAudience;
  rights: TrainingRights;
}

export interface TrainingView {
  people: SubjectView[];
  personId: string;
  workouts: WorkoutView[];
  more: boolean;
  sessions: TrainingSessionRow[];
  sums: TrainingSums;
}

/** The seal names its row: a merge of duplicate people moves the row and keeps it readable. */
const aadOf = (id: string) => `workouts:${id}`;

const EMPTY: SealedPart = { title: null, note: null, feeling: null, pulse: null };

/** A pool's length and the lengths swum give the distance; other forms have it as entered. */
function distanceOf(data: UpdateWorkoutData | AddWorkoutData): number | null {
  const { poolLengthM, lengths } = data.measures;
  return data.form === "swim" && typeof poolLengthM === "number" && typeof lengths === "number"
    ? poolLengthM * lengths
    : data.distanceM;
}

export class MyTrainingService {
  private readonly db: Database;
  private readonly encryption: FieldEncryption;
  private readonly activities: ActivitiesService;
  /** FEATURE_MY_TRAINING: off until the installation's DPIA is approved. */
  readonly switchedOn: boolean;
  private readonly now: () => Date;

  constructor(
    db: Database,
    deps: { encryption: FieldEncryption; activities: ActivitiesService; switchedOn: boolean },
    now?: () => Date,
  ) {
    this.db = db;
    this.encryption = deps.encryption;
    this.activities = deps.activities;
    this.switchedOn = deps.switchedOn;
    this.now = now ?? (() => new Date());
  }

  /** The overview of a range: own workouts and the clubs' sessions, beside each other. */
  overview(
    context: ActorContext,
    query: { personId?: string | undefined; from: string; to: string },
  ): Promise<TrainingView> {
    return this.db.withActor(context, async (tx) => {
      const people = await this.people(tx, context);
      const subject = this.pick(context, people, query.personId);
      const view: TrainingView = {
        people,
        personId: subject.personId,
        workouts: [],
        more: false,
        sessions: [],
        sums: { forms: [], sessions: { count: 0, durationS: 0 } },
      };
      if (!subject.consentedAt) return view;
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
      const subject = this.pick(context, await this.people(tx, context), input.personId);
      if (!subject.rights.consent) throw new DomainError("training_consent_age");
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

  /** Takes the consent back: every workout is deleted with it. */
  withdraw(context: ActorContext, personId: string | undefined): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      const subject = this.pick(context, await this.people(tx, context), personId);
      if (!subject.rights.consent) throw new DomainError("training_consent_age");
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
      const subject = this.pick(context, await this.people(tx, context), query.personId);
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
  add(context: ActorContext, input: AddWorkoutInput): Promise<WorkoutView> {
    return this.db.withActor(context, async (tx) => {
      const data = parseInput(AddWorkoutSchema, input);
      const subject = this.pick(context, await this.people(tx, context), data.personId);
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
        distanceM,
        ...values,
      });
      if (created) await this.record(tx, "workout.created", "workout", id);
      const row = created ?? (await repo.findByClientId(tx, subject.personId, data.clientId));
      if (!row) throw new DomainError("not_found");
      return (await this.open(tx, [row], subject))[0]!;
    });
  }

  /** One workout, for a caller whom `workout.read` let in with these rights. */
  get(
    context: ActorContext,
    workoutId: string,
    access: { rights: TrainingRights; age: number | null },
  ): Promise<WorkoutView> {
    return this.db.withActor(context, async (tx) => {
      const row = await repo.findWorkout(tx, workoutId);
      if (!row) throw new DomainError("not_found");
      return (await this.open(tx, [row], this.accessOf(access)))[0]!;
    });
  }

  update(
    context: ActorContext,
    workoutId: string,
    input: UpdateWorkoutInput,
    access: { rights: TrainingRights; age: number | null },
  ): Promise<WorkoutView> {
    return this.db.withActor(context, async (tx) => {
      const data = parseInput(UpdateWorkoutSchema, input);
      const row = await repo.updateWorkout(tx, {
        id: workoutId,
        ...(await this.values(tx, workoutId, data)),
      });
      if (!row) throw new DomainError("not_found");
      await this.record(tx, "workout.updated", "workout", workoutId);
      return (await this.open(tx, [row], this.accessOf(access)))[0]!;
    });
  }

  remove(context: ActorContext, workoutId: string): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      if (!(await repo.deleteWorkout(tx, workoutId))) throw new DomainError("not_found");
      await this.record(tx, "workout.deleted", "workout", workoutId);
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
  ): Promise<{ textVersion: number; consentedAt: Date; workouts: WorkoutView[] } | null> {
    const subjects = await this.subjects(tx, requesterId);
    const subject = subjects.find((s) => s.personId === personId);
    const consent = subject ? await repo.consentOf(tx, personId) : null;
    if (!subject || !consent) return null;
    const workouts: WorkoutView[] = [];
    let cursor: string | null = null;
    do {
      const rows: repo.WorkoutRow[] = await repo.workoutPage(tx, personId, cursor, 500);
      workouts.push(...(await this.open(tx, rows, subject)));
      cursor = rows.length === 500 ? rows.at(-1)!.id : null;
    } while (cursor);
    return { ...consent, workouts };
  }

  /** The caller and the children whose training they reach, with what they may do. */
  private people(tx: Tx, context: ActorContext): Promise<SubjectView[]> {
    return this.subjects(tx, actorPersonId(context));
  }

  private async subjects(tx: Tx, viewerId: string): Promise<SubjectView[]> {
    return (await repo.subjectsOf(tx, viewerId)).flatMap((s) => {
      const age = trainingAge(s.birthDate, this.now());
      const rights = trainingRights({ self: s.self, guardian: !s.self, age });
      return rights.read
        ? [
            {
              personId: s.personId,
              self: s.self,
              consentedAt: s.consentedAt,
              ...this.accessOf({ rights, age }),
            },
          ]
        : [];
    });
  }

  /** Whose training is asked for: the child one acts for, else as asked, else one's own. */
  private pick(
    context: ActorContext,
    people: readonly SubjectView[],
    asked: string | undefined,
  ): SubjectView {
    const acting = context.onBehalfOf ?? null;
    if (acting && asked && asked !== acting) throw new DomainError("not_found");
    const personId = acting ?? asked ?? actorPersonId(context);
    const subject = people.find((p) => p.personId === personId);
    if (!subject) throw new DomainError("not_found");
    return subject;
  }

  private accessOf(access: { rights: TrainingRights; age: number | null }): {
    rights: TrainingRights;
    audience: WorkoutAudience;
  } {
    return {
      rights: access.rights,
      audience: !guardiansSeeTraining(access.age)
        ? "self"
        : trainingRights({ self: false, guardian: true, age: access.age }).personal
          ? "guardians"
          : "guardians_limited",
    };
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
      sealed: empty
        ? null
        : await this.encryption.encrypt(tx, null, JSON.stringify(part), aadOf(id)),
    };
  }

  private async open(
    tx: Tx,
    rows: readonly repo.WorkoutRow[],
    access: { rights: TrainingRights; audience: WorkoutAudience },
  ): Promise<WorkoutView[]> {
    const views: WorkoutView[] = [];
    for (const { sealed, ...row } of rows) {
      const part = sealed ? await this.unseal(tx, row.id, sealed) : EMPTY;
      views.push({
        ...row,
        ...part,
        // From 13 the guardians get what was done, not how it felt.
        ...(access.rights.personal ? {} : { note: null, feeling: null, pulse: null }),
        audience: access.audience,
        canManage: access.rights.manage,
      });
    }
    return views;
  }

  private async unseal(tx: Tx, id: string, sealed: string): Promise<SealedPart> {
    const value = JSON.parse(
      await this.encryption.decrypt(tx, sealed, aadOf(id)),
    ) as Partial<SealedPart>;
    return {
      title: typeof value.title === "string" ? value.title : null,
      note: typeof value.note === "string" ? value.note : null,
      feeling: (FEELINGS as readonly unknown[]).includes(value.feeling) ? value.feeling! : null,
      pulse: typeof value.pulse === "number" ? value.pulse : null,
    };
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
