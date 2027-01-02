// SPDX-License-Identifier: AGPL-3.0-only
// The check before members are invoiced (P3.40 B, ADR 0102 decisions 2-6). A
// club that has set a limit is told, in a run's preview, who comes less often
// than that in the groups the fee is for. It is a question and stops nothing:
// the treasurer invoices as usual, leaves the person out of this run, or asks
// the groups' leaders whether they are still there.
// - The attendance module says "below", "enough" or "too few" and nothing
//   else, so no share, date or count can reach an answer, an event or a log.
// - Without a limit nothing is read.
// - Leaving somebody out has the job work out the whole preview again: the
//   family rules and the checksum cover it.
// - Nobody is asked about themselves or their own ward.

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import { localDate, type MemberQuestionAnswer } from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import type { AttendanceAsk, AttendanceService } from "../activities/index.ts";
import * as checks from "./fee-check.repository.ts";
import { addDays } from "./fee-engine.ts";
import * as runs from "./fee-runs.repository.ts";
import * as repo from "./fees.repository.ts";
import type { ComputedRun } from "./fees.service.ts";

const DAY_MS = 86_400_000;

/** The day a year before; 28 February for 29 February, which the year before does not have. */
const yearBefore = (day: string): string => {
  const year = String(Number(day.slice(0, 4)) - 1).padStart(4, "0");
  return day.endsWith("-02-29") ? `${year}-02-28` : `${year}${day.slice(4)}`;
};

/**
 * What to look at for each person and fee: the groups the fee is for (a
 * membership fee: all of the person's), as far back as the period invoiced is
 * long, twelve months at most and never before they joined.
 */
export function attendanceAsks(
  computed: Pick<ComputedRun, "result" | "plans" | "joined">,
  today: string,
): AttendanceAsk[] {
  const spans = new Map<string, { personId: string; planId: string; start: string; end: string }>();
  for (const l of [
    ...computed.result.invoices.flatMap((i) => i.lines),
    ...computed.result.leftOut,
  ]) {
    const key = `${l.personId}|${l.planId}`;
    const span = spans.get(key);
    spans.set(key, {
      personId: l.personId,
      planId: l.planId,
      start: span && span.start < l.periodStart ? span.start : l.periodStart,
      end: span && span.end > l.periodEnd ? span.end : l.periodEnd,
    });
  }
  return [...spans].map(([key, s]) => {
    const plan = computed.plans.get(s.planId)!;
    const days = Math.round((Date.parse(s.end) - Date.parse(s.start)) / DAY_MS) + 1;
    const since = [addDays(today, -days), yearBefore(today), computed.joined.get(key) ?? ""];
    return {
      personId: s.personId,
      groupIds: plan.membershipTypes.length > 0 ? null : plan.groupIds,
      since: since.sort().at(-1)!,
    };
  });
}

export class FeeCheckService {
  private readonly db: Database;
  private readonly attendance: Pick<AttendanceService, "belowInTx">;
  private readonly now: () => Date;

  constructor(
    db: Database,
    attendance: Pick<AttendanceService, "belowInTx">,
    now: () => Date = () => new Date(),
  ) {
    this.db = db;
    this.attendance = attendance;
    this.now = now;
  }

  // --- The preview -------------------------------------------------------------------------

  /** Works out and stores whom the preview warns about; those left out stay so. */
  async workOutInTx(
    tx: Tx,
    runId: string,
    computed: ComputedRun,
  ): Promise<{ leftOut: number; notChecked: number | null }> {
    const leftOut = new Set(computed.result.leftOut.map((l) => l.personId));
    const { attendanceLimitPercent: limit } = await repo.settings(tx);
    const below = new Map<string, Set<string>>();
    let notChecked: number | null = null;
    if (limit !== null) {
      const all = attendanceAsks(computed, localDate(this.now(), computed.club.timeZone));
      const people = new Set(all.map((a) => a.personId));
      // Their attendance is not even read; they are among those not checked.
      const hidden = await checks.protectedAmong(tx, [...people]);
      const asks = all.filter((a) => !hidden.has(a.personId));
      const found = await this.attendance.belowInTx(tx, asks, limit, computed.club.timeZone);
      const checked = new Set<string>();
      asks.forEach(({ personId }, i) => {
        const { attendance, groupIds } = found[i]!;
        if (attendance !== "too_few") checked.add(personId);
        if (attendance === "below") {
          const groups = below.get(personId) ?? new Set();
          groupIds.forEach((id) => groups.add(id));
          below.set(personId, groups);
        }
      });
      notChecked = people.size - checked.size;
    }
    await checks.savePeople(
      tx,
      runId,
      [...new Set([...below.keys(), ...leftOut])].map((personId) => ({
        personId,
        below: below.has(personId),
        groupIds: [...(below.get(personId) ?? [])],
      })),
    );
    return { leftOut: leftOut.size, notChecked };
  }

  // --- The treasurer -----------------------------------------------------------------------

  people(
    context: TenantContext,
    runId: string,
    q: { leftOut: boolean; cursor: string | null; limit: number },
  ): Promise<{ items: checks.RunPersonRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      if (!(await repo.invoiceRun(tx, runId))) throw new DomainError("not_found");
      const rows = await checks.runPeople(tx, runId, { ...q, limit: q.limit + 1 });
      const items = rows.slice(0, q.limit);
      return { items, nextCursor: rows.length > q.limit ? items.at(-1)!.id : null };
    });
  }

  /** Leaves somebody out of the run, or puts them back; the job works out the preview again. */
  leaveOut(
    context: TenantContext,
    runId: string,
    personId: string,
    leftOut: boolean,
  ): Promise<repo.RunRow> {
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const { run, person } = await this.openPerson(tx, runId, personId);
      if (person.leftOut === leftOut) return run;
      await checks.setLeftOut(tx, person.id, leftOut, by);
      await runs.updateRun(tx, runId, { status: "previewing", errorCode: null });
      await audit.record(tx, {
        action: leftOut ? "fee.run.person_left_out" : "fee.run.person_put_back",
        resourceType: "fee_invoice_run",
        resourceId: runId,
      });
      await runs.enqueueRun(tx, context.clubId, runId);
      return (await repo.invoiceRun(tx, runId))!;
    });
  }

  /** Asks the leaders of the person's groups; asked again, nothing happens. */
  ask(context: TenantContext, runId: string, personId: string): Promise<checks.RunPersonRow> {
    return this.db.withTenant(context, async (tx) => {
      const { person } = await this.openPerson(tx, runId, personId);
      const asked = await checks.askGroups(tx, person.id);
      if (asked.length === 0) {
        if (person.groups.some((g) => g.asked)) return person;
        throw new DomainError("fee_question_no_leader");
      }
      for (const { questionId, groupId } of asked) {
        await outbox.publish(tx, "member.question.asked", {
          clubId: context.clubId,
          groupId,
          questionId,
        });
      }
      await audit.record(tx, {
        action: "fee.run.leaders_asked",
        resourceType: "fee_invoice_run",
        resourceId: runId,
      });
      return (await checks.runPeople(tx, runId, { personId }))[0]!;
    });
  }

  /** Somebody in a preview that waits, locked. */
  private async openPerson(tx: Tx, runId: string, personId: string) {
    const run = await repo.invoiceRun(tx, runId, true);
    if (!run) throw new DomainError("not_found");
    const person = (await checks.runPeople(tx, runId, { personId }))[0];
    if (!person) throw new DomainError("not_found");
    if (run.status !== "previewed" && run.status !== "previewing")
      throw new DomainError("fee_run_state");
    return { run, person };
  }

  // --- The leaders -------------------------------------------------------------------------

  questions(
    context: TenantContext,
    groupId: string,
    q: { cursor: string | null; limit: number },
  ): Promise<{ items: checks.QuestionRow[]; nextCursor: string | null }> {
    const reader = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const rows = await checks.questions(tx, groupId, reader, { ...q, limit: q.limit + 1 });
      const items = rows.slice(0, q.limit);
      return { items, nextCursor: rows.length > q.limit ? items.at(-1)!.id : null };
    });
  }

  answer(
    context: TenantContext,
    groupId: string,
    questionId: string,
    answer: MemberQuestionAnswer,
  ): Promise<void> {
    const reader = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const changed = await checks.answerQuestion(tx, groupId, reader, questionId, answer);
      if (!changed) throw new DomainError("not_found");
      for (const runId of changed) {
        await audit.record(tx, {
          action: "fee.run.leaders_answered",
          resourceType: "fee_invoice_run",
          resourceId: runId,
        });
      }
    });
  }
}
