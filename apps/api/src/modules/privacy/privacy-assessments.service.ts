// SPDX-License-Identifier: AGPL-3.0-only
// Assessments before a sensitive function is turned on (P3.31 part B, ADR
// 0091). Whoever turns it on writes what it is for, who sees it and the
// risks; the data protection contact advises; the board or a club manager
// decides. The club is never stopped: without a decided assessment it goes on
// by giving the reason, which is recorded and told to the contact.
//
// A module with a sensitive function calls turnOnInTx in the transaction that
// turns it on. What is on is read from the club itself, never kept here.

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import {
  type AdviseAssessmentInput,
  AdviseAssessmentSchema,
  ASSESSED_FUNCTION_KEYS,
  type AssessedFunction,
  ASSESSMENT_COVERED_BY,
  type AssessmentStatus,
  type DecideAssessmentInput,
  DecideAssessmentSchema,
  squadsFunction,
  type WithoutAssessment,
  type WriteAssessmentInput,
  WriteAssessmentSchema,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { Club, ClubsService } from "../clubs/index.ts";
import * as repo from "./privacy-assessments.repository.ts";
import { isPublic } from "./privacy-cases.repository.ts";

export type { AssessmentRow } from "./privacy-assessments.repository.ts";

const RESOURCE = "privacy_assessment";

/** Whether each function is on in the club now. A new function says so here. */
const ASSESSED_FUNCTION_STATE: Record<
  AssessedFunction,
  (
    club: Club,
    now: {
      pageOn: boolean;
      filmOn: boolean;
      sharingOn: boolean;
      programmesOn: boolean;
      plansOn: boolean;
    },
  ) => boolean
> = {
  public_page: (_club, now) => now.pageOn,
  public_squads: (club) => squadsFunction(club.publicSquads) === "public_squads",
  public_squads_children: (club) => squadsFunction(club.publicSquads) === "public_squads_children",
  film_learning: (_club, now) => now.filmOn,
  workout_sharing: (_club, now) => now.sharingOn,
  person_programmes: (_club, now) => now.programmesOn,
  development_plans: (_club, now) => now.plansOn,
};

export class PrivacyAssessmentsService {
  private readonly db: Database;
  private readonly clubs: ClubsService;

  /** Functions that this installation does not have: nothing about them is asked of a club. */
  private readonly missing: () => ReadonlySet<AssessedFunction>;

  /** `film`, `training`, `development`: the installation's film, my_training and development_plans. */
  constructor(
    db: Database,
    deps: { clubs: ClubsService; film?: Switch; training?: Switch; development?: Switch },
  ) {
    this.db = db;
    this.clubs = deps.clubs;
    this.missing = () => {
      const missing = new Set<AssessedFunction>();
      if (!isSwitchedOn(deps.film ?? false)) missing.add("film_learning");
      if (!isSwitchedOn(deps.training ?? false)) {
        missing.add("workout_sharing").add("person_programmes");
      }
      if (!isSwitchedOn(deps.development ?? false)) missing.add("development_plans");
      return missing;
    };
  }

  private async statusInTx(tx: Tx, clubId: string): Promise<AssessmentStatus[]> {
    const club = await this.clubs.getClubInTx(tx, clubId);
    const pageOn = await isPublic(tx, club.slug);
    const switches = await repo.functionsOn(tx, clubId);
    const states = await repo.states(tx, clubId);
    const missing = this.missing();
    return ASSESSED_FUNCTION_KEYS.filter((fn) => !missing.has(fn)).map((fn) => {
      const on = ASSESSED_FUNCTION_STATE[fn](club, { pageOn, ...switches });
      const cleared = isCleared(states, fn);
      const waiting = states.get(fn)?.waiting ?? false;
      return { function: fn, on, cleared, waiting, asked: on && !cleared && !waiting };
    });
  }

  list(context: TenantContext): Promise<AssessmentStatus[]> {
    return this.db.withTenant(context, (tx) => this.statusInTx(tx, context.clubId));
  }

  /** Whether one function's assessment is done, for the function's own page: `list` reads far more. */
  cleared(context: TenantContext, fn: AssessedFunction): Promise<boolean> {
    return this.db.withTenant(context, async (tx) =>
      isCleared(await repo.states(tx, context.clubId), fn),
    );
  }

  page(
    context: TenantContext,
    fn: AssessedFunction,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{
    status: AssessmentStatus;
    items: repo.AssessmentRow[];
    nextCursor: string | null;
    hasAdviser: boolean;
  }> {
    return this.db.withTenant(context, async (tx) => {
      const status = (await this.statusInTx(tx, context.clubId)).find((s) => s.function === fn);
      if (!status) throw new DomainError("not_found");
      const rows = await repo.versions(tx, context.clubId, fn, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      const items = rows.slice(0, page.limit);
      return {
        status,
        items,
        nextCursor: rows.length > page.limit ? items.at(-1)!.id : null,
        hasAdviser: await repo.hasAdviser(tx, context.clubId),
      };
    });
  }

  /** Writes the assessment, or changes the one that waits; advice on the old text goes. */
  async write(
    context: TenantContext,
    fn: AssessedFunction,
    input: WriteAssessmentInput,
  ): Promise<void> {
    const data = parseInput(WriteAssessmentSchema, input);
    const text = { ...data, measures: data.measures === "" ? null : data.measures };
    const by = actorPersonId(context);
    await this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      await repo.lock(tx, clubId);
      const { row: open, next } = await repo.open(tx, clubId, fn);
      // Saved again without a change: the advice still holds, and nobody is told.
      const same =
        open?.state === "waiting" &&
        (["purpose", "audience", "risks", "measures"] as const).every(
          (key) => open[key] === text[key],
        );
      if (same) return;
      let id: string;
      if (open) {
        id = open.id;
        await repo.rewrite(tx, id, { ...text, by });
      } else {
        id = await repo.insertWritten(tx, clubId, fn, next, { ...text, by });
      }
      await audit.record(tx, {
        action: "privacy_assessment.written",
        resourceType: RESOURCE,
        resourceId: id,
      });
      await outbox.publish(tx, "privacy_assessment.written", { clubId, assessmentId: id });
    });
  }

  /** The one that waits, as the reader saw it; refused when its text has changed since. */
  private async waitingInTx(
    tx: Tx,
    clubId: string,
    fn: AssessedFunction,
    writtenAt: string,
  ): Promise<repo.AssessmentRow> {
    await repo.lock(tx, clubId);
    const { row } = await repo.open(tx, clubId, fn);
    if (row?.state !== "waiting") throw new DomainError("privacy_assessment_not_waiting");
    if (row.writtenAt?.getTime() !== new Date(writtenAt).getTime()) {
      throw new DomainError("privacy_assessment_changed");
    }
    return row;
  }

  /** The contact's advice. It is only advice; given again it replaces the one before. */
  async advise(
    context: TenantContext,
    fn: AssessedFunction,
    input: AdviseAssessmentInput,
  ): Promise<void> {
    const { writtenAt, ...advice } = parseInput(AdviseAssessmentSchema, input);
    const by = actorPersonId(context);
    await this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const row = await this.waitingInTx(tx, clubId, fn, writtenAt);
      await repo.advise(tx, row.id, { ...advice, by });
      await audit.record(tx, {
        action: "privacy_assessment.advised",
        resourceType: RESOURCE,
        resourceId: row.id,
        changedFields: ["advice"],
      });
      await outbox.publish(tx, "privacy_assessment.advised", { clubId, assessmentId: row.id });
    });
  }

  /** The club's decision. It turns nothing on or off: that is done where the function is. */
  async decide(
    context: TenantContext,
    fn: AssessedFunction,
    input: DecideAssessmentInput,
  ): Promise<void> {
    const { writtenAt, decision, reason } = parseInput(DecideAssessmentSchema, input);
    const by = actorPersonId(context);
    await this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const row = await this.waitingInTx(tx, clubId, fn, writtenAt);
      if (decision === "on" && row.advice === "advise_against" && reason === null) {
        throw new DomainError("privacy_assessment_reason_needed");
      }
      await repo.decide(tx, row.id, { decision, reason, by });
      await audit.record(tx, {
        action: "privacy_assessment.decided",
        resourceType: RESOURCE,
        resourceId: row.id,
        changedFields: ["decision"],
      });
      await outbox.publish(tx, "privacy_assessment.decided", { clubId, assessmentId: row.id });
    });
  }

  /**
   * Called where a sensitive function is turned on, in the same transaction.
   * It passes when the club has decided for it on a written assessment, or
   * gives the reason to go on without one; else `privacy_assessment_needed`.
   */
  async turnOnInTx(
    tx: Tx,
    context: TenantContext,
    fn: AssessedFunction,
    without: WithoutAssessment | undefined,
  ): Promise<void> {
    const { clubId } = context;
    await repo.lock(tx, clubId);
    if (isCleared(await repo.states(tx, clubId), fn)) return;
    if (!without) throw new DomainError("privacy_assessment_needed");
    const by = actorPersonId(context);
    // One that waits goes on waiting: a reason to start does not decide it.
    const { next } = await repo.open(tx, clubId, fn);
    const id = await repo.insertSkipped(tx, clubId, fn, next, { reason: without.reason, by });
    await audit.record(tx, {
      action: "privacy_assessment.skipped",
      resourceType: RESOURCE,
      resourceId: id,
    });
    await outbox.publish(tx, "privacy_assessment.decided", { clubId, assessmentId: id });
  }
}

function isCleared(states: Awaited<ReturnType<typeof repo.states>>, fn: AssessedFunction): boolean {
  const wider = ASSESSMENT_COVERED_BY[fn];
  return (
    (states.get(fn)?.cleared ?? false) || (wider ? (states.get(wider)?.cleared ?? false) : false)
  );
}
