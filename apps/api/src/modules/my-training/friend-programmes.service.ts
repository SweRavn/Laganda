// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes between friends (P3.38 part C, ADR 0100;
// docs/dpia-my-training.md, section 12, K1 to K7). A gift: a copy that the
// friend keeps, of what one has written oneself.
// - Everything is asked of the database at every request: who are friends, and
//   what is offered, hidden or taken back.
// - The giver is never told what became of it. So no answer, refusal or limit
//   for them may follow from it, and nothing here says a report has been made:
//   what a giver gets comes from `repo.given()`, `repo.giftToRenew()` and
//   `repo.friendsToGiveTo()` alone, which read nothing of the friend's.
// - Events, the audit log and the history hold IDs, never what was given.
import {
  type ActorContext,
  audit,
  type Database,
  operatorActions,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type AuditAction,
  type CloseFriendProgrammeReportInput,
  FRIEND_PROGRAMMES_A_DAY,
  FRIEND_PROGRAMMES_AT_A_TIME,
  type FriendCommentReportsQuery,
  type FriendProgramme,
  type FriendProgrammeOffers,
  type GivenToFriend,
  type GivenToFriendPage,
  type GivenToFriends,
  type GivenToFriendsQuery,
  type GiveToFriendsInput,
  type ProgrammeContent,
  programmeMediaIds,
  type ReportFriendProgrammeInput,
  TRAINING_FRIENDS_TEXT_VERSION,
  TRAINING_PROGRAMME_LIMITS,
  type TrainingMedia,
  uuidv7,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import { type FriendProgrammeSide, PersonPresenter } from "../authorization/index.ts";
import * as repo from "./friend-programmes.repository.ts";
import { openHead, openProgramme, sealGifts, sealProgramme } from "./programme-content.ts";
import { agreedVersion } from "./training-friends.repository.ts";
import { givenMediaView, trainingMediaView } from "./training-media-view.ts";
import { findProgramme, mediaOfFriends } from "./training-programmes.repository.ts";
import { pickSubject, type SubjectView, trainingSubjects } from "./training-subjects.ts";

const GIFTS = "friend_programmes";
const REPORTS = "friend_programme_reports";

export interface FriendProgrammeReportWhole {
  report: repo.ReportRow;
  content: ProgrammeContent;
  media: TrainingMedia[];
}

export class FriendProgrammesService {
  private readonly db: Database;
  private readonly encryption: FieldEncryption;
  private readonly storage: ObjectStorage | null;
  /** FEATURE_TRAINING_FRIENDS, which needs FEATURE_MY_TRAINING. */
  private readonly switch: Switch;

  constructor(
    db: Database,
    deps: { encryption: FieldEncryption; storage: ObjectStorage | null; switchedOn: Switch },
  ) {
    this.db = db;
    this.encryption = deps.encryption;
    this.storage = deps.storage;
    this.switch = deps.switchedOn;
  }

  /** Asked each time: the operators turn it on and off (ADR 0107). */
  get switchedOn(): boolean {
    return isSwitchedOn(this.switch);
  }

  // --- The giver's -----------------------------------------------------------------------------

  /** One's own programme as it is now, to these friends or to none of them. */
  give(
    context: ActorContext,
    programmeId: string,
    { clientId, personIds }: GiveToFriendsInput,
  ): Promise<GivenToFriends> {
    return this.own(context, async (tx, me) => {
      const version = await agreedVersion(tx, me);
      if (version === null) throw new DomainError("training_friends_consent");
      // The first text said that programmes are never shown to friends.
      if (version < TRAINING_FRIENDS_TEXT_VERSION) throw new DomainError("training_friends_text");
      const friends = await repo.friendsToGiveTo(tx, personIds, clientId);
      // The same answer for a friend no longer, somebody never asked and nobody at all.
      if (friends.length !== personIds.length) throw new DomainError("friend_programme_people");
      const fresh = friends.filter((f) => f.givenId === null);
      const ids = friends.flatMap((f) => f.givenId ?? []);
      if (fresh.length > 0) {
        if (fresh.some((f) => f.waiting >= FRIEND_PROGRAMMES_AT_A_TIME)) {
          throw new DomainError("friend_programmes_full");
        }
        if (fresh[0]!.today + fresh.length > FRIEND_PROGRAMMES_A_DAY) {
          throw new DomainError("friend_programmes_limit");
        }
        const from = await this.source(tx, me, programmeId, fresh[0]!.young);
        const sealed = await sealGifts(
          this.encryption,
          tx,
          fresh.map(() => uuidv7()),
          from.content,
        );
        const gifts = fresh.map(({ friendshipId }, i) => ({ friendshipId, ...sealed[i]! }));
        const given = await repo.give(tx, { programmeId, clientId, ...from }, gifts);
        // Changed or deleted while it was sealed.
        if (given !== gifts.length) throw new DomainError("friend_programme_changed");
        for (const { id } of gifts) ids.push(id);
        await audit.recordMany(
          tx,
          gifts.map((g) => event("friend_programme.given", g.id)),
        );
        await outbox.publishMany(
          tx,
          "friend_programme.given",
          gifts.map((g) => ({ friendProgrammeId: g.id })),
        );
      }
      const items = await this.lines(tx, await repo.given(tx, me, { ids }), true);
      return { items, mediaLeftOut: items.some((i) => i.mediaLeftOut) };
    });
  }

  /** What a person has given and not taken back, newest first; for them and their guardians. */
  given(context: ActorContext, query: GivenToFriendsQuery): Promise<GivenToFriendPage> {
    return this.db.withActor(context, async (tx) => {
      const { personId, self } = await this.subject(tx, context, query.personId);
      const own = self && !context.onBehalfOf;
      const rows = await repo.given(tx, personId, {
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items = await this.lines(tx, rows.slice(0, query.limit), own);
      return {
        personId,
        canChange: own,
        items,
        nextCursor: rows.length > query.limit ? items.at(-1)!.id : null,
      };
    });
  }

  /** The programme as it is now, over what was given. A copy that was added stays as it is. */
  giveNewest(context: ActorContext, id: string): Promise<GivenToFriend> {
    return this.own(context, async (tx, me) => {
      const gift = await repo.giftToRenew(tx, id);
      if (!gift) throw new DomainError("not_found");
      if (!gift.programmeId) throw new DomainError("friend_programme_source_gone");
      const from = await this.source(tx, me, gift.programmeId, gift.young);
      // Said twice, or nothing has been changed since: it is the newest already.
      if (from.revision !== gift.sourceRevision) {
        if (!gift.countsWaiting && gift.waiting >= FRIEND_PROGRAMMES_AT_A_TIME) {
          throw new DomainError("friend_programmes_full");
        }
        if (!gift.countsToday && gift.today >= FRIEND_PROGRAMMES_A_DAY) {
          throw new DomainError("friend_programmes_limit");
        }
        const [sealed] = await sealGifts(this.encryption, tx, [id], from.content);
        if (!(await repo.renew(tx, { ...sealed!, ...from }))) throw new DomainError("not_found");
        await audit.record(tx, event("friend_programme.changed", id));
        await outbox.publish(tx, "friend_programme.given", { friendProgrammeId: id });
      }
      const [line] = await this.lines(tx, await repo.given(tx, me, { ids: [id] }), true);
      if (!line) throw new DomainError("not_found");
      return line;
    });
  }

  /** Gone for a friend who has not added it, and its pictures and films for whoever has. */
  takeBack(context: ActorContext, id: string): Promise<void> {
    return this.own(context, async (tx) => {
      if (!(await repo.takeBack(tx, id))) throw new DomainError("not_found");
      await audit.record(tx, event("friend_programme.taken_back", id));
    });
  }

  // --- The friend's ------------------------------------------------------------------------------

  /** What a person has got and not added, also what they put aside. */
  offers(context: ActorContext, personId: string | undefined): Promise<FriendProgrammeOffers> {
    return this.db.withActor(context, async (tx) => {
      const subject = await this.subject(tx, context, personId);
      const items: FriendProgrammeOffers["items"] = [];
      for (const row of await repo.got(tx, subject.personId)) {
        items.push({
          id: row.id,
          person: PersonPresenter.trainingFriend(row.friend),
          ...(await openHead(this.encryption, tx, row, GIFTS)),
          givenAt: row.offeredAt.toISOString(),
          state: row.putAside ? "put_aside" : "new",
        });
      }
      return {
        personId: subject.personId,
        canAnswer: subject.self && !context.onBehalfOf,
        items,
      };
    });
  }

  /** One, as the giver or the friend (or a guardian of theirs) reads it: the policy says which. */
  one(
    context: ActorContext,
    id: string,
    as: { reads: FriendProgrammeSide; answer: boolean; report: boolean; change: boolean },
  ): Promise<FriendProgramme> {
    const { side, personId, self } = as.reads;
    return this.db.withActor(context, async (tx) => {
      const given = side === "giver";
      const [row] = given
        ? await repo.given(tx, personId, { ids: [id] })
        : await repo.got(tx, personId, id);
      if (!row) throw new DomainError("not_found");
      const copy = "copyId" in row && row.copyId !== null ? row : null;
      const content = row.sealed === null ? null : await this.open(tx, id, row.sealed);
      const media = content ? await this.media(tx, id, personId, content) : [];
      const view = given && self ? trainingMediaView : givenMediaView;
      return {
        id,
        personId,
        given,
        friend: PersonPresenter.trainingFriend(row.friend),
        ...(await openHead(this.encryption, tx, row, GIFTS)),
        revision: row.revision,
        givenAt: row.offeredAt.toISOString(),
        content,
        media: media.map((m) => view(this.storage, m)),
        state: "putAside" in row ? (copy ? "added" : row.putAside ? "put_aside" : "new") : null,
        programmeId: copy?.copyId ?? null,
        newer: copy !== null && (copy.copyRevision ?? 0) < row.revision,
        canAnswer: as.answer,
        canReport: !given && as.report,
        canChange: as.change,
      };
    });
  }

  /** Adds it, or takes its newer version into the copy that is there. Answers with the copy's ID. */
  add(context: ActorContext, id: string, revision: number): Promise<string> {
    return this.own(context, async (tx, me) => {
      const [row] = await repo.got(tx, me, id);
      if (!row?.sealed) throw new DomainError("not_found");
      if (row.revision !== revision) throw new DomainError("friend_programme_changed");
      if (row.copyId && row.copyRevision === revision) return row.copyId;
      const copyId = row.copyId ?? uuidv7();
      const content = await this.open(tx, id, row.sealed);
      const added = await repo.add(tx, {
        id,
        revision,
        copyId,
        sealed: await sealProgramme(this.encryption, tx, copyId, content),
        max: TRAINING_PROGRAMME_LIMITS.perPerson,
      });
      if (!added) throw new DomainError("not_found");
      if (added.result === "changed") throw new DomainError("friend_programme_changed");
      if (added.result === "full") throw new DomainError("training_programmes_full");
      await audit.record(tx, {
        action: "friend_programme.added",
        resourceType: "training_programme",
        resourceId: added.copyId,
      });
      return added.copyId;
    });
  }

  /** "Inte nu". The giver is not told. One that is added is not put aside: its copy is deleted. */
  putAside(context: ActorContext, id: string): Promise<void> {
    return this.own(context, async (tx) => {
      if (!(await repo.putAside(tx, id))) throw new DomainError("not_found");
    });
  }

  // --- Reports -------------------------------------------------------------------------------------

  /** What the caller, or a child of theirs, has got: hidden at once, a copy too. */
  report(
    context: ActorContext,
    id: string,
    friendId: string,
    input: ReportFriendProgrammeInput,
  ): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      const read = await this.whatWasRead(tx, id, friendId, input.copy ?? false);
      const reportId = uuidv7();
      const made = await repo.report(tx, {
        id: reportId,
        originId: id,
        revision: read?.revision ?? 1,
        reason: input.reason,
        note: input.note,
        writtenAt: read?.at ?? new Date(),
        sealed: read && (await sealProgramme(this.encryption, tx, reportId, read.content, REPORTS)),
        mediaIds: read ? programmeMediaIds(read.content) : [],
      });
      if (!made) throw new DomainError("not_found");
      // Hidden already, or judged as harmless: nothing more to say.
      if (!made.isNew) return;
      await audit.record(tx, event("friend_programme.reported", reportId));
      await outbox.publish(tx, "friend_programme.reported", { reportId, clubId: made.clubId });
    });
  }

  /** The club's: from somebody under 18. Never one about whoever asks. */
  clubReports(context: TenantContext, query: FriendCommentReportsQuery) {
    return this.db.withTenant(context, (tx) => this.reports(tx, context.clubId, context, query));
  }

  /** Those between adults, for the operators who moderate. */
  opsReports(operator: ActorContext, query: FriendCommentReportsQuery) {
    return this.db.withActor(operator, (tx) => this.reports(tx, null, operator, query));
  }

  clubReport(context: TenantContext, reportId: string): Promise<FriendProgrammeReportWhole> {
    return this.db.withTenant(context, (tx) =>
      this.wholeReport(tx, context.clubId, context, reportId),
    );
  }

  opsReport(operator: ActorContext, reportId: string): Promise<FriendProgrammeReportWhole> {
    return this.db.withActor(operator, (tx) => this.wholeReport(tx, null, operator, reportId));
  }

  closeClubReport(
    context: TenantContext,
    reportId: string,
    input: CloseFriendProgrammeReportInput,
  ): Promise<void> {
    return this.db.withTenant(context, (tx) =>
      this.close(tx, context.clubId, context, reportId, input),
    );
  }

  closeOpsReport(
    operator: ActorContext,
    reportId: string,
    input: CloseFriendProgrammeReportInput,
  ): Promise<void> {
    return this.db.withActor(operator, async (tx) => {
      await this.close(tx, null, operator, reportId, input);
      await operatorActions.record(tx, {
        action: "friend_programme.report_closed",
        resourceType: "friend_programme_report",
        resourceId: reportId,
        reason: null,
      });
    });
  }

  // --- "Download my data" ------------------------------------------------------------------------------

  /**
   * What a person has given and got, as the one who asked for the file may read
   * it; null for others. Copies are among their programmes. Never what became
   * of what they gave.
   */
  async exportInTx(tx: Tx, personId: string, requesterId: string) {
    const people = await trainingSubjects(tx, requesterId, new Date());
    if (!people.some((s) => s.personId === personId)) return null;
    const rows: {
      id: string;
      given: boolean;
      personId: string;
      title: string;
      sessions: number;
      at: Date;
      putAside: boolean | null;
      content: ProgrammeContent | null;
    }[] = [];
    let cursor: string | null = null;
    do {
      const page: repo.GivenRow[] = await repo.given(tx, personId, { cursor, limit: EXPORT_PAGE });
      const whole = page.length
        ? await repo.given(tx, personId, { ids: page.map((g) => g.id) })
        : [];
      for (const g of whole) {
        rows.push({
          id: g.id,
          given: true,
          personId: g.friend.personId,
          ...(await openHead(this.encryption, tx, g, GIFTS)),
          at: g.offeredAt,
          putAside: null,
          content: g.sealed === null ? null : await this.open(tx, g.id, g.sealed),
        });
      }
      cursor = page.length === EXPORT_PAGE ? page.at(-1)!.id : null;
    } while (cursor !== null);
    for (const { id } of await repo.got(tx, personId)) {
      const [g] = await repo.got(tx, personId, id);
      if (!g?.sealed) continue;
      rows.push({
        id,
        given: false,
        personId: g.friend.personId,
        ...(await openHead(this.encryption, tx, g, GIFTS)),
        at: g.offeredAt,
        putAside: g.putAside,
        content: await this.open(tx, id, g.sealed),
      });
    }
    return rows;
  }

  // -----------------------------------------------------------------------------------------------

  /** Only for oneself: neither a guardian nor anybody acting for the person. */
  private own<T>(context: ActorContext, run: (tx: Tx, me: string) => Promise<T>): Promise<T> {
    const me = actorPersonId(context);
    if (context.onBehalfOf) throw new DomainError("not_allowed");
    return this.db.withActor(context, (tx) => run(tx, me));
  }

  private async subject(
    tx: Tx,
    context: ActorContext,
    personId: string | undefined,
  ): Promise<SubjectView> {
    const people = await trainingSubjects(tx, actorPersonId(context), new Date());
    return pickSubject(context, people, personId);
  }

  /** What the giver has written, as a friend gets it. */
  private async source(
    tx: Tx,
    me: string,
    programmeId: string,
    young: boolean,
  ): Promise<{
    content: ProgrammeContent;
    revision: number;
    leftOut: boolean;
    mediaIds: string[];
  }> {
    const row = await findProgramme(tx, programmeId, me);
    if (!row) throw new DomainError("not_found");
    if (row.isGiven) throw new DomainError("friend_programme_not_own");
    const content = await openProgramme(this.encryption, tx, row);
    const ids = programmeMediaIds(content);
    const shown = young || ids.length === 0 ? new Set<string>() : await repo.allowedMedia(tx, ids);
    return {
      content: forFriend(content, shown),
      revision: row.revision,
      leftOut: ids.some((id) => !shown.has(id)),
      mediaIds: [...shown],
    };
  }

  private open(tx: Tx, id: string, sealed: string): Promise<ProgrammeContent> {
    return openProgramme(this.encryption, tx, { id, sealed }, GIFTS);
  }

  /** Those that this text points at: another version may have others. */
  private async media(tx: Tx, id: string, personId: string, content: ProgrammeContent) {
    const ids = new Set(programmeMediaIds(content));
    if (ids.size === 0) return [];
    return (await mediaOfFriends(tx, id, personId)).filter((m) => ids.has(m.id));
  }

  /** `own`: for the giver; a guardian is not led to a programme they do not open. */
  private async lines(
    tx: Tx,
    rows: readonly repo.GivenRow[],
    own: boolean,
  ): Promise<GivenToFriend[]> {
    const lines: GivenToFriend[] = [];
    for (const row of rows) {
      lines.push({
        id: row.id,
        person: PersonPresenter.trainingFriend(row.friend),
        ...(await openHead(this.encryption, tx, row, GIFTS)),
        givenAt: row.givenAt.toISOString(),
        changedAt: row.revision > 1 ? row.offeredAt.toISOString() : null,
        mediaLeftOut: row.mediaLeftOut,
        programmeId: own ? row.programmeId : null,
        newer: own && row.newer,
      });
    }
    return lines;
  }

  /** The copy, when that was read or nothing is offered any more. Null: it is hidden. */
  private async whatWasRead(
    tx: Tx,
    id: string,
    friendId: string,
    copyFirst: boolean,
  ): Promise<{ content: ProgrammeContent; revision: number; at: Date } | null> {
    const offered = async () => {
      const [row] = await repo.got(tx, friendId, id);
      return row?.sealed
        ? {
            content: await this.open(tx, id, row.sealed),
            revision: row.revision,
            at: row.offeredAt,
          }
        : null;
    };
    const copied = async () => {
      const row = await repo.copyOf(tx, friendId, id);
      return (
        row && {
          content: await openProgramme(this.encryption, tx, row),
          revision: row.revision,
          at: row.givenAt,
        }
      );
    };
    return copyFirst
      ? ((await copied()) ?? (await offered()))
      : ((await offered()) ?? (await copied()));
  }

  private async reports(
    tx: Tx,
    clubId: string | null,
    context: ActorContext,
    query: FriendCommentReportsQuery,
  ): Promise<{ items: repo.ReportRow[]; nextCursor: string | null }> {
    const rows = await repo.reports(tx, clubId, actorPersonId(context), {
      status: query.status ?? null,
      cursor: query.cursor ?? null,
      limit: query.limit + 1,
    });
    const items = rows.slice(0, query.limit);
    return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
  }

  private async wholeReport(
    tx: Tx,
    clubId: string | null,
    context: ActorContext,
    reportId: string,
  ): Promise<FriendProgrammeReportWhole> {
    const [report] = await repo.reports(tx, clubId, actorPersonId(context), { reportId });
    if (!report) throw new DomainError("not_found");
    const sealed = { id: reportId, sealed: await repo.reportedText(tx, reportId) };
    const media = await repo.reportedMedia(tx, reportId);
    return {
      report,
      content: await openProgramme(this.encryption, tx, sealed, REPORTS),
      media: media.map((m) => givenMediaView(this.storage, m)),
    };
  }

  private async close(
    tx: Tx,
    clubId: string | null,
    context: ActorContext,
    reportId: string,
    input: CloseFriendProgrammeReportInput,
  ): Promise<void> {
    const by = actorPersonId(context);
    const report = await repo.lockReport(tx, clubId, reportId, by);
    if (!report) throw new DomainError("not_found");
    if (report.status === "closed") throw new DomainError("chat_report_closed");
    await repo.closeReport(tx, reportId, { outcome: input.outcome, note: input.note || null, by });
    await audit.record(tx, event("friend_programme.report_closed", reportId));
  }
}

const EXPORT_PAGE = 100;

/**
 * What a friend gets of a programme: not which club's training library an
 * exercise is from, and only these pictures and films.
 */
const forFriend = (content: ProgrammeContent, shown: ReadonlySet<string>): ProgrammeContent => ({
  ...content,
  sessions: content.sessions.map((s) => ({
    ...s,
    exercises: s.exercises.map((e) => ({
      ...e,
      library: null,
      media: e.media.filter((m) => shown.has(m.mediaId)),
    })),
  })),
});

const event = (action: AuditAction, resourceId: string) => ({
  action,
  resourceType: action.startsWith("friend_programme.report")
    ? "friend_programme_report"
    : "friend_programme",
  resourceId,
});
