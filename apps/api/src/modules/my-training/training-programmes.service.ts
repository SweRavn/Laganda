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
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type AddTrainingMediaInput,
  AddTrainingMediaSchema,
  type AddTrainingProgrammeInput,
  AddTrainingProgrammeSchema,
  type ProgrammeContent,
  programmeMediaIds,
  TRAINING_MEDIA_LIMITS,
  TRAINING_MEDIA_SECONDS,
  TRAINING_MEDIA_UPLOAD_SECONDS,
  TRAINING_PROGRAMME_LIMITS,
  type TrainingMedia,
  trainingMediaFilmKey,
  trainingMediaPictureKey,
  trainingMediaStillKey,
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
import type { TrainingRights } from "../authorization/index.ts";
import { openProgramme, sealProgramme } from "./programme-content.ts";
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

type Viewer = { rights: TrainingRights; audience: string };

/** A person's programmes and their files, for "Download my data". */
export interface ProgrammesExport {
  /** `content` is null for whoever may only know that there is one. */
  programmes: { id: string; createdAt: Date; updatedAt: Date; content: ProgrammeContent | null }[];
  media: repo.MediaRow[];
}

export class TrainingProgrammesService {
  private readonly db: Database;
  private readonly encryption: FieldEncryption;
  private readonly storage: ObjectStorage | null;
  /** FEATURE_MY_TRAINING: off until the installation's DPIA is approved. */
  readonly switchedOn: boolean;

  constructor(
    db: Database,
    deps: { encryption: FieldEncryption; storage: ObjectStorage | null; switchedOn: boolean },
  ) {
    this.db = db;
    this.encryption = deps.encryption;
    this.storage = deps.storage;
    this.switchedOn = deps.switchedOn;
  }

  list(context: ActorContext, personId: string | undefined): Promise<TrainingProgrammes> {
    return this.db.withActor(context, async (tx) => {
      const subject = await this.subject(tx, context, personId);
      const consented = subject.consentedAt !== null;
      const view: TrainingProgrammes = {
        personId: subject.personId,
        canManage: consented && subject.rights.manage,
        canAddMedia: consented && subject.rights.consent,
        items: [],
      };
      if (!consented) return view;
      if (!subject.rights.personal) {
        view.items = (await repo.programmeDatesOf(tx, subject.personId)).map((p) => ({
          id: p.id,
          title: null,
          sessions: null,
          lastDoneAt: null,
          updatedAt: p.updatedAt.toISOString(),
          canOpen: false,
        }));
        return view;
      }
      for (const row of await repo.programmesOf(tx, subject.personId)) {
        const content = await openProgramme(this.encryption, tx, row);
        view.items.push({
          id: row.id,
          title: content.title,
          sessions: content.sessions.length,
          lastDoneAt: row.lastDoneAt?.toISOString() ?? null,
          updatedAt: row.updatedAt.toISOString(),
          canOpen: true,
        });
      }
      return view;
    });
  }

  /** Saves a new programme; the same `clientId` again answers with the one that is there. */
  add(context: ActorContext, input: AddTrainingProgrammeInput): Promise<TrainingProgramme> {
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

  get(context: ActorContext, id: string, access: ProgrammeAccess): Promise<TrainingProgramme> {
    return this.db.withActor(context, async (tx) => {
      const row = await repo.findProgramme(tx, id);
      if (!row) throw new DomainError("not_found");
      return this.open(tx, row, viewerOf(access));
    });
  }

  /** Saves the whole content over `revision`; what is no longer in it is deleted. */
  update(
    context: ActorContext,
    id: string,
    input: UpdateTrainingProgrammeInput,
    access: ProgrammeAccess,
  ): Promise<TrainingProgramme> {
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
        // The same change sent again, by a phone that never got the answer.
        const again =
          now.revision === revision + 1 &&
          JSON.stringify(await openProgramme(this.encryption, tx, now)) === JSON.stringify(content);
        if (!again) throw new DomainError("training_programme_changed");
        return this.open(tx, now, viewerOf(access));
      }
      const media = await this.linkMedia(tx, row, content);
      await repo.deleteOtherMedia(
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
    for (const row of await repo.programmesOf(tx, personId)) {
      programmes.push({
        id: row.id,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        content: personal ? await openProgramme(this.encryption, tx, row) : null,
      });
    }
    return { programmes, media: personal ? await repo.mediaOfPerson(tx, personId) : [] };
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

  private async open(tx: Tx, row: repo.ProgrammeRow, viewer: Viewer): Promise<TrainingProgramme> {
    const content = await openProgramme(this.encryption, tx, row);
    const media = await repo.mediaOfProgramme(tx, row.id);
    const done = await repo.lastDone(
      tx,
      row.id,
      content.sessions.map((s) => s.id),
    );
    return this.view(row, content, media, done, viewer);
  }

  private view(
    row: repo.ProgrammeRow,
    content: ProgrammeContent,
    media: readonly repo.MediaRow[],
    done: readonly repo.SessionDone[],
    { rights, audience }: Viewer,
  ): TrainingProgramme {
    return {
      id: row.id,
      personId: row.personId,
      clientId: row.clientId,
      revision: row.revision,
      content,
      media: media.map((m) => this.mediaView(m)),
      done: done.map((d) => ({ ...d, startedAt: d.startedAt.toISOString() })),
      audience,
      canManage: rights.manage,
      canAddMedia: rights.consent,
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
    const { id, kind, state, shows, width, height, seconds, hasSound, size } = row;
    return {
      id,
      kind,
      state,
      shows,
      width,
      height,
      seconds,
      hasSound,
      size,
      urls: this.urls(row),
    };
  }

  private urls({ id, kind, state }: repo.MediaRow): TrainingMedia["urls"] {
    const { storage } = this;
    if (!storage || state !== "ready") return null;
    const signedAt = new Date();
    const url = (key: string) =>
      storage.presignView(key, { expiresSeconds: TRAINING_MEDIA_SECONDS, signedAt });
    return kind === "film"
      ? { small: url(trainingMediaStillKey(id)), large: null, film: url(trainingMediaFilmKey(id)) }
      : {
          small: url(trainingMediaPictureKey(id, "small")),
          large: url(trainingMediaPictureKey(id, "large")),
          film: null,
        };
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
