// SPDX-License-Identifier: AGPL-3.0-only
// One's own training programmes (P3.38 part A, ADR 0100), with their pictures
// and films. Who writes and reads follows the consent and the age as for the
// workouts, with two differences: from the consent age a guardian learns that
// there is a programme and nothing more, and below it only a guardian adds
// pictures and films. The content is sealed; no title, text or address is
// logged, in an event or in the audit log.
// A picture or film is a row first, then a file that the client sends to the
// storage itself, then looked at by the worker. It is loose until a programme
// is saved with it, and goes with its files when it is taken out.

import { type ActorContext, audit, type Database, outbox, type Tx } from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type AddTrainingMediaInput,
  AddTrainingMediaSchema,
  type AddTrainingProgrammeInput,
  AddTrainingProgrammeSchema,
  type FriendProgrammeOrigin,
  type GivenMediaPage,
  type ProgrammeContent,
  programmeMediaIds,
  TRAINING_MEDIA_LIMITS,
  TRAINING_MEDIA_UPLOAD_SECONDS,
  TRAINING_PROGRAMME_LIMITS,
  type TrainingMedia,
  type TrainingMediaUpload,
  trainingMediaUploadKey,
  type TrainingProgramme,
  type TrainingProgrammes,
  type UpdateTrainingProgrammeInput,
  UpdateTrainingProgrammeSchema,
  uuidv7,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import { PersonPresenter, type TrainingRights } from "../authorization/index.ts";
import { openProgramme, sealProgramme } from "./programme-content.ts";
import { givenMediaView, trainingMediaView } from "./training-media-view.ts";
import * as repo from "./training-programmes.repository.ts";
import {
  audienceOf,
  pickSubject,
  type SubjectView,
  type TrainingAccess,
  trainingSubjects,
} from "./training-subjects.ts";

/** What the endpoint's policy worked out. */
export type ProgrammeAccess = TrainingAccess;

/** A programme or a list as they are shown, but for the names of those who gave copies. */
export type ProgrammeView = Omit<TrainingProgramme, "given"> & { given: repo.OriginRow | null };
export type ProgrammesView = Omit<TrainingProgrammes, "items"> & {
  items: (Omit<TrainingProgrammes["items"][number], "given"> & { given: repo.OriginRow | null })[];
};

type Viewer = { rights: TrainingRights; audience: string };

/** A person's programmes and their files, for "Download my data". */
export interface ProgrammesExport {
  /** `content` is null for whoever may only know that there is one. */
  programmes: {
    id: string;
    createdAt: Date;
    updatedAt: Date;
    content: ProgrammeContent | null;
    /** A copy of what a leader gave; its pictures and films are the leader's, and not here. */
    given: { clubName: string | null; toOne: boolean } | null;
    /** A copy of what a friend gave, and who while the two are friends. */
    fromFriend: { personId: string | null; givenAt: string } | null;
  }[];
  media: repo.MediaRow[];
}

export class TrainingProgrammesService {
  private readonly db: Database;
  private readonly encryption: FieldEncryption;
  private readonly storage: ObjectStorage | null;
  /** FEATURE_MY_TRAINING: off until the installation's DPIA is approved. */
  private readonly switch: Switch;
  /** FEATURE_TRAINING_FRIENDS: off, a friend's copy is a text of its own and nothing more. */
  private readonly friendsOn: () => boolean;

  constructor(
    db: Database,
    deps: {
      encryption: FieldEncryption;
      storage: ObjectStorage | null;
      switchedOn: Switch;
      friendsOn: Switch;
    },
  ) {
    this.db = db;
    this.encryption = deps.encryption;
    this.storage = deps.storage;
    this.switch = deps.switchedOn;
    this.friendsOn = () => isSwitchedOn(deps.friendsOn);
  }

  /** Asked each time: the operators turn it on and off (ADR 0107). */
  get switchedOn(): boolean {
    return isSwitchedOn(this.switch);
  }

  list(context: ActorContext, personId: string | undefined): Promise<ProgrammesView> {
    return this.db.withActor(context, async (tx) => {
      const subject = await this.subject(tx, context, personId);
      const consented = subject.consentedAt !== null;
      const view: ProgrammesView = {
        personId: subject.personId,
        canManage: consented && subject.rights.manage,
        canAddMedia: consented && subject.rights.consent,
        items: [],
        underReview: 0,
      };
      if (!consented) return view;
      const { personal } = subject.rights;
      const rows = await repo.programmesOf(tx, subject.personId);
      const shown = rows.filter((r) => !r.hidden);
      view.underReview = rows.length - shown.length;
      const { origins, friends } = await this.originsIn(tx, subject.personId, shown);
      for (const row of shown) {
        // A guardian of a child from the consent age learns that there is one
        // of the child's own; what others gave they read whole.
        const opens = personal || row.isGiven;
        const content = opens ? await openProgramme(this.encryption, tx, row) : null;
        view.items.push({
          id: row.id,
          title: content?.title ?? null,
          sessions: content?.sessions.length ?? null,
          lastDoneAt: personal ? (row.lastDoneAt?.toISOString() ?? null) : null,
          updatedAt: row.updatedAt.toISOString(),
          canOpen: opens,
          given: origins.get(row.id) ?? null,
          fromFriend: friendOrigin(row, friends),
        });
      }
      return view;
    });
  }

  /** Saves a new programme; the same `clientId` again answers with the one that is there. */
  add(context: ActorContext, input: AddTrainingProgrammeInput): Promise<ProgrammeView> {
    return this.db.withActor(context, async (tx) => {
      const { clientId, content, personId } = parseInput(AddTrainingProgrammeSchema, input);
      const subject = await this.subject(tx, context, personId);
      if (!subject.rights.manage) throw new DomainError("training_consent_age");
      await this.requireConsent(tx, subject);
      const there = await repo.findByClientId(tx, subject.personId, clientId);
      if (there) return this.open(tx, there, subject);
      const id = uuidv7();
      const row = await repo.insertProgramme(
        tx,
        {
          id,
          personId: subject.personId,
          clientId,
          sealed: await sealProgramme(this.encryption, tx, id, content),
        },
        TRAINING_PROGRAMME_LIMITS.perPerson,
      );
      if (!row) throw new DomainError("training_programmes_full");
      const media = await this.linkMedia(tx, row, content);
      await this.record(tx, "training_programme.created", id);
      return this.view(row, content, media, [], subject);
    });
  }

  get(context: ActorContext, id: string, access: ProgrammeAccess): Promise<ProgrammeView> {
    return this.db.withActor(context, async (tx) => {
      const row = await repo.findProgramme(tx, id);
      if (!row) throw new DomainError("not_found");
      return this.open(tx, row, viewerOf(access));
    });
  }

  /** One of somebody the caller answers for, just added (part B). */
  mine(context: ActorContext, id: string, personId: string | undefined): Promise<ProgrammeView> {
    return this.db.withActor(context, async (tx) => {
      const subject = await this.subject(tx, context, personId);
      const row = await repo.findProgramme(tx, id, subject.personId);
      if (!row) throw new DomainError("not_found");
      return this.open(tx, row, subject);
    });
  }

  /** Saves the whole content over `revision`; what is no longer in it is deleted. */
  update(
    context: ActorContext,
    id: string,
    input: UpdateTrainingProgrammeInput,
    access: ProgrammeAccess,
  ): Promise<ProgrammeView> {
    return this.db.withActor(context, async (tx) => {
      const { revision, content } = parseInput(UpdateTrainingProgrammeSchema, input);
      const row = await repo.updateProgramme(tx, {
        id,
        revision,
        sealed: await sealProgramme(this.encryption, tx, id, content),
      });
      if (!row) {
        const now = await repo.findProgramme(tx, id);
        if (!now) throw new DomainError("not_found");
        // Who wrote it is shown beside it: nobody else's words under their name.
        if (now.isGiven) throw new DomainError("training_programme_given");
        // The same change sent again, by a phone that never got the answer.
        const again =
          now.revision === revision + 1 &&
          JSON.stringify(await openProgramme(this.encryption, tx, now)) === JSON.stringify(content);
        if (!again) throw new DomainError("training_programme_changed");
        return this.open(tx, now, viewerOf(access));
      }
      const media = await this.linkMedia(tx, row, content);
      await repo.releaseOtherMedia(
        tx,
        id,
        media.map((m) => m.id),
      );
      await this.record(tx, "training_programme.updated", id);
      const done = await repo.lastDone(
        tx,
        id,
        content.sessions.map((s) => s.id),
      );
      return this.view(row, content, media, done, viewerOf(access));
    });
  }

  remove(context: ActorContext, id: string): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      if (!(await repo.deleteProgramme(tx, id))) throw new DomainError("not_found");
      await this.record(tx, "training_programme.deleted", id);
    });
  }

  // --- Pictures and films --------------------------------------------------------------

  /** A new picture or film and where to send it; the same `id` again gives a new address. */
  addMedia(context: ActorContext, input: AddTrainingMediaInput): Promise<TrainingMediaUpload> {
    const storage = this.requireStorage();
    return this.db.withActor(context, async (tx) => {
      const data = parseInput(AddTrainingMediaSchema, input);
      const subject = await this.subject(tx, context, data.personId);
      if (!subject.rights.consent) {
        throw new DomainError(subject.self ? "training_media_age" : "training_consent_age");
      }
      await this.requireConsent(tx, subject);
      const there = await repo.findMedia(tx, data.id);
      if (there) {
        if (there.personId !== subject.personId) throw new DomainError("not_found");
        return this.upload(storage, there);
      }
      const use = await repo.mediaUse(tx, subject.personId);
      if (use.isFull) throw new DomainError("training_storage_full");
      const bytes = data.kind === "film" ? Math.min(data.size, use.filmBytes) : data.size;
      if (use.waiting >= TRAINING_MEDIA_LIMITS.waiting || use.bytes + bytes > use.personBytes) {
        throw new DomainError("training_media_full");
      }
      const row = await repo.insertMedia(tx, {
        id: data.id,
        personId: subject.personId,
        kind: data.kind,
        shows: data.shows,
        contentType: data.contentType,
        size: data.size,
        // Until the worker has looked: whether the sound is to be kept.
        hasSound: data.kind === "film" && data.keepSound,
      });
      // Somebody else's: nothing is told about it.
      if (!row) throw new DomainError("not_found");
      await audit.record(tx, {
        action: "training_media.added",
        resourceType: "training_media",
        resourceId: row.id,
      });
      return this.upload(storage, row);
    });
  }

  /** The file is sent: the worker looks at it. Said again it changes nothing. */
  async mediaSent(context: ActorContext, id: string): Promise<TrainingMedia> {
    const storage = this.requireStorage();
    const row = await this.db.withActor(context, (tx) => repo.findMedia(tx, id));
    if (!row) throw new DomainError("not_found");
    if (row.state !== "uploading") return this.mediaView(row);
    // Between the transactions: the storage may be slow. One byte tells the size.
    const file = await storage.readRange(trainingMediaUploadKey(id), 0, 1);
    if (file?.size !== row.size) throw new DomainError("training_media_not_sent");
    return this.db.withActor(context, async (tx) => {
      const sent = await repo.markProcessing(tx, id);
      if (sent) {
        await outbox.publish(tx, "training.media.uploaded", { mediaId: id });
        return this.mediaView(sent);
      }
      const now = await repo.findMedia(tx, id);
      if (!now) throw new DomainError("not_found");
      return this.mediaView(now);
    });
  }

  media(context: ActorContext, id: string): Promise<TrainingMedia> {
    return this.db.withActor(context, async (tx) => {
      const row = await repo.findMedia(tx, id);
      if (!row) throw new DomainError("not_found");
      return this.mediaView(row);
    });
  }

  /** One's own that others have, by a programme one gave. Never who has them. */
  givenMedia(
    context: ActorContext,
    query: { personId?: string | undefined; cursor?: string | undefined; limit: number },
  ): Promise<GivenMediaPage> {
    return this.db.withActor(context, async (tx) => {
      const subject = await this.subject(tx, context, query.personId);
      if (!subject.rights.consent) throw new DomainError("training_consent_age");
      const rows = await repo.givenMedia(tx, subject.personId, {
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items = rows.slice(0, query.limit).map((m) => this.mediaView(m));
      return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
    });
  }

  /** Gone with its files, from every programme that shows it, also others'. */
  removeMedia(context: ActorContext, id: string): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      if (!(await repo.deleteMedia(tx, id))) throw new DomainError("not_found");
      await audit.record(tx, {
        action: "training_media.removed",
        resourceType: "training_media",
        resourceId: id,
      });
    });
  }

  /**
   * Everything, for a "Download my data" file (never logged), as the one who
   * asked for the file may read it. Null without a consent, or for others.
   */
  async exportInTx(
    tx: Tx,
    personId: string,
    requesterId: string,
  ): Promise<ProgrammesExport | null> {
    const subjects = await trainingSubjects(tx, requesterId, new Date());
    const subject = subjects.find((s) => s.personId === personId);
    if (!subject?.consentedAt) return null;
    const { personal } = subject.rights;
    const programmes: ProgrammesExport["programmes"] = [];
    const rows = await repo.programmesOf(tx, personId);
    const { origins, friends } = await this.originsIn(tx, personId, rows);
    for (const row of rows) {
      if (row.hidden) continue;
      const opens = personal || row.isGiven;
      const origin = origins.get(row.id);
      const friend = friendOrigin(row, friends);
      programmes.push({
        id: row.id,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        content: opens ? await openProgramme(this.encryption, tx, row) : null,
        given: origin ? { clubName: origin.clubName, toOne: origin.toOne } : null,
        fromFriend: friend && {
          personId: friend.person?.personId ?? null,
          givenAt: friend.givenAt,
        },
      });
    }
    return { programmes, media: personal ? await repo.mediaOfPerson(tx, personId) : [] };
  }

  /**
   * What these programmes of a person are called, for a plan that points at
   * them (P3.41). Row-level security leaves the person's and their guardians';
   * null without `personal`: that it is there is all one may know (DPIA of
   * "Min träning", section 12).
   */
  async titlesInTx(
    tx: Tx,
    personId: string,
    programmeIds: readonly string[],
    options: { personal: boolean },
  ): Promise<Map<string, string | null>> {
    const titles = new Map<string, string | null>();
    for (const row of await repo.sealedProgrammes(tx, personId, programmeIds)) {
      titles.set(
        row.id,
        options.personal ? (await openProgramme(this.encryption, tx, row)).title : null,
      );
    }
    return titles;
  }

  private async subject(
    tx: Tx,
    context: ActorContext,
    asked: string | undefined,
  ): Promise<SubjectView> {
    return pickSubject(
      context,
      await trainingSubjects(tx, actorPersonId(context), new Date()),
      asked,
    );
  }

  private async requireConsent(tx: Tx, subject: SubjectView): Promise<void> {
    if (!subject.consentedAt || !(await repo.lockConsent(tx, subject.personId))) {
      throw new DomainError("training_consent_required");
    }
  }

  private requireStorage(): ObjectStorage {
    if (!this.storage) throw new DomainError("training_media_unavailable");
    return this.storage;
  }

  /** Puts what the content points at in the programme, or refuses the whole save. */
  private async linkMedia(
    tx: Tx,
    programme: repo.ProgrammeRow,
    content: ProgrammeContent,
  ): Promise<repo.MediaRow[]> {
    const ids = programmeMediaIds(content);
    const media = await repo.linkMedia(tx, programme, ids);
    const kinds = new Map(media.map((m) => [m.id, m.kind]));
    if (kinds.size !== ids.length) throw new DomainError("training_media_unknown");
    for (const exercise of content.sessions.flatMap((s) => s.exercises)) {
      const films = exercise.media.filter((m) => kinds.get(m.mediaId) === "film").length;
      if (
        films > TRAINING_MEDIA_LIMITS.filmsPerExercise ||
        exercise.media.length - films > TRAINING_MEDIA_LIMITS.picturesPerExercise
      ) {
        throw new DomainError("training_media_unknown");
      }
    }
    return media;
  }

  private async open(tx: Tx, row: repo.ProgrammeRow, viewer: Viewer): Promise<ProgrammeView> {
    const content = await openProgramme(this.encryption, tx, row);
    const { origins, friends } = await this.originsIn(tx, row.personId, [row], row.id);
    const media = row.isFriends
      ? await this.friendMedia(tx, row, content, friends)
      : row.isGiven
        ? await repo.mediaOfCopy(tx, row.id)
        : await repo.mediaOfProgramme(tx, row.id);
    // When the child trained is not a guardian's to read from the consent age.
    const done = viewer.rights.personal
      ? await repo.lastDone(
          tx,
          row.id,
          content.sessions.map((s) => s.id),
        )
      : [];
    return this.view(row, content, media, done, viewer, {
      given: origins.get(row.id) ?? null,
      fromFriend: friendOrigin(row, friends),
    });
  }

  /** Where the copies among these came from: asked for only when there are any. */
  private async originsIn(
    tx: Tx,
    personId: string,
    rows: readonly repo.ProgrammeRow[],
    one: string | null = null,
  ): Promise<{
    origins: Map<string, repo.OriginRow>;
    friends: Map<string, repo.FriendOriginRow>;
  }> {
    return {
      origins: rows.some((r) => r.isGiven && !r.isFriends)
        ? await repo.originsOf(tx, personId, one)
        : new Map<string, repo.OriginRow>(),
      friends:
        this.friendsOn() && rows.some((r) => r.isFriends)
          ? await repo.friendOriginsOf(tx, personId, one)
          : new Map<string, repo.FriendOriginRow>(),
    };
  }

  /** Those of the friend's that this copy points at: a newer version may have others. */
  private async friendMedia(
    tx: Tx,
    row: repo.ProgrammeRow,
    content: ProgrammeContent,
    friends: ReadonlyMap<string, repo.FriendOriginRow>,
  ): Promise<repo.MediaRow[]> {
    const ids = new Set(programmeMediaIds(content));
    const origin = friends.get(row.id)?.friendProgrammeId;
    if (!origin || ids.size === 0) return [];
    return (await repo.mediaOfFriends(tx, origin, row.personId)).filter((m) => ids.has(m.id));
  }

  private view(
    row: repo.ProgrammeRow,
    content: ProgrammeContent,
    media: readonly repo.MediaRow[],
    done: readonly repo.SessionDone[],
    { rights, audience }: Viewer,
    from: Pick<ProgrammeView, "given" | "fromFriend"> = { given: null, fromFriend: null },
  ): ProgrammeView {
    return {
      id: row.id,
      personId: row.personId,
      clientId: row.clientId,
      revision: row.revision,
      content,
      // One that a report hides is not here for its owner either.
      media: media
        .filter((m) => !m.held)
        .map((m) => (row.isGiven ? givenMediaView(this.storage, m) : this.mediaView(m))),
      done: done.map((d) => ({ ...d, startedAt: d.startedAt.toISOString() })),
      audience: row.isGiven && audience !== "self" ? "guardians" : audience,
      canManage: rights.manage,
      canAddMedia: rights.consent,
      ...from,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private upload(storage: ObjectStorage, row: repo.MediaRow): TrainingMediaUpload {
    const { id, size, contentType } = row;
    return {
      media: this.mediaView(row),
      upload:
        row.state === "uploading"
          ? {
              url: storage.presignUpload(trainingMediaUploadKey(id), {
                expiresSeconds: TRAINING_MEDIA_UPLOAD_SECONDS,
                size,
                contentType,
              }),
              headers: { "content-type": contentType, "content-length": String(size) },
            }
          : null,
    };
  }

  private mediaView(row: repo.MediaRow): TrainingMedia {
    return trainingMediaView(this.storage, row);
  }

  private record(
    tx: Tx,
    action:
      "training_programme.created" | "training_programme.updated" | "training_programme.deleted",
    resourceId: string,
  ): Promise<void> {
    return audit.record(tx, { action, resourceType: "training_programme", resourceId });
  }
}

const viewerOf = ({ rights, age }: ProgrammeAccess): Viewer => ({
  rights,
  audience: audienceOf(age),
});

/** A friend's copy always says that it is one, also when it no longer says whose. */
const friendOrigin = (
  row: repo.ProgrammeRow,
  friends: ReadonlyMap<string, repo.FriendOriginRow>,
): FriendProgrammeOrigin | null => {
  if (!row.isFriends) return null;
  const origin = friends.get(row.id);
  if (!origin) {
    const givenAt = row.createdAt.toISOString();
    return { person: null, givenAt, friendProgrammeId: null, newer: false };
  }
  const { friend, ...rest } = origin;
  return { ...rest, person: friend && PersonPresenter.trainingFriend(friend) };
};
