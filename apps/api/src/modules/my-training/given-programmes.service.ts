// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes that a leader gives, to a team or to one person (P3.38
// part B, ADR 0100; docs/dpia-my-training.md, section 12).
// - What was given is the club's; whoever adds it gets a copy of their own.
//   The copy never changes by itself: when the leader has changed the
//   programme the person may add it again, and until then has what they chose.
// - One for one person is a consent (its own text). Deleting the copy takes it
//   back, and what the leader has goes with it. No list, log or number tells
//   anybody else that it was there.
// - The leader is never told who has not added a programme, put it aside or
//   done a session of it.
// Written to people outside a chat by the chat's rules (background check, muting).

import {
  type ActorContext,
  audit,
  type Database,
  outbox,
  sql,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type AddGivenProgrammeInput,
  type AuditAction,
  type GiveProgrammeInput,
  GiveProgrammeSchema,
  PERSON_PROGRAMME_TEXT_VERSION,
  plannedWeeks,
  type ProgrammeContent,
  programmeMediaIds,
  TRAINING_MEDIA_LIMITS,
  TRAINING_PROGRAMME_LIMITS,
  type TrainingMedia,
  type UpdateClubTrainingSettingsInput,
  type UpdateGivenProgrammeInput,
  UpdateGivenProgrammeSchema,
  uuidv7,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { ChatService } from "../chat/index.ts";
import type { PrivacyAssessmentsService } from "../privacy/index.ts";
import type { TrainingLibraryService } from "../training-library/index.ts";
import * as repo from "./given-programmes.repository.ts";
import { openHead, openProgramme, sealHead, sealProgramme } from "./programme-content.ts";
import { givenMediaView, trainingMediaView } from "./training-media-view.ts";
import { lockConsent } from "./training-programmes.repository.ts";
import {
  assertMaySayYes,
  pickSubject,
  type SubjectView,
  trainingSubjects,
} from "./training-subjects.ts";
import { teamParticipants } from "./workout-sharing.repository.ts";

export interface GivenHead extends repo.GivenRow {
  title: string;
  sessions: number;
}
export interface GivenWhole extends GivenHead {
  content: ProgrammeContent;
  media: TrainingMedia[];
}
/** The group of an address, which its policy has looked at. */
export interface GivenGroup {
  clubId: string;
  groupId: string;
}

const libraryItems = (content: ProgrammeContent) =>
  content.sessions.flatMap((s) => s.exercises.flatMap((e) => (e.library ? [e.library] : [])));

/**
 * The audit event of something that was given to one person is not the club's
 * to find (R9): it is written without the club, like the person's own.
 */
export async function recordGiven(
  tx: Tx,
  toOne: boolean,
  event: { action: AuditAction; resourceType: string; resourceId: string },
): Promise<void> {
  if (!toOne) return audit.record(tx, event);
  const { rows } = await tx.execute<{ club: string }>(sql`
    SELECT coalesce(current_setting('app.club_id', true), '') AS club,
      set_config('app.club_id', '', true)`);
  await audit.record(tx, event);
  await tx.execute(sql`SELECT set_config('app.club_id', ${rows[0]!.club}, true)`);
}

export class GivenProgrammesService {
  private readonly db: Database;
  private readonly encryption: FieldEncryption;
  private readonly storage: ObjectStorage | null;
  private readonly chat: ChatService;
  private readonly library: TrainingLibraryService;
  private readonly assessments: PrivacyAssessmentsService;
  /** FEATURE_MY_TRAINING. */
  private readonly switch: Switch;

  constructor(
    db: Database,
    deps: {
      encryption: FieldEncryption;
      storage: ObjectStorage | null;
      chat: ChatService;
      library: TrainingLibraryService;
      assessments: PrivacyAssessmentsService;
      switchedOn: Switch;
    },
  ) {
    this.db = db;
    this.encryption = deps.encryption;
    this.storage = deps.storage;
    this.chat = deps.chat;
    this.library = deps.library;
    this.assessments = deps.assessments;
    this.switch = deps.switchedOn;
  }

  /** Asked each time: the operators turn it on and off (ADR 0107). */
  get switchedOn(): boolean {
    return isSwitchedOn(this.switch);
  }

  // --- The club's switch for programmes to one person ------------------------------------------

  personProgrammesOn(context: TenantContext): Promise<boolean> {
    return this.db.withTenant(context, (tx) => repo.personProgrammesOn(tx, context.clubId));
  }

  /** Off ends all reading but the persons' own copies, at the next request. */
  async switchPersonProgrammes(
    context: TenantContext,
    on: boolean,
    withoutAssessment: UpdateClubTrainingSettingsInput["withoutAssessment"],
  ): Promise<void> {
    const { clubId } = context;
    await this.db.withTenant(context, async (tx) => {
      if ((await repo.personProgrammesOn(tx, clubId)) === on) return;
      if (on) {
        await this.assessments.turnOnInTx(tx, context, "person_programmes", withoutAssessment);
      }
      await repo.setPersonProgrammesOn(tx, clubId, on);
      await audit.record(tx, {
        action: "club.person_programmes.changed",
        resourceType: "club",
        resourceId: clubId,
        changedFields: ["person_programmes_on"],
      });
    });
  }

  // --- Given ------------------------------------------------------------------------------------

  /** To the team, or to one who takes part in it. The same `clientId` again: the one that is there. */
  async give(
    context: TenantContext,
    group: GivenGroup,
    personId: string | null,
    input: GiveProgrammeInput,
  ): Promise<string> {
    const { clientId, content } = parseInput(GiveProgrammeSchema, input);
    const { clubId, groupId } = group;
    const me = actorPersonId(context);
    await this.requireLibrary(context, content, []);
    return this.db.withTenant(context, async (tx) => {
      if (personId && !(await repo.personProgrammesOn(tx, clubId))) {
        throw new DomainError("person_programmes_off");
      }
      const there = await repo.givenByClientId(tx, me, clientId);
      if (there) return there;
      const to = await teamParticipants(tx, groupId, personId ? [personId] : null);
      if (personId && (to.length === 0 || personId === me)) {
        throw new DomainError("given_programme_people");
      }
      await this.requireMayWriteTo(tx, clubId, me, to);
      const id = uuidv7();
      const inserted = await repo.insertGiven(tx, {
        id,
        clubId,
        groupId,
        authorId: me,
        forPersonId: personId,
        clientId,
        sealed: await sealProgramme(this.encryption, tx, id, content, "given_programmes"),
        sealedHead: await sealHead(this.encryption, tx, id, content),
        weeks: plannedWeeks(content),
      });
      if (!inserted) throw new DomainError("given_programmes_full");
      await this.useMedia(tx, id, content);
      // Archived, or a kind of group that nobody trains with: it opens for nobody.
      if ((await repo.openGiven(tx, [id])).length === 0) {
        throw new DomainError("given_programme_group");
      }
      await recordGiven(tx, personId !== null, {
        action: "given_programme.given",
        resourceType: "given_programme",
        resourceId: id,
      });
      await outbox.publish(tx, "given_programme.given", { clubId, givenProgrammeId: id });
      return id;
    });
  }

  /** Over `revision`. Copies stay as they are; those it is for are told, as when it came. */
  async change(
    context: TenantContext,
    id: string,
    input: UpdateGivenProgrammeInput,
  ): Promise<void> {
    const { revision, content } = parseInput(UpdateGivenProgrammeSchema, input);
    const { clubId } = context;
    const me = actorPersonId(context);
    const before = await this.whole(context, id);
    await this.requireLibrary(context, content, libraryItems(before.content));
    await this.db.withTenant(context, async (tx) => {
      const toOne = before.forPersonId !== null;
      const to = await teamParticipants(
        tx,
        before.groupId,
        before.forPersonId ? [before.forPersonId] : null,
      );
      await this.requireMayWriteTo(tx, clubId, me, to);
      const changed = await repo.updateGiven(tx, {
        id,
        revision,
        sealed: await sealProgramme(this.encryption, tx, id, content, "given_programmes"),
        sealedHead: await sealHead(this.encryption, tx, id, content),
        weeks: plannedWeeks(content),
      });
      if (!changed) {
        // The same change sent again, by a phone that never got the answer.
        const same = JSON.stringify(before.content) === JSON.stringify(content);
        if (before.revision === revision + 1 && same) return;
        throw new DomainError("given_programme_changed");
      }
      await this.useMedia(tx, id, content);
      await recordGiven(tx, toOne, {
        action: "given_programme.changed",
        resourceType: "given_programme",
        resourceId: id,
      });
      await outbox.publish(tx, "given_programme.changed", { clubId, givenProgrammeId: id });
    });
  }

  takeBack(context: TenantContext, id: string, toOne: boolean): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      if (!(await repo.takeBack(tx, id))) throw new DomainError("not_found");
      await recordGiven(tx, toOne, {
        action: "given_programme.taken_back",
        resourceType: "given_programme",
        resourceId: id,
      });
    });
  }

  // --- Read ---------------------------------------------------------------------------------------

  /** A team's, for its leaders; or those the caller has given single persons in it. */
  list(
    context: TenantContext,
    group: GivenGroup,
    toOnes: boolean,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ on: boolean; items: GivenHead[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const on = !toOnes || (await repo.personProgrammesOn(tx, group.clubId));
      if (!on) return { on, items: [], nextCursor: null };
      const ids = await repo.givenPage(tx, group, toOnes ? actorPersonId(context) : null, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      const shown = ids.slice(0, page.limit);
      return {
        on,
        items: await this.heads(tx, await repo.openGiven(tx, shown)),
        nextCursor: ids.length > page.limit ? shown.at(-1)! : null,
      };
    });
  }

  /** What somebody has got and not added, the latest first; also what they put aside. */
  mine(
    context: ActorContext,
    personId: string | undefined,
  ): Promise<{ subject: SubjectView; items: GivenHead[] }> {
    return this.db.withActor(context, async (tx) => {
      const subject = await this.subject(tx, context, personId);
      const rows = await repo.openGiven(tx, await repo.waitingFor(tx, subject.personId));
      const items = rows.filter((r) => r.recipients.includes(subject.personId));
      return { subject, items: await this.heads(tx, items) };
    });
  }

  whole(context: ActorContext, id: string): Promise<GivenWhole> {
    return this.db.withActor(context, async (tx) => {
      const { row, content } = await this.openInTx(tx, id);
      const media = await repo.mediaOfGiven(tx, id);
      const me = actorPersonId(context);
      return {
        ...row,
        title: content.title,
        sessions: content.sessions.length,
        content,
        media: media.map((m) =>
          (m.personId === me ? trainingMediaView : givenMediaView)(this.storage, m),
        ),
      };
    });
  }

  // --- The person's answer --------------------------------------------------------------------------

  /** Adds it, or takes the leader's change into the copy that is there. Answers with the copy's ID. */
  add(context: ActorContext, id: string, input: AddGivenProgrammeInput): Promise<string> {
    return this.db.withActor(context, async (tx) => {
      const { row, content, subject } = await this.openFor(tx, context, id, input.personId);
      const { personId } = subject;
      const toOne = row.forPersonId !== null;
      if (!(toOne ? subject.rights.consent : subject.rights.manage)) {
        throw new DomainError("training_consent_age");
      }
      if (toOne) assertMaySayYes(subject);
      if (toOne && input.textVersion !== PERSON_PROGRAMME_TEXT_VERSION) {
        throw new DomainError("given_programme_text");
      }
      if (!subject.consentedAt || !(await lockConsent(tx, personId))) {
        throw new DomainError("training_consent_required");
      }
      if (row.revision !== input.revision) throw new DomainError("given_programme_changed");
      const there = await repo.copyOf(tx, personId, id);
      if (there?.revision === row.revision) return there.id;
      const copyId = there?.id ?? uuidv7();
      const copy: repo.NewCopy = {
        id: copyId,
        personId,
        sealed: await sealProgramme(this.encryption, tx, copyId, content),
        from: row,
      };
      if (there) await repo.replaceCopy(tx, copy);
      else if (!(await repo.insertCopy(tx, copy, TRAINING_PROGRAMME_LIMITS.perPerson))) {
        throw new DomainError("training_programmes_full");
      }
      if (!(await repo.copyMedia(tx, row, copyId))) {
        throw new DomainError("given_programme_changed");
      }
      await repo.putAnswer(tx, {
        givenId: id,
        personId,
        answer: "added",
        programmeId: copyId,
        textVersion: toOne ? PERSON_PROGRAMME_TEXT_VERSION : null,
        by: actorPersonId(context),
      });
      await audit.record(tx, {
        action: "given_programme.added",
        resourceType: "training_programme",
        resourceId: copyId,
      });
      return copyId;
    });
  }

  /** "Inte nu". No leader is told. One that is added is not put aside: its copy is deleted. */
  putAside(context: ActorContext, id: string, personId: string | undefined): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      const { row, subject } = await this.openFor(tx, context, id, personId);
      if (!subject.rights.manage) throw new DomainError("training_consent_age");
      if (row.answers.some((a) => a.personId === subject.personId)) return;
      await repo.putAnswer(tx, {
        givenId: id,
        personId: subject.personId,
        answer: "put_aside",
        programmeId: null,
        textVersion: null,
        by: actorPersonId(context),
      });
    });
  }

  // --- "Download my data" ------------------------------------------------------------------------------

  /** What somebody has given in a club, for themselves: never to whom, or whether it was added. */
  async exportInTx(tx: Tx, clubId: string, personId: string) {
    const given = [];
    for (const row of await repo.writtenGiven(tx, clubId, personId)) {
      given.push({
        id: row.id,
        groupId: row.groupId,
        toOne: row.toOne,
        givenAt: row.createdAt,
        content: await openProgramme(this.encryption, tx, row, "given_programmes"),
      });
    }
    return given;
  }

  /** What they have answered to what they got, in every club; null for others' files. */
  async exportAnswersInTx(tx: Tx, personId: string, requesterId: string) {
    const people = await trainingSubjects(tx, requesterId, new Date());
    return people.some((s) => s.personId === personId) ? await repo.answersOf(tx, personId) : null;
  }

  // ---------------------------------------------------------------------------------------------------

  private async openInTx(
    tx: Tx,
    id: string,
  ): Promise<{ row: repo.GivenRow; content: ProgrammeContent }> {
    const [row] = await repo.openGiven(tx, [id], true);
    if (!row?.sealed) throw new DomainError("not_found");
    const sealed = { id, sealed: row.sealed };
    return { row, content: await openProgramme(this.encryption, tx, sealed, "given_programmes") };
  }

  /** For whom it is, not only somebody who reads it. */
  private async openFor(tx: Tx, context: ActorContext, id: string, personId: string | undefined) {
    const subject = await this.subject(tx, context, personId);
    const { row, content } = await this.openInTx(tx, id);
    if (!row.recipients.includes(subject.personId)) throw new DomainError("not_found");
    return { row, content, subject };
  }

  private async subject(
    tx: Tx,
    context: ActorContext,
    personId: string | undefined,
  ): Promise<SubjectView> {
    const people = await trainingSubjects(tx, actorPersonId(context), new Date());
    return pickSubject(context, people, personId);
  }

  private async heads(tx: Tx, rows: readonly repo.GivenRow[]): Promise<GivenHead[]> {
    const heads: GivenHead[] = [];
    for (const row of rows) heads.push({ ...row, ...(await openHead(this.encryption, tx, row)) });
    return heads;
  }

  private requireMayWriteTo(tx: Tx, clubId: string, me: string, to: readonly string[]) {
    return this.chat.requireMayWriteToInTx(
      tx,
      clubId,
      me,
      to.filter((p) => p !== me),
    );
  }

  /** Exercises from this club's library, that the leader reads there; what was in it stays. */
  private async requireLibrary(
    context: TenantContext,
    content: ProgrammeContent,
    before: readonly { itemId: string }[],
  ): Promise<void> {
    const had = new Set(before.map((b) => b.itemId));
    const picked = libraryItems(content).filter((l) => !had.has(l.itemId));
    if (picked.length === 0) return;
    const ids = [...new Set(picked.map((l) => l.itemId))];
    const found = await this.library.exerciseTitles(context, ids);
    if (picked.some((l) => l.clubId !== context.clubId || !found.has(l.itemId))) {
      throw new DomainError("training_exercise_unknown");
    }
  }

  /** The giver's own pictures and films, or the whole is refused. */
  private async useMedia(tx: Tx, id: string, content: ProgrammeContent): Promise<void> {
    const ids = programmeMediaIds(content);
    const media = new Map((await repo.useMedia(tx, id, ids)).map((m) => [m.id, m]));
    if (ids.some((m) => !media.has(m))) throw new DomainError("training_media_unknown");
    if ([...media.values()].some((m) => m.byMinor)) {
      throw new DomainError("training_media_shows_person");
    }
    for (const exercise of content.sessions.flatMap((s) => s.exercises)) {
      const films = exercise.media.filter((m) => media.get(m.mediaId)?.kind === "film").length;
      if (
        films > TRAINING_MEDIA_LIMITS.filmsPerExercise ||
        exercise.media.length - films > TRAINING_MEDIA_LIMITS.picturesPerExercise
      ) {
        throw new DomainError("training_media_unknown");
      }
    }
  }
}
