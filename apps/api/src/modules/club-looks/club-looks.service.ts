// SPDX-License-Identifier: AGPL-3.0-only
// The club's own look (P3.32, ADR 0092): colours, the ready-made variant,
// the header and the logo, used on the club's pages for members, in the app and on its
// public page. Without a choice the variant follows from what the club does.

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  activityVariantOf,
  type ClubLook,
  type ClubLookSettings,
  HEADER_PATTERNS,
  HEADER_PICTURE_SIZES,
  type HeaderPattern,
  knownVariant,
  lookBaseOf,
  lookTheme,
  pictureUploadKey,
  publicPictureKey,
  type PutClubLookInput,
  PutClubLookSchema,
  type StartClubHeaderUploadInput,
  StartClubHeaderUploadSchema,
  type StartClubLogoUploadInput,
  StartClubLogoUploadSchema,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, definedOnly, parseInput } from "../../platform/domain/run.ts";
import * as repo from "./club-looks.repository.ts";

export const LOGO_UPLOAD_SECONDS = 15 * 60;
/** At most this many uploads of a logo, and of a header, per club in a day (against abuse). */
export const LOGO_UPLOADS_PER_DAY = 20;
const DAY_SECONDS = 24 * 60 * 60;

export interface LogoUpload {
  pictureId: string;
  uploadUrl: string;
  headers: Record<string, string>;
  uploadExpiresAt: Date;
}

const LOOK_FIELDS = [
  "variant",
  "primaryColour",
  "accentColour",
  "headerStyle",
  "headerPattern",
] as const;

/** A pattern that this version knows; null: none, or one of a later version's. */
export const knownPattern = (pattern: string | null): HeaderPattern | null =>
  HEADER_PATTERNS.find((p) => p === pattern) ?? null;

export class ClubLooksService {
  private readonly db: Database;
  private readonly storage: ObjectStorage | null;

  constructor(db: Database, deps: { storage: ObjectStorage | null }) {
    this.db = db;
    this.storage = deps.storage;
  }

  // --- For others ----------------------------------------------------------------------

  /** A look as clients get it, from what the database answered with the club. */
  present(value: unknown): ClubLook {
    const raw = repo.parseListedLook(value);
    return {
      ...lookBaseOf(raw),
      logo: raw.logo ? this.links(raw.logo.id, [128, 512]) : null,
      headerStyle: raw.headerStyle ?? "clear",
      headerPattern: knownPattern(raw.headerPattern),
      headerPicture: raw.headerPicture
        ? this.links(raw.headerPicture.id, HEADER_PICTURE_SIZES)
        : null,
    };
  }

  /**
   * Signed at the start of the UTC day and valid for two, as people's
   * pictures: the same address all day, so that browsers and phones keep it.
   */
  private links(id: string, [small, large]: readonly [number, number]): ClubLook["logo"] {
    if (!this.storage) return null;
    // eslint-disable-next-line laganda/no-utc-today -- a day-long bucket that keeps a signed address the same, nobody's date
    const signedAt = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const url = (size: number) =>
      this.storage!.presignView(publicPictureKey(id, size), {
        expiresSeconds: 2 * DAY_SECONDS,
        signedAt,
      });
    return { id, small: url(small), large: url(large) };
  }

  /** The look and how its newest upload goes, for the page with the public page's settings. */
  async lookInTx(
    tx: Tx,
    clubId: string,
  ): Promise<{ look: repo.RawClubLook } & Pick<ClubLookSettings, "logoUpload" | "headerUpload">> {
    const row = await repo.lookSettings(tx, clubId);
    if (!row) throw new DomainError("not_found");
    const open = (status: typeof row.upload) => (status === "ready" ? null : status);
    return { look: row.look, logoUpload: open(row.upload), headerUpload: open(row.headerUpload) };
  }

  // --- The settings ----------------------------------------------------------------------

  settings(context: TenantContext): Promise<ClubLookSettings> {
    return this.db.withTenant(context, (tx) => this.settingsInTx(tx, context.clubId));
  }

  private async settingsInTx(tx: Tx, clubId: string): Promise<ClubLookSettings> {
    const { look: raw, logoUpload, headerUpload } = await this.lookInTx(tx, clubId);
    const look = this.present(raw);
    return {
      clubId,
      look,
      chosenVariant: knownVariant(raw.variant),
      activityVariant: activityVariantOf(raw),
      adjusted: look.primaryColour ? lookTheme(look.primaryColour, look.accentColour).adjusted : [],
      logoUpload,
      headerUpload,
    };
  }

  update(context: TenantContext, input: PutClubLookInput): Promise<ClubLookSettings> {
    return this.db.withTenant(context, async (tx) => {
      await this.updateInTx(tx, context.clubId, input);
      return this.settingsInTx(tx, context.clubId);
    });
  }

  /**
   * What is left out is as before; without a first colour there is no second.
   * A pattern, or none, takes the place of the header's picture, whose files go.
   */
  async updateInTx(tx: Tx, clubId: string, input: PutClubLookInput): Promise<void> {
    const data = definedOnly(parseInput(PutClubLookSchema, input));
    const current = await repo.lockLook(tx, clubId);
    const next = { ...current, ...data };
    if (next.primaryColour === null) {
      if (data.accentColour) throw new DomainError("invalid_input");
      next.accentColour = null;
    }
    if (data.headerPattern !== undefined) next.headerPictureId = null;
    const changed: string[] = LOOK_FIELDS.filter((key) => next[key] !== current[key]);
    if (current.headerPictureId !== next.headerPictureId) changed.push("headerPicture");
    if (changed.length > 0) await repo.updateLook(tx, next);
    // Also an upload on its way: it would come back over what was chosen now.
    if (data.headerPattern !== undefined) await this.deletePicturesInTx(tx, clubId, ["header"]);
    if (changed.length === 0) return;
    await this.changedInTx(tx, clubId, changed);
  }

  /** Back to the variant: no colours, no logo, no header and no choice of the club's own. */
  reset(context: TenantContext): Promise<ClubLookSettings> {
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const had = await repo.deleteLook(tx, clubId);
      await this.deletePicturesInTx(tx, clubId, ["logo", "header"]);
      if (had) {
        await audit.record(tx, {
          action: "club.look.removed",
          resourceType: "club",
          resourceId: clubId,
        });
        await outbox.publish(tx, "club.public_site.changed", { clubId });
      }
      return this.settingsInTx(tx, clubId);
    });
  }

  private async changedInTx(tx: Tx, clubId: string, changedFields: string[]): Promise<void> {
    await audit.record(tx, {
      action: "club.look.changed",
      resourceType: "club",
      resourceId: clubId,
      changedFields,
    });
    // The public page has the same look: its cached answers are dropped.
    await outbox.publish(tx, "club.public_site.changed", { clubId });
  }

  private async deletePicturesInTx(
    tx: Tx,
    clubId: string,
    purposes: readonly repo.LookPicture[],
  ): Promise<boolean> {
    const pictureIds = await repo.deletePictures(tx, clubId, purposes);
    if (pictureIds.length === 0) return false;
    await outbox.publish(tx, "public_pictures.deleted", { clubId, pictureIds });
    return true;
  }

  // --- The logo and the header's picture ----------------------------------------------------------------------------

  async startLogoUpload(
    context: TenantContext,
    input: StartClubLogoUploadInput,
  ): Promise<LogoUpload> {
    return this.startUpload(context, "logo", parseInput(StartClubLogoUploadSchema, input));
  }

  /** Whoever uploads it has said that nobody can be recognised in it. */
  async startHeaderUpload(
    context: TenantContext,
    input: StartClubHeaderUploadInput,
  ): Promise<LogoUpload> {
    return this.startUpload(context, "header", parseInput(StartClubHeaderUploadSchema, input));
  }

  private startUpload(
    context: TenantContext,
    purpose: repo.LookPicture,
    data: { contentType: string; size: number },
  ): Promise<LogoUpload> {
    const by = actorPersonId(context);
    const storage = this.storage;
    if (!storage) throw new DomainError("pictures_storage_unavailable");
    return this.db.withTenant(context, async (tx) => {
      // Serialises the count.
      await repo.lockLook(tx, context.clubId);
      const since = new Date(Date.now() - DAY_SECONDS * 1000);
      if ((await repo.uploadsSince(tx, context.clubId, purpose, since)) >= LOGO_UPLOADS_PER_DAY) {
        throw new DomainError("picture_upload_limit");
      }
      const pictureId = uuidv7();
      await repo.insertPicture(tx, {
        id: pictureId,
        clubId: context.clubId,
        purpose,
        contentType: data.contentType,
        size: data.size,
        uploadedBy: by,
      });
      return {
        pictureId,
        uploadUrl: storage.presignUpload(pictureUploadKey(pictureId), {
          expiresSeconds: LOGO_UPLOAD_SECONDS,
          size: data.size,
          contentType: data.contentType,
        }),
        headers: { "content-type": data.contentType, "content-length": String(data.size) },
        uploadExpiresAt: new Date(Date.now() + LOGO_UPLOAD_SECONDS * 1000),
      };
    });
  }

  /** The file is uploaded: the worker checks and resizes it, then it is shown. */
  completeUpload(
    context: TenantContext,
    purpose: repo.LookPicture,
    pictureId: string,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const status = await repo.lockPicture(tx, context.clubId, purpose, pictureId);
      if (!status) throw new DomainError("not_found");
      if (status === "processing" || status === "ready") return;
      if (status !== "uploading") throw new DomainError("picture_upload_not_open");
      await repo.markProcessing(tx, pictureId);
      await audit.record(tx, {
        action: `club.look.${purpose}_added`,
        resourceType: "club",
        resourceId: context.clubId,
      });
      await outbox.publish(tx, "public_picture.uploaded", { clubId: context.clubId, pictureId });
    });
  }

  removePicture(context: TenantContext, purpose: repo.LookPicture): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await repo.clearPicture(tx, context.clubId, purpose);
      if (await this.deletePicturesInTx(tx, context.clubId, [purpose])) {
        await this.changedInTx(tx, context.clubId, [purpose === "logo" ? "logo" : "headerPicture"]);
      }
    });
  }
}
