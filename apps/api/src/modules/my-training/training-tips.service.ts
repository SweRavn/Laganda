// SPDX-License-Identifier: AGPL-3.0-only
// Tips from a team's leader (P3.25 part D, ADR 0082 decision 5): a workout to
// try, written by hand or taken from the training library, to the team or to
// some of it. Never an order: the days say when it is shown, nobody is
// reminded, and the leader learns how many did it from five people, never who.

import {
  type ActorContext,
  audit,
  type Database,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import {
  type SendTrainingTipInput,
  TIP_DEFAULT_DAYS,
  TIP_MAX_DAYS,
  type TrainingVersion,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import type { ChatService } from "../chat/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { TrainingLibraryService } from "../training-library/index.ts";
import { pickSubject, type SubjectView, trainingSubjects } from "./training-subjects.ts";
import * as repo from "./workout-sharing.repository.ts";

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export class TrainingTipsService {
  private readonly db: Database;
  private readonly chat: ChatService;
  private readonly clubs: ClubsService;
  private readonly library: TrainingLibraryService;
  /** FEATURE_MY_TRAINING. */
  private readonly switch: Switch;

  constructor(
    db: Database,
    deps: {
      chat: ChatService;
      clubs: ClubsService;
      library: TrainingLibraryService;
      switchedOn: Switch;
    },
  ) {
    this.db = db;
    this.chat = deps.chat;
    this.clubs = deps.clubs;
    this.library = deps.library;
    this.switch = deps.switchedOn;
  }

  /** Asked each time: the operators turn it on and off (ADR 0107). */
  get switchedOn(): boolean {
    return isSwitchedOn(this.switch);
  }

  /** To the team, or to those of it who are named. */
  send(context: TenantContext, groupId: string, tip: SendTrainingTipInput): Promise<string> {
    const { clubId } = context;
    return this.db.withTenant(context, async (tx) => {
      if (!(await repo.sharingOn(tx, clubId))) throw new DomainError("training_sharing_off");
      const me = actorPersonId(context);
      const asked = tip.personIds ? [...new Set(tip.personIds)] : null;
      const to = await repo.teamParticipants(tx, groupId, asked);
      if (asked && to.length < asked.length) throw new DomainError("training_tip_people");
      await this.chat.requireMayWriteToInTx(
        tx,
        clubId,
        me,
        to.filter((id) => id !== me),
      );
      const { timeZone } = await this.clubs.getClubInTx(tx, clubId);
      const today = await repo.clubToday(tx, clubId, timeZone);
      const fromDay = tip.fromDay ?? today;
      const untilDay = tip.untilDay ?? addDays(fromDay, TIP_DEFAULT_DAYS - 1);
      if (untilDay < fromDay || untilDay < today || untilDay > addDays(fromDay, TIP_MAX_DAYS)) {
        throw new DomainError("training_tip_days");
      }
      const version = tip.trainingVersionId ?? null;
      if (version) await this.library.useInPlanInTx(tx, context, [version]);
      const [from] = version ? await this.library.versionsInTx(tx, [version]) : [];
      const title = tip.title ?? from?.content.title;
      if (!title) throw new DomainError("training_plan_unknown");
      const id = await repo.insertTip(tx, {
        clubId,
        groupId,
        authorId: me,
        personIds: asked,
        form: tip.form,
        title,
        text: tip.text || null,
        durationS: tip.durationS ?? null,
        distanceM: tip.distanceM ?? null,
        trainingVersionId: version,
        fromDay,
        untilDay,
      });
      await audit.record(tx, {
        action: "training_tip.sent",
        resourceType: "training_tip",
        resourceId: id,
      });
      await outbox.publish(tx, "training_tip.sent", { clubId, tipId: id });
      return id;
    });
  }

  /** A team's tips, newest first, for its leaders. */
  list(
    context: TenantContext,
    groupId: string,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ open: boolean; items: repo.TipRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.tipPage(tx, context.clubId, groupId, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      const items = rows.slice(0, page.limit);
      return {
        open: await repo.sharingOn(tx, context.clubId),
        items,
        nextCursor: rows.length > page.limit ? items.at(-1)!.id : null,
      };
    });
  }

  /** Taken back by any of the team's leaders. Workouts done from it stay. */
  remove(context: TenantContext, groupId: string, tipId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      if (!(await repo.deleteTip(tx, groupId, tipId))) throw new DomainError("not_found");
      await audit.record(tx, {
        action: "training_tip.removed",
        resourceType: "training_tip",
        resourceId: tipId,
      });
    });
  }

  // --- The person's --------------------------------------------------------------------------

  /** The tips somebody has got and has not put aside; none without the consent. */
  mine(
    context: ActorContext,
    personId: string | undefined,
  ): Promise<{ personId: string; items: repo.MyTipRow[] }> {
    return this.db.withActor(context, async (tx) => {
      const subject = await this.subject(tx, context, personId);
      return { personId: subject.personId, items: await repo.tipsFor(tx, subject.personId) };
    });
  }

  /** One, with what was taken from the library, as its club has it. */
  async one(
    context: ActorContext,
    tipId: string,
    personId: string | undefined,
  ): Promise<{ tip: repo.MyTipRow; version: TrainingVersion | null }> {
    const { tip } = await this.db.withActor(context, async (tx) => {
      const subject = await this.subject(tx, context, personId);
      return { tip: (await repo.tipsFor(tx, subject.personId, tipId))[0] };
    });
    if (!tip) throw new DomainError("not_found");
    const { trainingVersionId, clubId } = tip;
    if (!trainingVersionId) return { tip, version: null };
    const [version] = await this.db.withTenant({ ...context, clubId }, (tx) =>
      this.library.versionsInTx(tx, [trainingVersionId]),
    );
    return { tip, version: version ?? null };
  }

  /** "Inte nu": gone from one's own list. No leader is told. */
  dismiss(context: ActorContext, tipId: string, personId: string | undefined): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      const subject = await this.subject(tx, context, personId);
      if (!subject.rights.manage) throw new DomainError("training_consent_age");
      // Twice is once: a press that is sent again finds it put aside.
      if (await repo.tipDismissed(tx, subject.personId, tipId)) return;
      if ((await repo.tipsFor(tx, subject.personId, tipId)).length === 0) {
        throw new DomainError("not_found");
      }
      await repo.dismissTip(tx, subject.personId, tipId);
    });
  }

  private async subject(
    tx: Tx,
    context: ActorContext,
    personId: string | undefined,
  ): Promise<SubjectView> {
    const people = await trainingSubjects(tx, actorPersonId(context), new Date());
    return pickSubject(context, people, personId);
  }
}
