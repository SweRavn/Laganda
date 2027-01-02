// SPDX-License-Identifier: AGPL-3.0-only
// Announcements (P2.3, ADR 0053): one message from the club or a group to an
// audience, on the board, by push and/or by email.
// - A draft is kept until sent; `send` sends it now, or at `scheduledAt`
//   (the worker's `announcements:due`). Sending sets `sent_at` and publishes
//   `announcement.sent`; the worker resolves the audience into notices.
// - A group's announcements go to the group (or roles in it), never beyond;
//   the club's to anyone in the club but never public.
// - Before sending everything can change; after sending only the title,
//   body, pin and expiry (marked edited; emails already sent stay).
// - Withdrawing hides it from the board (and stops what is not delivered);
//   deleting removes it. Every change is audited.
// - Emails per club and day are limited by the operator (0: no limit).
// - The text can have pictures (P3.28, ADR 0088): the announcement's own, or
//   uploads of the writer's that no announcement has yet. Any other is
//   refused. Their links come with the announcement and no other way.
// Controllers pass what the caller may do; the policies decided it.

import {
  type ActorContext,
  audit,
  type Database,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type AnnouncementAudienceInput,
  type AnnouncementChannel,
  announcementPictureObjectKey,
  announcementPictureUploadKey,
  type CreateAnnouncementInput,
  pictureReferences,
  type PictureUploadStarted,
  type StartTextPictureInput,
  type TextPicture,
  type TextPictureSize,
  type UpdateAnnouncementInput,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import { audiences } from "../documents/index.ts";
import * as repo from "./announcements.repository.ts";

export type { AnnouncementRow } from "./announcements.repository.ts";
export type AudienceEntryRow = audiences.AudienceEntryRow;

export interface BoardPage {
  pinned: repo.AnnouncementRow[];
  items: repo.AnnouncementRow[];
  nextCursor: string | null;
}

const PINNED_MAX = 10;
const DAY_SECONDS = 86_400;
const UPLOAD_SECONDS = 15 * 60;
/** Uploads of a person in 24 hours, saved in an announcement or not. */
export const ANNOUNCEMENT_PICTURES_PER_DAY = 60;

const picturesIn = (body: string): string[] => pictureReferences(body).map((p) => p.id);

/** Newest first by sending time (ties by ID, both descending). */
const newestFirst = (a: repo.AnnouncementRow, b: repo.AnnouncementRow) =>
  (b.sentAt?.getTime() ?? 0) - (a.sentAt?.getTime() ?? 0) ||
  (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

export class AnnouncementsService {
  private readonly db: Database;
  private readonly emailsPerClubDay: number;
  private readonly storage: ObjectStorage | null;

  constructor(db: Database, deps: { emailsPerClubDay: number; storage?: ObjectStorage | null }) {
    this.db = db;
    this.emailsPerClubDay = deps.emailsPerClubDay;
    this.storage = deps.storage ?? null;
  }

  /** A new announcement of the club (groupId null) or a group: a draft, sent or scheduled. */
  create(
    context: TenantContext,
    scope: { groupId: string | null },
    input: CreateAnnouncementInput,
  ): Promise<string> {
    return this.db.withTenant(context, (tx) => this.createInTx(tx, context, scope, input));
  }

  /** `create` in the caller's transaction (automations, P3.18: one run, one transaction). */
  async createInTx(
    tx: Tx,
    context: TenantContext,
    scope: { groupId: string | null },
    input: CreateAnnouncementInput,
  ): Promise<string> {
    const personId = actorPersonId(context);
    const entries = await this.audienceFor(tx, scope.groupId, input.audience);
    checkDates(input.expiresAt ?? null, input.send ? (input.scheduledAt ?? null) : null);
    if (input.send && input.channels.includes("email")) {
      await this.checkEmailLimit(tx, context.clubId, entries);
    }
    const audienceId = await audiences.createAudience(tx, context.clubId, entries);
    const id = await repo.insertAnnouncement(tx, {
      clubId: context.clubId,
      groupId: scope.groupId,
      audienceId,
      title: input.title,
      body: input.body,
      channels: input.channels,
      important: input.important,
      pinnedUntil: input.pinnedUntil ?? null,
      expiresAt: input.expiresAt ?? null,
      // A draft has no time: it is scheduled only when sent with one.
      scheduledAt: input.send ? (input.scheduledAt ?? null) : null,
      createdBy: personId,
    });
    await this.usePictures(tx, context.clubId, id, personId, null, input.body);
    await audit.record(tx, {
      action: "announcement.created",
      resourceType: "announcement",
      resourceId: id,
    });
    if (input.send && !input.scheduledAt) await this.sendNow(tx, context.clubId, id);
    return id;
  }

  /** One announcement as the caller sees it. */
  get(
    context: TenantContext,
    id: string,
  ): Promise<{
    row: repo.AnnouncementRow;
    audience: audiences.AudienceEntryRow[];
    pictures: TextPicture[];
  }> {
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findAnnouncement(tx, id, personId);
      if (!row) throw new DomainError("not_found");
      const entries = row.audienceId
        ? ((await audiences.audienceEntries(tx, [row.audienceId])).get(row.audienceId) ?? [])
        : [];
      const shown = picturesIn(row.body);
      const pictures = shown.length > 0 ? await repo.picturesOf(tx, id, shown) : [];
      return {
        row,
        audience: entries,
        pictures: pictures.map((p) => ({ ...p, images: this.images(p) })),
      };
    });
  }

  /** Changes an announcement (see the rules above); `send` sends or schedules a draft. */
  update(context: TenantContext, id: string, input: UpdateAnnouncementInput): Promise<void> {
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findAnnouncement(tx, id, personId, true);
      if (!row) throw new DomainError("not_found");
      if (row.withdrawnAt) throw new DomainError("announcement_withdrawn");
      const changes: repo.AnnouncementChanges = {};
      if (input.title !== undefined) changes.title = input.title;
      if (input.body !== undefined) changes.body = input.body;
      if (input.pinnedUntil !== undefined) changes.pinnedUntil = input.pinnedUntil;
      if (input.expiresAt !== undefined) changes.expiresAt = input.expiresAt;
      if (input.body !== undefined) {
        await this.usePictures(tx, context.clubId, id, personId, row.body, input.body);
      }
      if (row.sentAt) {
        if (
          input.audience !== undefined ||
          input.channels !== undefined ||
          input.important !== undefined ||
          input.scheduledAt !== undefined ||
          input.send !== undefined
        ) {
          throw new DomainError("announcement_already_sent");
        }
        checkDates(input.expiresAt ?? null, null);
        changes.edited = true;
        await repo.updateAnnouncement(tx, id, changes);
        await audit.record(tx, {
          action: "announcement.updated",
          resourceType: "announcement",
          resourceId: id,
        });
        return;
      }
      if (input.channels !== undefined) changes.channels = input.channels;
      if (input.important !== undefined) changes.important = input.important;
      let entries: AnnouncementAudienceInput | null = null;
      if (input.audience !== undefined && row.audienceId) {
        entries = await this.audienceFor(tx, row.groupId, input.audience);
        await audiences.replaceAudience(tx, context.clubId, row.audienceId, entries);
      }
      // Sending uses the given time (or the one it had); `send: false` makes
      // it a draft again; a scheduled one can be moved.
      const scheduledAt =
        input.scheduledAt !== undefined
          ? (input.scheduledAt ?? null)
          : (row.scheduledAt?.toISOString() ?? null);
      if (input.send === true) changes.scheduledAt = scheduledAt;
      else if (input.send === false) changes.scheduledAt = null;
      else if (row.scheduledAt && input.scheduledAt !== undefined)
        changes.scheduledAt = scheduledAt;
      checkDates(
        input.expiresAt ?? null,
        input.send === true || (row.scheduledAt && input.scheduledAt) ? scheduledAt : null,
      );
      const channels = input.channels ?? row.channels;
      if (input.send && channels.includes("email")) {
        await this.checkEmailLimit(
          tx,
          context.clubId,
          entries ?? (await this.storedEntries(tx, row.audienceId)),
        );
      }
      await repo.updateAnnouncement(tx, id, changes);
      await audit.record(tx, {
        action: "announcement.updated",
        resourceType: "announcement",
        resourceId: id,
      });
      if (input.send === true && !scheduledAt) await this.sendNow(tx, context.clubId, id);
    });
  }

  /** Withdraws an announcement: off the board, and nothing more is delivered. */
  withdraw(context: TenantContext, id: string): Promise<void> {
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findAnnouncement(tx, id, personId, true);
      if (!row) throw new DomainError("not_found");
      if (row.withdrawnAt) return;
      await repo.withdraw(tx, id, personId);
      await audit.record(tx, {
        action: "announcement.withdrawn",
        resourceType: "announcement",
        resourceId: id,
      });
      if (row.sentAt) {
        await outbox.publish(tx, "announcement.withdrawn", {
          clubId: context.clubId,
          announcementId: id,
        });
      }
    });
  }

  /** Deletes an announcement (its reads with it; undelivered notices are stopped). */
  remove(context: TenantContext, id: string): Promise<void> {
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findAnnouncement(tx, id, personId, true);
      if (!row) throw new DomainError("not_found");
      await repo.deleteAnnouncement(tx, id);
      await audit.record(tx, {
        action: "announcement.deleted",
        resourceType: "announcement",
        resourceId: id,
      });
      if (row.sentAt && !row.withdrawnAt) {
        await outbox.publish(tx, "announcement.withdrawn", {
          clubId: context.clubId,
          announcementId: id,
        });
      }
    });
  }

  /** Marks it read by the caller (and its notice in the inbox). */
  markRead(context: TenantContext, id: string): Promise<void> {
    const personId = actorPersonId(context);
    return this.db.withTenant(context, (tx) => repo.markRead(tx, context.clubId, id, personId));
  }

  /** "Anslagstavlan" across the caller's clubs and groups (outside a club). */
  myBoard(
    context: ActorContext,
    query: { cursor?: string | undefined; limit: number },
  ): Promise<BoardPage> {
    return this.db.withActor(context, async (tx) => {
      // At most limit + 1 (and PINNED_MAX) per club: merged here, newest first.
      const found = await repo.myBoard(tx, {
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
        pinnedLimit: PINNED_MAX,
      });
      const pinned = found.pinned.sort(newestFirst).slice(0, PINNED_MAX);
      const rows = found.rest.sort(newestFirst);
      const items = rows.slice(0, query.limit);
      return {
        pinned,
        items,
        nextCursor: rows.length > query.limit ? items.at(-1)!.id : null,
      };
    });
  }

  /** A group's board (for its senders, with what is outside their own audience). */
  groupBoard(
    context: TenantContext,
    groupId: string,
    query: { cursor?: string | undefined; limit: number; manage: boolean },
  ): Promise<BoardPage> {
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const pinned = query.cursor
        ? []
        : await repo.groupBoard(tx, {
            groupId,
            personId,
            manage: query.manage,
            pinned: true,
            cursor: null,
            limit: PINNED_MAX,
          });
      const rows = await repo.groupBoard(tx, {
        groupId,
        personId,
        manage: query.manage,
        pinned: false,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items = rows.slice(0, query.limit);
      return { pinned, items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
    });
  }

  /** The club's (or a group's) archive: drafts, scheduled, sent and withdrawn. */
  archive(
    context: TenantContext,
    query: { groupId: string | null; cursor?: string | undefined; limit: number },
  ): Promise<{ rows: repo.AnnouncementRow[]; nextCursor: string | null }> {
    const personId = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.archive(tx, {
        clubId: context.clubId,
        groupId: query.groupId,
        personId,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items = rows.slice(0, query.limit);
      return { rows: items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
    });
  }

  /** What happened to it: counts per channel and reads (a system read of the notices). */
  recipients(context: TenantContext, id: string): ReturnType<typeof repo.recipients> {
    return this.db.withSystem("announcements:recipients", { clubId: context.clubId }, (tx) =>
      repo.recipients(tx, id),
    );
  }

  /** The composer's counts for an audience (a group's default: the group). */
  preview(
    context: TenantContext,
    input: { groupId: string | null; audience: AnnouncementAudienceInput },
  ): Promise<{ recipients: number; withEmail: number; withApp: number }> {
    return this.db.withTenant(context, async (tx) =>
      repo.reach(tx, context.clubId, await this.audienceFor(tx, input.groupId, input.audience)),
    );
  }

  // --- Pictures in the text -----------------------------------------------------

  /** A new picture: its upload link. It is the writer's until an announcement has it. */
  startPicture(
    context: TenantContext,
    { contentType, size }: StartTextPictureInput,
  ): Promise<PictureUploadStarted> {
    const { storage } = this;
    if (!storage) throw new DomainError("pictures_storage_unavailable");
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const since = new Date(Date.now() - DAY_SECONDS * 1000);
      if ((await repo.uploadsSince(tx, me, since)) >= ANNOUNCEMENT_PICTURES_PER_DAY) {
        throw new DomainError("picture_upload_limit");
      }
      const pictureId = uuidv7();
      const row = { id: pictureId, clubId: context.clubId, contentType, size, uploadedBy: me };
      await repo.insertPicture(tx, row);
      return {
        pictureId,
        uploadUrl: storage.presignUpload(announcementPictureUploadKey(pictureId), {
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
  completePicture(context: TenantContext, pictureId: string): Promise<void> {
    const me = actorPersonId(context);
    const { clubId } = context;
    return this.db.withTenant(context, async (tx) => {
      const status = await repo.lockUpload(tx, clubId, me, pictureId);
      if (!status) throw new DomainError("not_found");
      if (status === "processing" || status === "ready") return;
      if (status !== "uploading") throw new DomainError("picture_upload_not_open");
      await repo.markProcessing(tx, pictureId);
      await outbox.publish(tx, "announcement.picture.uploaded", { clubId, pictureId });
    });
  }

  /** Links signed at the start of the day, so that a browser keeps the image all day. */
  private images(picture: repo.PictureRow): TextPicture["images"] {
    const { storage } = this;
    if (!storage || picture.status !== "ready") return null;
    // eslint-disable-next-line laganda/no-utc-today -- a day-long bucket that keeps a signed address the same, nobody's date
    const signedAt = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const url = (size: TextPictureSize) =>
      storage.presignView(announcementPictureObjectKey(picture.id, size), {
        expiresSeconds: 2 * DAY_SECONDS,
        signedAt,
      });
    return { small: url("small"), large: url("large") };
  }

  /** The text's pictures are the announcement's from now on; those it no longer has are let go. */
  private async usePictures(
    tx: Tx,
    clubId: string,
    announcementId: string,
    me: string,
    before: string | null,
    body: string,
  ): Promise<void> {
    const pictureIds = picturesIn(body);
    if (pictureIds.length > 0) {
      const found = await repo.usePictures(tx, { clubId, announcementId, me, pictureIds });
      if (found < pictureIds.length) throw new DomainError("announcement_picture_unknown");
    }
    if (before !== null && picturesIn(before).some((id) => !pictureIds.includes(id))) {
      await repo.dropOtherPictures(tx, announcementId, pictureIds);
    }
  }

  // --- Helpers ----------------------------------------------------------------

  /**
   * The audience to store: the given one within the group's, or the default.
   * A section's default is the section with everything below it, one for an
   * occasion its groups with theirs (ADR 0101), a
   * collection's the collection (P3.20, ADR 0069); either may also be
   * narrowed to the group itself or some of its roles.
   */
  private async audienceFor(
    tx: Tx,
    groupId: string | null,
    entries: AnnouncementAudienceInput | undefined,
  ): Promise<AnnouncementAudienceInput> {
    if (!groupId) return entries ?? [{ kind: "club" }];
    // The kind decides the default and whether a collection entry fits; a
    // given audience of the group's own entries needs no lookup.
    const kind =
      !entries || entries.some((e) => e.kind === "collection")
        ? await repo.groupKind(tx, groupId)
        : null;
    if (!entries) {
      return kind === "section" || kind === "occasion"
        ? [{ kind: "group_tree", groupId }]
        : kind === "collection"
          ? [{ kind: "collection", groupId }]
          : [{ kind: "group", groupId }];
    }
    const within = (e: AnnouncementAudienceInput[number]) =>
      ((e.kind === "group" || e.kind === "group_roles" || e.kind === "group_tree") &&
        e.groupId === groupId) ||
      (e.kind === "collection" && e.groupId === groupId && kind === "collection");
    if (!entries.every(within)) throw new DomainError("audience_outside_group");
    return entries;
  }

  private async storedEntries(
    tx: Tx,
    audienceId: string | null,
  ): Promise<AnnouncementAudienceInput> {
    if (!audienceId) return [{ kind: "club" }];
    const rows = (await audiences.audienceEntries(tx, [audienceId])).get(audienceId) ?? [];
    return rows.map((e) =>
      e.kind === "group" || e.kind === "group_tree" || e.kind === "collection"
        ? { kind: e.kind, groupId: e.groupId! }
        : e.kind === "group_roles"
          ? { kind: "group_roles", groupId: e.groupId!, roleIds: e.roleIds }
          : e.kind === "club_role"
            ? { kind: "club_role", roleId: e.roleIds[0]! }
            : { kind: "club" },
    );
  }

  /** Refuses email when the club's emails in 24 hours would pass the operator's limit. */
  private async checkEmailLimit(
    tx: Tx,
    clubId: string,
    entries: AnnouncementAudienceInput,
  ): Promise<void> {
    if (this.emailsPerClubDay <= 0) return;
    const sent = await repo.emailsLastDay(tx, clubId);
    const { withEmail } = await repo.reach(tx, clubId, entries);
    if (sent + withEmail > this.emailsPerClubDay) {
      throw new DomainError("announcement_email_limit");
    }
  }

  private async sendNow(tx: Tx, clubId: string, id: string): Promise<void> {
    await repo.updateAnnouncement(tx, id, { sent: true, scheduledAt: null });
    await audit.record(tx, {
      action: "announcement.published",
      resourceType: "announcement",
      resourceId: id,
    });
    await outbox.publish(tx, "announcement.sent", { clubId, announcementId: id });
  }
}

/** The expiry is in the future, and so is a schedule. */
function checkDates(expiresAt: string | null, scheduledAt: string | null): void {
  const now = Date.now();
  if (expiresAt && Date.parse(expiresAt) <= now) throw new DomainError("announcement_expiry_past");
  if (scheduledAt && Date.parse(scheduledAt) <= now) {
    throw new DomainError("announcement_schedule_past");
  }
}

export type { AnnouncementChannel };
