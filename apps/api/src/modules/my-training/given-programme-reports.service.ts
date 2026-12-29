// SPDX-License-Identifier: AGPL-3.0-only
// "Anmäl" on programmes that leaders give (P3.38 part B, R14): hidden at once
// for everybody but the club's safeguarding officers, and never judged by the
// one it is about. The report keeps the text and holds the pictures and films,
// so that taking it back, or a consent, does not end the case.

import { type ActorContext, audit, type Database, outbox, type TenantContext } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type CloseGivenProgrammeReportInput,
  type GivenProgrammeReportsQuery,
  type ProgrammeContent,
  type ReportGivenProgrammeInput,
  type TrainingMedia,
  uuidv7,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import * as repo from "./given-programme-reports.repository.ts";
import { type GivenProgrammesService, recordGiven } from "./given-programmes.service.ts";
import { openProgramme, sealProgramme } from "./programme-content.ts";
import { givenMediaView } from "./training-media-view.ts";
import { copySource, findProgramme, originsOf } from "./training-programmes.repository.ts";

const REPORTS = "given_programme_reports";

/** What was reported, as it was read. */
interface Reported {
  clubId: string;
  groupId: string | null;
  originId: string;
  revision: number;
  toOne: boolean;
  authorId: string;
  writtenAt: Date;
  content: ProgrammeContent;
}

export class GivenProgrammeReportsService {
  private readonly db: Database;
  private readonly encryption: FieldEncryption;
  private readonly storage: ObjectStorage | null;
  private readonly given: GivenProgrammesService;

  constructor(
    db: Database,
    deps: {
      encryption: FieldEncryption;
      storage: ObjectStorage | null;
      given: GivenProgrammesService;
    },
  ) {
    this.db = db;
    this.encryption = deps.encryption;
    this.storage = deps.storage;
    this.given = deps.given;
  }

  get switchedOn(): boolean {
    return this.given.switchedOn;
  }

  /** By anybody who opens what a leader gave. */
  async report(context: ActorContext, id: string, input: ReportGivenProgrammeInput): Promise<void> {
    const row = await this.given.whole(context, id);
    await this.save(
      context,
      {
        clubId: row.clubId,
        groupId: row.groupId,
        originId: id,
        revision: row.revision,
        toOne: row.forPersonId !== null,
        authorId: row.authorId,
        writtenAt: row.updatedAt,
        content: row.content,
      },
      input,
    );
  }

  /** By whoever opens a person's copy: also when the leader's is gone. */
  async reportCopy(
    context: ActorContext,
    programmeId: string,
    input: ReportGivenProgrammeInput,
  ): Promise<void> {
    const reported = await this.db.withActor(context, async (tx): Promise<Reported | null> => {
      const row = await findProgramme(tx, programmeId);
      const source = row?.isGiven ? await copySource(tx, programmeId) : null;
      if (!row || !source) return null;
      const origin = (await originsOf(tx, row.personId, row.id)).get(row.id);
      if (!origin) return null;
      return {
        clubId: origin.clubId,
        groupId: null,
        ...source,
        toOne: origin.toOne,
        authorId: origin.authorId,
        writtenAt: new Date(origin.givenAt),
        content: await openProgramme(this.encryption, tx, row),
      };
    });
    // One's own programme is nobody's to report.
    if (!reported) throw new DomainError("not_found");
    await this.save(context, reported, input);
  }

  private async save(
    context: ActorContext,
    reported: Reported,
    input: ReportGivenProgrammeInput,
  ): Promise<void> {
    const me = actorPersonId(context);
    const { clubId, content, originId, revision, toOne } = reported;
    if (reported.authorId === me) throw new DomainError("chat_report_own");
    await this.db.withTenant({ ...context, clubId }, async (tx) => {
      if (await repo.alreadyReported(tx, { originId, revision, reporterId: me })) return;
      const id = uuidv7();
      await repo.insertReport(tx, {
        id,
        clubId,
        groupId: reported.groupId,
        originId,
        revision,
        toOne,
        reporterId: me,
        reportedId: reported.authorId,
        reason: input.reason,
        note: input.note || null,
        writtenAt: reported.writtenAt,
        sealed: await sealProgramme(this.encryption, tx, id, content, REPORTS),
      });
      await recordGiven(tx, toOne, {
        action: "given_programme.reported",
        resourceType: "given_programme_report",
        resourceId: id,
      });
      await outbox.publish(tx, "given_programme.reported", { clubId, reportId: id });
    });
  }

  // --- The safeguarding officers ------------------------------------------------------------------

  /** Never one about the officer who asks: for them it does not exist. */
  list(
    context: TenantContext,
    query: GivenProgrammeReportsQuery,
  ): Promise<{ items: repo.ReportRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.reportPage(tx, context.clubId, actorPersonId(context), {
        status: query.status ?? null,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items = rows.slice(0, query.limit);
      return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
    });
  }

  /** With what was reported, and its pictures and films while they are held. */
  one(
    context: TenantContext,
    id: string,
  ): Promise<{ report: repo.ReportRow; content: ProgrammeContent; media: TrainingMedia[] }> {
    return this.db.withTenant(context, async (tx) => {
      const report = await repo.findReport(tx, id, actorPersonId(context));
      if (!report) throw new DomainError("not_found");
      const media = await repo.reportedMedia(tx, id);
      return {
        report,
        content: await openProgramme(this.encryption, tx, report, REPORTS),
        media: media.map((m) => givenMediaView(this.storage, m)),
      };
    });
  }

  close(context: TenantContext, id: string, input: CloseGivenProgrammeReportInput): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const by = actorPersonId(context);
      const report = await repo.findReport(tx, id, by, true);
      if (!report) throw new DomainError("not_found");
      if (report.status === "closed") throw new DomainError("chat_report_closed");
      await repo.closeReport(tx, id, { outcome: input.outcome, note: input.note || null, by });
      await audit.record(tx, {
        action: "given_programme.report_closed",
        resourceType: "given_programme_report",
        resourceId: id,
      });
    });
  }
}
