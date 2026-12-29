// SPDX-License-Identifier: AGPL-3.0-only
// The check before members are invoiced through the API (P3.40 B, ADR 0102):
// who the preview warns about and whom it does not, leaving somebody out,
// asking the leaders, what is left when the run is sent, and that no share,
// date or count reaches an answer, an event, a job, the audit log or the
// record history.

import {
  type FeeInvoicePage,
  type FeeInvoiceRun,
  type FeePlan,
  type FeeRunPerson,
  type FeeRunPersonPage,
  type FeeSettings,
  type MemberQuestionPage,
  uuidv7,
} from "@laganda/shared";
import { beforeAll, describe, expect, it } from "vitest";

import { actor, buildClub, buildPerson } from "../../testing/builders.ts";
import { type ApiResponse, DAY, detailOf, useConcurrencyTest } from "../../testing/concurrency.ts";
import {
  accountsOf,
  clubAuditOf,
  type MoneyClub,
  moneyClub,
  THIS_YEAR,
} from "../../testing/money.ts";
import { FeeCheckService } from "./fee-check.service.ts";
import { FeeRunsService } from "./fee-runs.service.ts";

const c = useConcurrencyTest();
let jobs: FeeRunsService;
beforeAll(() => {
  jobs = new FeeRunsService(c.t.db, c.s.fees, c.s.feeCheck);
});

const json = <T>(res: ApiResponse, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json<T>();
};
const admin = (sql: string, params: unknown[] = []) => c.t.query("admin", sql, params);

type Marks = ("present" | "absent" | "excused")[];
const marks = (present: number, absent: number): Marks => [
  ...Array<"present">(present).fill("present"),
  ...Array<"absent">(absent).fill("absent"),
];

/** Sessions of a group, one every other day until the day before yesterday. */
async function sessions(x: MoneyClub, groupId: string, n: number, more: { from?: number } = {}) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = uuidv7();
    const starts = new Date(Date.now() - ((more.from ?? 0) + 2 * (i + 1)) * DAY);
    const ends = new Date(starts.getTime() + 3_600_000);
    await admin(
      `WITH a AS (INSERT INTO activities (id, club_id, kind, title, starts_at, ends_at, created_by_person_id)
         VALUES ($1, $2, 'training', 'Träning', $4, $5, $6)),
       g AS (INSERT INTO activity_groups (club_id, activity_id, group_id) VALUES ($2, $1, $3))
       INSERT INTO schedule_entries (club_id, activity_id, group_id, kind, title, status, starts_at,
         ends_at, all_day, changed_at)
       VALUES ($2, $1, $3, 'training', 'Träning', 'scheduled', $4, $5, false, now())`,
      [id, x.club.id, groupId, starts, ends, x.coach.id],
    );
    ids.push(id);
  }
  return ids;
}
async function mark(x: MoneyClub, personId: string, activityIds: string[], statuses: Marks) {
  for (const [i, status] of statuses.entries())
    await admin(
      `INSERT INTO attendance_records (club_id, activity_id, person_id, status, role, recorded_by_person_id)
       VALUES ($1, $2, $3, $4, 'participant', $5)`,
      [x.club.id, activityIds[i], personId, status, x.coach.id],
    );
}
/** Everybody has been in the club and their groups for a while. */
const settledIn = (x: MoneyClub, days = 340) =>
  Promise.all(
    ["club_memberships", "group_memberships"].map((table) =>
      admin(
        `UPDATE ${table} SET valid_from = now() - make_interval(days => $2) WHERE club_id = $1`,
        [x.club.id, days],
      ),
    ),
  );

async function child(x: MoneyClub, name: string, parentId?: string) {
  const parent = parentId ?? (await buildPerson(c.s)).id;
  const { child: added } = await c.s.guardianships.addChild(actor(parent), {
    givenName: name,
    familyName: "Testsson",
    birthDate: `${THIS_YEAR - 9}-04-01`,
  });
  await c.s.memberships.addMember(x.club.ctx, added.id);
  await c.s.memberships.addToGroup(x.club.ctx, x.groupId, added.id);
  return { id: added.id, parent };
}

const limit = async (x: MoneyClub, attendanceLimitPercent: number | null | undefined) =>
  json<FeeSettings>(
    await c.api(x.treasurer.id, "PUT", `${x.url}/fee-settings`, {
      mfa: true,
      body: {
        bankAccount: { kind: "bankgiro", number: "5050-1055" },
        reminderFeeMinor: null,
        terms: null,
        ...(attendanceLimitPercent === undefined ? {} : { attendanceLimitPercent }),
      },
    }),
  );

async function plan(x: MoneyClub, targets: object, more: object = {}): Promise<string> {
  return json<FeePlan>(
    await c.api(x.treasurer.id, "POST", `${x.url}/fee-plans`, {
      body: {
        name: "Träningsavgift",
        kind: "training",
        targets,
        amountMinor: 30_000,
        period: { kind: "dates", startsOn: `${THIS_YEAR}-01-01`, endsOn: `${THIS_YEAR}-12-31` },
        ...more,
      },
    }),
    201,
  ).id;
}

async function preview(x: MoneyClub, planId: string, service = jobs): Promise<FeeInvoiceRun> {
  const { id } = json<FeeInvoiceRun>(
    await c.api(x.treasurer.id, "POST", `${x.url}/invoice-runs/previews`, {
      body: { name: "Avgifter", planIds: [planId], onDate: `${THIS_YEAR}-03-01` },
    }),
    202,
  );
  await service.runJob(x.club.id, id, true);
  return run(x, id);
}
const run = async (x: MoneyClub, id: string) =>
  json<FeeInvoiceRun>(await c.api(x.treasurer.id, "GET", `${x.url}/invoice-runs/${id}`));
const people = async (x: MoneyClub, id: string, kind = "below_limit"): Promise<FeeRunPerson[]> =>
  json<FeeRunPersonPage>(
    await c.api(x.treasurer.id, "GET", `${x.url}/invoice-runs/${id}/people?kind=${kind}`),
  ).items;
const idsOf = (list: FeeRunPerson[]) => list.map((p) => p.person?.id).sort();
const leave = (
  x: MoneyClub,
  runId: string,
  personId: string,
  leftOut = true,
  by = x.treasurer.id,
) => c.api(by, "PUT", `${x.url}/invoice-runs/${runId}/people/${personId}`, { body: { leftOut } });
const ask = (x: MoneyClub, runId: string, personId: string, by = x.treasurer.id) =>
  c.api(by, "POST", `${x.url}/invoice-runs/${runId}/people/${personId}/question`, { body: {} });
const questionsOf = (x: MoneyClub, by: string, groupId = x.groupId) =>
  c.api(by, "GET", `${x.url}/groups/${groupId}/member-questions`);
const answer = (x: MoneyClub, by: string, id: string, value: string, groupId = x.groupId) =>
  c.api(by, "PUT", `${x.url}/groups/${groupId}/member-questions/${id}`, {
    body: { answer: value },
  });
async function send(x: MoneyClub, runId: string): Promise<FeeInvoiceRun> {
  json(
    await c.api(x.treasurer.id, "POST", `${x.url}/invoice-runs/${runId}/confirmation`, {
      body: {},
    }),
    202,
  );
  await jobs.runJob(x.club.id, runId, true);
  return run(x, runId);
}

/** Elsa comes 3 times of 11, Bo always, Cia is marked 4 times. The limit is 40 per cent. */
async function team() {
  const x = await moneyClub(c);
  const [bo, cia] = [await child(x, "Bo"), await child(x, "Cia")];
  await settledIn(x);
  const held = await sessions(x, x.groupId, 11);
  await mark(x, x.child.id, held, marks(3, 8));
  await mark(x, bo.id, held, marks(11, 0));
  await mark(x, cia.id, held, marks(0, 4));
  await limit(x, 40);
  const planId = await plan(x, { groupIds: [x.groupId] });
  return { ...x, bo, cia, held, planId };
}

describe("the check before invoicing", () => {
  it("reads, counts and shows nothing until the club has set a limit", async () => {
    const x = await team();
    expect((await limit(x, null)).attendanceLimitPercent).toBeNull();
    let read = 0;
    const watched = new FeeRunsService(
      c.t.db,
      c.s.fees,
      new FeeCheckService(c.t.db, {
        belowInTx: (...args) => {
          read++;
          return c.s.attendance.belowInTx(...args);
        },
      }),
    );
    const off = await preview(x, x.planId, watched);
    expect(off).toMatchObject({
      status: "previewed",
      invoiceCount: 3,
      notChecked: null,
      leftOut: 0,
    });
    expect(await people(x, off.id)).toEqual([]);
    expect(read).toBe(0);
    await limit(x, 40);
    expect((await preview(x, x.planId, watched)).notChecked).toBe(1);
    expect(read).toBe(1);
    // An app from before does not send the limit: it stays.
    expect((await limit(x, undefined)).attendanceLimitPercent).toBe(40);
    expect(
      (
        await c.api(x.treasurer.id, "PUT", `${x.url}/fee-settings`, {
          mfa: true,
          body: {
            bankAccount: null,
            reminderFeeMinor: null,
            terms: null,
            attendanceLimitPercent: 101,
          },
        })
      ).statusCode,
    ).toBe(400);
  });

  it("warns about those below the limit, and counts those with too few marks", async () => {
    const x = await team();
    const shown = await preview(x, x.planId);
    // A warning stops nothing.
    expect(shown).toMatchObject({ invoiceCount: 3, notChecked: 1, leftOut: 0 });
    expect(await people(x, shown.id)).toEqual([
      {
        id: expect.any(String) as string,
        person: expect.objectContaining({ id: x.child.id }) as unknown,
        groups: [{ id: x.groupId, name: "F2017", asked: false, answer: null }],
        leftOut: false,
        leftOutBy: null,
      },
    ]);
    // At the limit is not below it: 3 of 11 is 27.3 per cent.
    await limit(x, 27);
    expect(await people(x, (await preview(x, x.planId)).id)).toEqual([]);
  });

  it("counts a protected person among those not checked, and says nothing more", async () => {
    const x = await team();
    const hidden = await child(x, "Dag");
    await settledIn(x);
    await mark(x, hidden.id, x.held, marks(0, 11));
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [hidden.id]);
    const shown = await preview(x, x.planId);
    expect(shown.notChecked).toBe(2);
    expect(idsOf(await people(x, shown.id))).toEqual([x.child.id]);
    const { rows } = await admin("SELECT 1 FROM fee_run_people WHERE person_id = $1", [hidden.id]);
    expect(rows).toEqual([]);
    for (const res of [await leave(x, shown.id, hidden.id), await ask(x, shown.id, hidden.id)])
      expect(res.statusCode).toBe(404);
    // Protected after the preview: gone from the list at once.
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.child.id]);
    expect(await people(x, shown.id)).toEqual([]);
    expect((await leave(x, shown.id, x.child.id)).statusCode).toBe(404);
  });

  it("looks at the fee's groups, never before they joined and never at what was not held", async () => {
    const x = await team();
    const other = await c.s.groups.createGroup(x.club.ctx, { name: "Dans", kind: "team" });
    await c.s.memberships.addToGroup(x.club.ctx, other.id, x.child.id);
    await settledIn(x);
    await mark(x, x.child.id, await sessions(x, other.id, 20), marks(20, 0));
    const membership = await plan(
      x,
      { membershipTypes: ["active"] },
      { kind: "membership", name: "Medlemsavgift" },
    );
    // All groups of a membership fee: 23 of 31. The fee of one group: 3 of 11.
    expect(idsOf(await people(x, (await preview(x, membership)).id))).toEqual([]);
    expect(idsOf(await people(x, (await preview(x, x.planId)).id))).toEqual([x.child.id]);
    // Cancelled sessions are nobody's absence.
    await admin(
      "UPDATE schedule_entries SET status = 'cancelled' WHERE activity_id = ANY ($1::uuid[])",
      [x.held.slice(4)],
    );
    expect(await preview(x, x.planId)).toMatchObject({ notChecked: 3 });
    await admin(
      "UPDATE schedule_entries SET status = 'scheduled' WHERE activity_id = ANY ($1::uuid[])",
      [x.held],
    );
    // Joined nine days ago: the four sessions since are too few to go by.
    await settledIn(x, 9);
    expect(await preview(x, x.planId)).toMatchObject({ notChecked: 3 });
  });
});

describe("leaving somebody out", () => {
  it("gives no invoice, posting or payment request, and offers them in the next run", async () => {
    const x = await team();
    const shown = await preview(x, x.planId);
    json<FeeInvoiceRun>(await leave(x, shown.id, x.child.id), 202);
    // Worked out again, with the question still there meanwhile.
    expect((await run(x, shown.id)).status).toBe("previewing");
    expect(idsOf(await people(x, shown.id, "left_out"))).toEqual([x.child.id]);
    await jobs.runJob(x.club.id, shown.id, true);
    expect(await run(x, shown.id)).toMatchObject({
      status: "previewed",
      invoiceCount: 2,
      totalMinor: 60_000,
      leftOut: 1,
      notChecked: 1,
    });
    expect(await people(x, shown.id)).toEqual([]);
    expect(await send(x, shown.id)).toMatchObject({
      status: "confirmed",
      invoiceCount: 2,
      leftOut: 1,
    });
    const { items } = json<FeeInvoicePage>(
      await c.api(x.treasurer.id, "GET", `${x.url}/fee-invoices?limit=100`),
    );
    expect(items.flatMap((i) => i.people.map((p) => p.id)).sort()).toEqual(
      [x.bo.id, x.cia.id].sort(),
    );
    const { rows } = await admin(
      `SELECT (SELECT count(*)::int FROM payment_requests WHERE club_id = $1) AS requests,
         (SELECT count(*)::int FROM fee_invoice_lines WHERE club_id = $1 AND person_id = $2) AS lines`,
      [x.club.id, x.child.id],
    );
    expect(rows).toEqual([{ requests: 2, lines: 0 }]);
    const booked = Object.values(await accountsOf(c.t, x.club.id, ["fee_invoice_run"]));
    expect(booked.filter((v) => v > 0).reduce((a, b) => a + b, 0)).toBe(60_000);
    // On the run, by whom; and in the next one.
    expect(await people(x, shown.id, "left_out")).toMatchObject([
      { person: { id: x.child.id }, leftOut: true, leftOutBy: { id: x.treasurer.id } },
    ]);
    expect(await preview(x, x.planId)).toMatchObject({ invoiceCount: 1, alreadyInvoiced: 2 });
  });

  it("puts them back, and never leaves out anybody else", async () => {
    const x = await team();
    const { id } = await preview(x, x.planId);
    expect((await leave(x, id, x.bo.id)).statusCode).toBe(404);
    await leave(x, id, x.child.id);
    await jobs.runJob(x.club.id, id, true);
    json(await leave(x, id, x.child.id, false), 202);
    await jobs.runJob(x.club.id, id, true);
    expect(await run(x, id)).toMatchObject({ invoiceCount: 3, leftOut: 0 });
    expect(await people(x, id)).toMatchObject([{ leftOut: false, leftOutBy: null }]);
    await send(x, id);
    expect(detailOf(await leave(x, id, x.child.id))).toBe("not_found");
  });

  it("is in the checksum: a run confirmed with another list goes back to a preview", async () => {
    const x = await team();
    const { id } = await preview(x, x.planId);
    await leave(x, id, x.child.id);
    await jobs.runJob(x.club.id, id, true);
    await c.api(x.treasurer.id, "POST", `${x.url}/invoice-runs/${id}/confirmation`, { body: {} });
    await admin(
      "UPDATE fee_run_people SET left_out_at = NULL, left_out_by_person_id = NULL WHERE run_id = $1",
      [id],
    );
    await jobs.runJob(x.club.id, id, true);
    expect(await run(x, id)).toMatchObject({
      status: "previewed",
      errorCode: "fee_run_changed",
      invoiceCount: 3,
    });
    // And also when the person left out would not have been invoiced any more.
    await leave(x, id, x.child.id);
    await jobs.runJob(x.club.id, id, true);
    await c.api(x.treasurer.id, "POST", `${x.url}/invoice-runs/${id}/confirmation`, { body: {} });
    json(
      await c.api(x.treasurer.id, "POST", `${x.url}/fee-exemptions`, {
        body: { planId: x.planId, personId: x.child.id, periodStart: null, reason: "Slutat" },
      }),
      201,
    );
    await jobs.runJob(x.club.id, id, true);
    expect(await run(x, id)).toMatchObject({
      errorCode: "fee_run_changed",
      leftOut: 0,
      exempted: 1,
    });
  });
});

describe("asking the leaders", () => {
  it("is answered by a leader, shown to the treasurer, and ends with the run", async () => {
    const x = await team();
    const { id } = await preview(x, x.planId);
    expect(json<MemberQuestionPage>(await questionsOf(x, x.coach.id)).items).toEqual([]);
    expect(json<FeeRunPerson>(await ask(x, id, x.child.id)).groups).toMatchObject([
      { asked: true, answer: null },
    ]);
    // Asked again nothing more happens.
    await ask(x, id, x.child.id);
    const { rows: events } = await admin(
      "SELECT payload FROM outbox.events WHERE type = 'member.question.asked' AND payload->>'clubId' = $1",
      [x.club.id],
    );
    expect(events).toHaveLength(1);
    const [question] = json<MemberQuestionPage>(await questionsOf(x, x.coach.id)).items;
    expect(question).toMatchObject({ person: { id: x.child.id }, answer: null });
    expect(Object.keys(question!).sort()).toEqual(["answer", "id", "person"]);
    expect((await answer(x, x.coach.id, question!.id, "still_here")).statusCode).toBe(204);
    expect((await answer(x, x.coach.id, question!.id, "has_stopped")).statusCode).toBe(204);
    expect((await people(x, id))[0]!.groups).toMatchObject([{ answer: "has_stopped" }]);
    // The answer survives a new preview.
    await leave(x, id, x.child.id);
    await jobs.runJob(x.club.id, id, true);
    await send(x, id);
    expect((await people(x, id, "left_out"))[0]!.groups).toMatchObject([{ answer: "has_stopped" }]);
    expect(json<MemberQuestionPage>(await questionsOf(x, x.coach.id)).items).toEqual([]);
    expect((await answer(x, x.coach.id, question!.id, "still_here")).statusCode).toBe(404);
    const { rows } = await admin("SELECT below_limit FROM fee_run_people WHERE run_id = $1", [id]);
    expect(rows).toEqual([{ below_limit: false }]);
    expect(await clubAuditOf(c.t, x.club.id)).toEqual(
      expect.arrayContaining([
        "fee.run.leaders_asked",
        "fee.run.leaders_answered",
        "fee.run.person_left_out",
      ]),
    );
  });

  it("never asks anybody about their own child or themselves", async () => {
    const x = await team();
    // The coach's own child is below the limit too, and so is a young leader who plays.
    const own = await child(x, "Eva", x.coach.id);
    await c.s.memberships.addToGroup(x.club.ctx, x.groupId, x.keeper.id);
    await settledIn(x);
    await mark(x, own.id, x.held, marks(1, 10));
    await mark(x, x.keeper.id, x.held, marks(1, 10));
    const { id } = await preview(x, x.planId);
    expect(idsOf(await people(x, id))).toEqual([x.child.id, own.id, x.keeper.id].sort());
    for (const p of [x.child.id, own.id, x.keeper.id]) json(await ask(x, id, p));
    const seenBy = async (who: string) =>
      json<MemberQuestionPage>(await questionsOf(x, who))
        .items.map((q) => q.person.id)
        .sort();
    expect(await seenBy(x.coach.id)).toEqual([x.child.id, x.keeper.id].sort());
    expect(await seenBy(x.keeper.id)).toEqual([x.child.id, own.id].sort());
    const ownQuestion = json<MemberQuestionPage>(await questionsOf(x, x.keeper.id)).items.find(
      (q) => q.person.id === own.id,
    )!;
    expect((await answer(x, x.coach.id, ownQuestion.id, "still_here")).statusCode).toBe(404);
    expect((await answer(x, x.keeper.id, ownQuestion.id, "still_here")).statusCode).toBe(204);
  });

  it("says so when nobody else leads the group", async () => {
    const x = await team();
    const small = await c.s.groups.createGroup(x.club.ctx, { name: "Lilla laget", kind: "team" });
    const leader = await buildPerson(c.s);
    await c.s.memberships.addMember(x.club.ctx, leader.id);
    await c.s.memberships.addToGroup(x.club.ctx, small.id, leader.id, "head_coach");
    const own = await child(x, "Fia", leader.id);
    await c.s.memberships.addToGroup(x.club.ctx, small.id, own.id);
    await settledIn(x);
    await mark(x, own.id, await sessions(x, small.id, 6), marks(0, 6));
    const { id } = await preview(x, await plan(x, { groupIds: [small.id] }));
    const res = await ask(x, id, own.id);
    expect([res.statusCode, detailOf(res)]).toEqual([409, "fee_question_no_leader"]);
  });

  it("is for the club's treasurer, and the group's leaders alone", async () => {
    const x = await team();
    const { id } = await preview(x, x.planId);
    await ask(x, id, x.child.id);
    const url = `${x.url}/invoice-runs/${id}/people`;
    for (const by of [x.coach.id, x.parent.id]) {
      expect((await c.api(by, "GET", url)).statusCode).toBe(403);
      expect((await leave(x, id, x.child.id, true, by)).statusCode).toBe(403);
      expect((await ask(x, id, x.child.id, by)).statusCode).toBe(403);
    }
    for (const by of [x.parent.id, x.treasurer.id])
      expect((await questionsOf(x, by)).statusCode).toBe(403);
    const stranger = await buildClub(c.s);
    expect((await c.api(stranger.manager.id, "GET", url)).statusCode).toBe(404);
    expect((await questionsOf(x, stranger.manager.id)).statusCode).toBe(404);
  });
});

describe("what is left behind", () => {
  it("has no share, date or count in an answer, an event, a job, the audit log or the history", async () => {
    const x = await team();
    const before = await admin("SELECT now() AS at");
    const since = (before.rows[0] as { at: Date }).at;
    const { id } = await preview(x, x.planId);
    await ask(x, id, x.child.id);
    const [question] = json<MemberQuestionPage>(await questionsOf(x, x.coach.id)).items;
    await answer(x, x.coach.id, question!.id, "has_stopped");
    const bodies = [
      (await c.api(x.treasurer.id, "GET", `${x.url}/invoice-runs/${id}`)).body,
      (await c.api(x.treasurer.id, "GET", `${x.url}/invoice-runs/${id}/people`)).body,
      (await leave(x, id, x.child.id)).body,
      (await c.api(x.treasurer.id, "GET", `${x.url}/invoice-runs/${id}/people?kind=left_out`)).body,
      (await questionsOf(x, x.coach.id)).body,
    ];
    await jobs.runJob(x.club.id, id, true);
    bodies.push((await c.api(x.treasurer.id, "GET", `${x.url}/invoice-runs?state=open`)).body);
    // 3 present and 8 absent of 11, 0.273; the limit itself is only on the settings page.
    const figures =
      /attendance|present|absent|excused|share|rate"|percent|counted|0[.,]27|27[.,]?\d? ?%/i;
    for (const body of bodies) expect(body).not.toMatch(figures);

    const kept = await admin(
      `SELECT 'event' AS kind, to_jsonb(e)::text AS body FROM outbox.events e WHERE created_at >= $1
       UNION ALL SELECT 'job', to_jsonb(j)::text FROM graphile_worker._private_jobs j
       UNION ALL SELECT 'audit', to_jsonb(a)::text FROM audit.events a
         WHERE created_at >= $1 AND action LIKE 'fee.run.%'
       UNION ALL SELECT 'history', to_jsonb(h)::text FROM history.record_changes h
         WHERE to_jsonb(h)::text LIKE '%fee\\_run%' OR to_jsonb(h)::text LIKE '%fee\\_invoice\\_runs%'`,
      [since],
    );
    // This club's own: other test files write to the same database meanwhile.
    const rows = (kept.rows as { kind: string; body: string }[]).filter((r) =>
      r.body.includes(x.club.id),
    );
    expect(new Set(rows.map((r) => r.kind))).toEqual(new Set(["event", "job", "audit", "history"]));
    for (const { kind, body } of rows) {
      expect(body, kind).not.toMatch(figures);
      // Nor whom it is about: only the page says so.
      expect(body, kind).not.toContain(x.child.id);
      expect(body, kind).not.toContain("fee_run_people");
    }
    const { rows: columns } = await admin(
      `SELECT DISTINCT data_type FROM information_schema.columns
       WHERE table_name IN ('fee_run_people', 'fee_run_people_groups')
         AND column_name NOT IN ('left_out_at', 'asked_at', 'created_at', 'updated_at')
       ORDER BY 1`,
    );
    expect(columns).toEqual([
      { data_type: "boolean" },
      { data_type: "text" },
      { data_type: "uuid" },
    ]);
  });

  it("goes with a preview that is thrown away, and when the limit is turned off", async () => {
    const x = await team();
    const { id } = await preview(x, x.planId);
    const second = await preview(x, x.planId);
    await ask(x, second.id, x.child.id);
    await c.api(x.treasurer.id, "DELETE", `${x.url}/invoice-runs/${id}`);
    const left = async () =>
      (await admin("SELECT run_id FROM fee_run_people WHERE club_id = $1", [x.club.id])).rows;
    expect(await left()).toEqual([{ run_id: second.id }]);
    await limit(x, null);
    expect(await left()).toEqual([]);
    expect((await run(x, second.id)).notChecked).toBeNull();
    expect(json<MemberQuestionPage>(await questionsOf(x, x.coach.id)).items).toEqual([]);
  });

  it("follows the person kept when two are merged", async () => {
    const x = await team();
    const twin = await child(x, "Elsa", x.parent.id);
    const { id } = await preview(x, x.planId);
    await leave(x, id, x.child.id);
    await c.s.merge.merge(actor(x.parent.id), twin.id, x.child.id);
    const { rows } = await admin("SELECT person_id FROM fee_run_people WHERE run_id = $1", [id]);
    expect(rows).toEqual([{ person_id: twin.id }]);
  });

  it("goes with the person when they are erased, and names nobody who left them out", async () => {
    const x = await team();
    const { id } = await preview(x, x.planId);
    await leave(x, id, x.child.id);
    await c.t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.treasurer.id]);
    const rows = async () =>
      (
        await admin(
          "SELECT left_out_at IS NOT NULL AS out, left_out_by_person_id AS by FROM fee_run_people WHERE run_id = $1",
          [id],
        )
      ).rows;
    expect(await rows()).toEqual([{ out: true, by: null }]);
    await c.t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.child.id]);
    expect(await rows()).toEqual([]);
  });
});

/** The statements a transaction runs. */
function counted<T extends object>(tx: T, count: () => void): T {
  return new Proxy(tx, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      if (key === "execute") count();
      return (value as (...args: unknown[]) => unknown).bind(target);
    },
  });
}

// The time of a run of 10,000 members is in fee-runs.performance.integration.test.ts.
it("checks 2,000 members with a few statements, not one per person", async () => {
  const x = await moneyClub(c);
  await limit(x, 40);
  // Ten teams of 200, 100 sessions each; every tenth player hardly ever comes.
  await admin(
    `WITH g AS (INSERT INTO groups (club_id, name, kind)
         SELECT $1, 'Lag ' || i, 'team' FROM generate_series(1, 10) i RETURNING id, name),
       n AS (SELECT id, split_part(name, ' ', 2)::int AS i FROM g),
       p AS (INSERT INTO people (given_name, family_name, birth_date)
         SELECT 'Spelare', 'Nummer' || i, date '1990-01-01' FROM generate_series(1, 2000) i
         RETURNING id, substr(family_name, 7)::int AS i),
       m AS (INSERT INTO club_memberships (club_id, person_id, status, valid_from)
         SELECT $1, id, 'active', now() - interval '3 years' FROM p),
       cp AS (INSERT INTO club_profiles (club_id, person_id, member_number)
         SELECT $1, id, 5000 - i FROM p ORDER BY i)
     INSERT INTO group_memberships (club_id, group_id, person_id, valid_from)
     SELECT $1, n.id, p.id, now() - interval '3 years' FROM p JOIN n ON n.i = p.i % 10 + 1`,
    [x.club.id],
  );
  // 200,000 marks without their history and the other triggers: with them the
  // test spends minutes on preparing what it does not look at.
  await admin(
    `BEGIN; SET LOCAL session_replication_role = replica;
     WITH n AS (SELECT id, split_part(name, ' ', 2)::int AS i FROM groups
         WHERE club_id = '${x.club.id}' AND name LIKE 'Lag %'),
       a AS (INSERT INTO activities (club_id, kind, title, starts_at, ends_at, created_by_person_id)
         SELECT '${x.club.id}', 'training', n.i || ':' || k, now() - make_interval(days => 3 * k),
           now() - make_interval(days => 3 * k) + interval '1 hour', '${x.coach.id}'
         FROM n, generate_series(1, 100) k RETURNING id, title, starts_at, ends_at),
       ag AS (INSERT INTO activity_groups (club_id, activity_id, group_id)
         SELECT '${x.club.id}', a.id, n.id FROM a JOIN n ON n.i = split_part(a.title, ':', 1)::int),
       s AS (INSERT INTO schedule_entries (club_id, activity_id, group_id, kind, title, status,
           starts_at, ends_at, all_day, changed_at)
         SELECT '${x.club.id}', a.id, n.id, 'training', 'Träning', 'scheduled', a.starts_at, a.ends_at, false, now()
         FROM a JOIN n ON n.i = split_part(a.title, ':', 1)::int),
       p AS (SELECT p.id, substr(p.family_name, 7)::int AS i FROM people p
         JOIN club_memberships m ON m.person_id = p.id AND m.club_id = '${x.club.id}'
         WHERE p.given_name = 'Spelare' AND p.family_name LIKE 'Nummer%')
     INSERT INTO attendance_records (club_id, activity_id, person_id, status, role, recorded_by_person_id)
     SELECT '${x.club.id}', a.id, p.id,
       CASE WHEN p.i / 10 % 10 = 0 AND split_part(a.title, ':', 2)::int > 5 THEN 'absent'
         ELSE 'present' END, 'participant', '${x.coach.id}'
     FROM a JOIN p ON p.i % 10 + 1 = split_part(a.title, ':', 1)::int;
     COMMIT`,
  );
  await admin("ANALYZE");
  const { rows: groups } = await admin(
    "SELECT array_agg(id::text) AS ids FROM groups WHERE club_id = $1 AND name LIKE 'Lag %'",
    [x.club.id],
  );
  const planId = await plan(x, { groupIds: (groups[0] as { ids: string[] }).ids });
  let statements = 0;
  let ms = 0;
  const check = new FeeCheckService(c.t.db, c.s.attendance);
  const measured = Object.assign(Object.create(check) as FeeCheckService, {
    workOutInTx: async (...[tx, ...rest]: Parameters<FeeCheckService["workOutInTx"]>) => {
      const started = Date.now();
      const result = await check.workOutInTx(
        counted(tx, () => statements++),
        ...rest,
      );
      ms = Date.now() - started;
      return result;
    },
  });
  const shown = await preview(x, planId, new FeeRunsService(c.t.db, c.s.fees, measured));
  expect(shown).toMatchObject({ status: "previewed", invoiceCount: 2000, notChecked: 0 });
  const { rows } = await admin("SELECT count(*)::int AS n FROM fee_run_people WHERE run_id = $1", [
    shown.id,
  ]);
  expect(rows).toEqual([{ n: 200 }]);
  if (process.env.FEE_RUN_TIMES)
    process.stdout.write(`2,000 members: ${statements} statements, ${ms} ms\n`);
  // The settings, the protected, four batches of 500, and three to store it.
  expect(statements).toBeLessThanOrEqual(9);
}, 120_000);
