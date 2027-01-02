// SPDX-License-Identifier: AGPL-3.0-only
// Pictures in the texts of governing documents and meetings' minutes (P3.28
// part C, ADR 0088). A text can have its document's or its meeting's own
// pictures and its writer's new uploads; any other is refused, with one answer
// whether it exists or not. Links are signed only here, and asked for only by
// the code that has just let this person read the text with the picture.

import { type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  documentPictureObjectKey,
  documentPictureUploadKey,
  pictureReferences,
  type PictureUploadStarted,
  type StartTextPictureInput,
  type TextPicture,
  type TextPictureSize,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import * as repo from "./document-pictures.repository.ts";

export type { PictureOwner } from "./document-pictures.repository.ts";

const DAY_SECONDS = 86_400;
const UPLOAD_SECONDS = 15 * 60;
/** Uploads of a person in 24 hours, saved in a text or not. */
export const DOCUMENT_PICTURES_PER_DAY = 60;

const picturesIn = (texts: readonly (string | null)[]): string[] => [
  ...new Set(texts.flatMap((text) => pictureReferences(text ?? "").map((p) => p.id))),
];

export class DocumentPicturesService {
  private readonly db: Database;
  private readonly storage: ObjectStorage | null;

  constructor(db: Database, deps: { storage: ObjectStorage | null }) {
    this.db = db;
    this.storage = deps.storage;
  }

  /** A new picture: its upload link. It is the writer's until a text has it. */
  start(
    context: TenantContext,
    { contentType, size }: StartTextPictureInput,
  ): Promise<PictureUploadStarted> {
    const { storage } = this;
    if (!storage) throw new DomainError("pictures_storage_unavailable");
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const since = new Date(Date.now() - DAY_SECONDS * 1000);
      if ((await repo.uploadsSince(tx, me, since)) >= DOCUMENT_PICTURES_PER_DAY) {
        throw new DomainError("picture_upload_limit");
      }
      const pictureId = uuidv7();
      const row = { id: pictureId, clubId: context.clubId, contentType, size, uploadedBy: me };
      await repo.insertPicture(tx, row);
      return {
        pictureId,
        uploadUrl: storage.presignUpload(documentPictureUploadKey(pictureId), {
          expiresSeconds: UPLOAD_SECONDS,
          size,
          contentType,
        }),
        headers: { "content-type": contentType, "content-length": String(size) },
        uploadExpiresAt: new Date(Date.now() + UPLOAD_SECONDS * 1000).toISOString(),
      };
    });
  }

  /** The picture is uploaded: the worker checks it and makes its images. */
  complete(context: TenantContext, pictureId: string): Promise<void> {
    const me = actorPersonId(context);
    const { clubId } = context;
    return this.db.withTenant(context, async (tx) => {
      const status = await repo.lockUpload(tx, clubId, me, pictureId);
      if (!status) throw new DomainError("not_found");
      if (status === "processing" || status === "ready") return;
      if (status !== "uploading") throw new DomainError("picture_upload_not_open");
      await repo.markProcessing(tx, pictureId);
      await outbox.publish(tx, "document.picture.uploaded", { clubId, pictureId });
    });
  }

  /** The pictures of texts that the caller may read: that is checked before this is asked. */
  async ofTextsInTx(
    tx: Tx,
    owner: repo.PictureOwner,
    texts: readonly (string | null)[],
  ): Promise<TextPicture[]> {
    const shown = picturesIn(texts);
    if (shown.length === 0) return [];
    return (await repo.picturesOf(tx, owner, shown)).map((p) => ({ ...p, images: this.images(p) }));
  }

  /**
   * Before the texts are written: they may have these pictures, which are the
   * owner's from now on. `meeting`: the minutes are put together from its
   * items, and have their pictures too.
   */
  async useInTx(
    tx: Tx,
    context: TenantContext,
    owner: repo.PictureOwner,
    texts: readonly (string | null)[],
    meeting?: repo.PictureOwner,
  ): Promise<void> {
    const pictureIds = picturesIn(texts);
    if (pictureIds.length === 0) return;
    const { clubId } = context;
    const me = actorPersonId(context);
    const found = await repo.usePictures(tx, { clubId, owner, me, meeting, pictureIds });
    if (found < pictureIds.length) throw new DomainError("document_picture_unknown");
  }

  /** After the texts are written: what none has any longer is let go. */
  async letGoInTx(
    tx: Tx,
    before: readonly (string | null)[],
    after: readonly (string | null)[],
  ): Promise<void> {
    const now = new Set(picturesIn(after));
    const gone = picturesIn(before).filter((id) => !now.has(id));
    if (gone.length > 0) await repo.letGoUnused(tx, gone);
  }

  /** Links signed at the start of the day, so that a browser keeps the image all day. */
  private images(picture: repo.PictureRow): TextPicture["images"] {
    const { storage } = this;
    if (!storage || picture.status !== "ready") return null;
    // eslint-disable-next-line laganda/no-utc-today -- a day-long bucket that keeps a signed address the same, nobody's date
    const signedAt = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const url = (size: TextPictureSize) =>
      storage.presignView(documentPictureObjectKey(picture.id, size), {
        expiresSeconds: 2 * DAY_SECONDS,
        signedAt,
      });
    return { small: url("small"), large: url("large") };
  }
}
