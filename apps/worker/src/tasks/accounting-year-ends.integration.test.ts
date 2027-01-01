// SPDX-License-Identifier: AGPL-3.0-only
// accounting:year_ends (issue 69) against a test database: clubs whose last
// fiscal year ends without a next one are told 30 days before, on the last
// day and once after it, by the club's own date; never twice, never with a
// next year, without books or once a year has been over for long. Those who
// may make the next year are told, with a link to the bookkeeping page.

import { createDatabase, type Database, outbox } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { noticeYearEnds } from "./accounting.ts";

let t: TestDatabase;
let db: Database;

const admin = async <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => (await t.query<R>("admin", text, values)).rows;

/** A club with a manager and a treasurer. */
async function club(timeZone = "Europe/Stockholm") {
  const [id, manager, treasurer] = [uuidv7(), uuidv7(), uuidv7()];
  for (const person of [manager, treasurer]) {
    await admin("INSERT INTO people (id, given_name, family_name) VALUES ($1, 'K', 'R')", [person]);
    await admin(
      "INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())",
      [person, `${person}@example.test`],
    );
  }
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Kassa IF', $2, 'SE', 'sv-SE', $3, 'SEK')`,
      [id, `kassa-${id.slice(-8)}`, timeZone],
    );
    await c.query(
      `INSERT INTO club_role_assignments (club_id, person_id, role)
       VALUES ($1, $2, 'club_manager'), ($1, $3, 'treasurer')`,
      [id, manager, treasurer],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
  return { id, manager, treasurer };
}
const year = async (clubId: string, startsOn: string, endsOn: string) =>
  (
    await admin<{ id: string }>(
      `INSERT INTO accounting_fiscal_years (club_id, starts_on, ends_on, currency, method)
       VALUES ($1, $2, $3, 'SEK', 'cash') RETURNING id`,
      [clubId, startsOn, endsOn],
    )
  )[0]!.id;
const told = async (clubId: string) =>
  (
    await admin<{ stage: string }>(
      `SELECT payload->>'stage' AS stage FROM outbox.events
        WHERE type = 'accounting.fiscal_year.ending' AND club_id = $1 ORDER BY created_at, id`,
      [clubId],
    )
  ).map((r) => r.stage);
/** The job at a time; noon UTC when only a day is given. */
const run = (at: string) => noticeYearEnds(db, new Date(at.includes("T") ? at : `${at}T12:00:00Z`));

beforeAll(async () => {
  t = await createTestDatabase();
  db = createDatabase({ url: t.url("app") });
});
afterAll(async () => {
  await db.close();
  await t.drop();
});

describe("accounting:year_ends", () => {
  it("tells 30 days before, on the last day and once after, however often it runs", async () => {
    const x = await club();
    await year(x.id, "2025-01-01", "2025-12-31");
    await year(x.id, "2026-01-01", "2026-12-31");
    await run("2026-11-30");
    expect(await told(x.id)).toEqual([]);
    for (const day of ["2026-12-01", "2026-12-01", "2026-12-02", "2026-12-30"]) await run(day);
    expect(await told(x.id)).toEqual(["soon"]);
    await run("2026-12-31");
    await run("2026-12-31T20:00:00Z");
    expect(await told(x.id)).toEqual(["soon", "last_day"]);
    for (const day of ["2027-01-01", "2027-01-02", "2027-06-01"]) await run(day);
    expect(await told(x.id)).toEqual(["soon", "last_day", "ended"]);
  });

  it("goes by the club's date", async () => {
    const x = await club();
    await year(x.id, "2030-01-01", "2030-12-31");
    const west = await club("America/New_York");
    await year(west.id, "2030-01-01", "2030-12-31");
    await run("2030-12-30T23:30:00Z");
    expect([await told(x.id), await told(west.id)]).toEqual([["last_day"], ["soon"]]);
    await run("2030-12-31T23:30:00Z");
    expect([await told(x.id), await told(west.id)]).toEqual([
      ["last_day", "ended"],
      ["soon", "last_day"],
    ]);
  });

  it("says nothing with a next year, without books, or a year after they stopped", async () => {
    const next = await club();
    await year(next.id, "2040-01-01", "2040-12-31");
    await year(next.id, "2041-01-01", "2041-12-31");
    const none = await club();
    const stopped = await club();
    await year(stopped.id, "2038-01-01", "2038-12-31");
    expect(await run("2040-12-20")).toBe(0);
    for (const c of [next, none, stopped]) expect(await told(c.id)).toEqual([]);
    // Made in time, the later stages never come.
    const made = await club();
    await year(made.id, "2045-01-01", "2045-12-31");
    await run("2045-12-10");
    await year(made.id, "2046-01-01", "2046-12-31");
    await run("2045-12-31");
    await run("2046-01-02");
    expect(await told(made.id)).toEqual(["soon"]);
  });

  it("reaches those who may make the next year, unless it was made meanwhile", async () => {
    const x = await club();
    const last = await year(x.id, "2050-01-01", "2050-12-31");
    await run("2050-12-05");
    const dispatch = async (stage: string) => {
      const [event] = await admin<{ id: string; payload: unknown }>(
        `SELECT id, payload FROM outbox.events WHERE type = 'accounting.fiscal_year.ending'
           AND club_id = $1 AND payload->>'stage' = $2`,
        [x.id, stage],
      );
      expect(event!.payload).toEqual({ clubId: x.id, fiscalYearId: last, stage });
      await outbox.dispatch(db, event!.id, [
        notificationsHandler({
          channels: { email: false, push: false },
          mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
        }),
      ]);
    };
    const notices = () =>
      admin(
        `SELECT recipient_person_id AS "to", subject_type AS about, params FROM notifications
          WHERE type = 'accounting.fiscal_year_ending' AND club_id = $1`,
        [x.id],
      );
    await dispatch("soon");
    // The club administrator reads the books and does not keep them.
    const expected = [
      {
        to: x.treasurer,
        about: "accounting_next_year",
        params: { stage: "soon", endsOn: "2050-12-31" },
      },
    ];
    expect(await notices()).toEqual(expected);
    await run("2050-12-31");
    await year(x.id, "2051-01-01", "2051-12-31");
    await dispatch("last_day");
    expect(await notices()).toEqual(expected);
  });
});
