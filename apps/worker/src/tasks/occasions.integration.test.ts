// SPDX-License-Identifier: AGPL-3.0-only
// occasions:daily (P3.39 part C, ADR 0101): a group for one occasion is
// archived 14 days after its last day and its memberships end; a question
// nobody has answered in 30 days goes; and who is told about a question.

import { outbox } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { runOccasions } from "./occasions.ts";

let t: TestDatabase;
let x: {
  club: string;
  manager: string;
  maker: string;
  coach: string;
  red: string;
  blue: string;
  cup: string;
};

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.drop();
});

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString("sv-SE", {
    timeZone: "Europe/Stockholm",
  });

/** Two teams; the red one's coach has made the cup and asked the blue one's. */
beforeEach(async () => {
  x = {
    club: uuidv7(),
    manager: uuidv7(),
    maker: uuidv7(),
    coach: uuidv7(),
    red: uuidv7(),
    blue: uuidv7(),
    cup: uuidv7(),
  };
  const s = await t.connect("admin");
  try {
    await s.query("BEGIN");
    await s.query(
      "INSERT INTO people (id, given_name, family_name) VALUES ($1, 'A', 'B'), ($2, 'C', 'D'), ($3, 'E', 'F')",
      [x.maker, x.coach, x.manager],
    );
    await s.query(
      `INSERT INTO accounts (person_id, email, email_verified_at)
       SELECT p, 'p-' || right(p::text, 12) || '@example.test', now() FROM unnest(ARRAY[$1, $2, $3]::uuid[]) p`,
      [x.maker, x.coach, x.manager],
    );
    await s.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Cup IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [x.club, `cup-${x.club.slice(-8)}`],
    );
    await s.query(
      `INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')`,
      [x.club, x.manager],
    );
    await s.query(
      `INSERT INTO groups (id, club_id, kind, name, last_day) VALUES
        ($2, $1, 'team', 'Röd', NULL), ($3, $1, 'team', 'Blå', NULL), ($4, $1, 'occasion', 'Cupen', $5)`,
      [x.club, x.red, x.blue, x.cup, day(10)],
    );
    await s.query(
      `INSERT INTO group_memberships (club_id, group_id, person_id, function, valid_from) VALUES
        ($1, $2, $5, 'head_coach', now() - interval '1 year'),
        ($1, $3, $6, 'head_coach', now() - interval '1 year'),
        ($1, $4, $5, 'head_coach', now() - interval '1 year')`,
      [x.club, x.red, x.blue, x.cup, x.maker, x.coach],
    );
    await s.query(`INSERT INTO group_owners (club_id, group_id, person_id) VALUES ($1, $2, $3)`, [
      x.club,
      x.cup,
      x.maker,
    ]);
    await s.query(
      `INSERT INTO group_occasion_groups (club_id, occasion_id, group_id, status, answered_at) VALUES
        ($1, $2, $3, 'in', now()), ($1, $2, $4, 'asked', NULL)`,
      [x.club, x.cup, x.red, x.blue],
    );
    await s.query("COMMIT");
  } finally {
    await s.end();
  }
});

const lastDay = (offset: number) =>
  t.query("admin", "UPDATE groups SET last_day = $2 WHERE id = $1", [x.cup, day(offset)]);
const state = async () => {
  const { rows } = await t.query<{
    archived: boolean;
    open: number;
    links: Record<string, string>;
  }>(
    "admin",
    `SELECT archived_at IS NOT NULL AS archived,
      (SELECT count(*)::int FROM group_memberships m WHERE m.group_id = g.id
        AND (m.valid_to IS NULL OR m.valid_to > now()))
      + (SELECT count(*)::int FROM group_owners o WHERE o.group_id = g.id AND o.valid_to IS NULL) AS open,
      (SELECT coalesce(jsonb_object_agg(l.group_id, l.status), '{}') FROM group_occasion_groups l
        WHERE l.occasion_id = g.id) AS links
     FROM groups g WHERE g.id = $1`,
    [x.cup],
  );
  return rows[0]!;
};

describe("occasions:daily", () => {
  it("archives 14 days after the last day, once, and ends the leaders' memberships", async () => {
    await lastDay(-13);
    await runOccasions(t.db);
    expect(await state()).toMatchObject({ archived: false, open: 2 });
    await lastDay(-14);
    expect(await runOccasions(t.db)).toMatchObject({ archived: 1 });
    // The one that was in it is so still, on record; the question is gone.
    expect(await state()).toEqual({ archived: true, open: 0, links: { [x.red]: "ended" } });
    expect(await runOccasions(t.db)).toMatchObject({ archived: 0 });
    const { rows } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM audit.events WHERE club_id = $1 AND action = 'group.archived'",
      [x.club],
    );
    expect(rows[0]!.n).toBe(1);
  });

  it("removes a question nobody has answered in 30 days", async () => {
    const asked = (days: number) =>
      t.query(
        "admin",
        "UPDATE group_occasion_groups SET asked_at = now() - make_interval(days => $2) WHERE group_id = $1",
        [x.blue, days],
      );
    await asked(29);
    await runOccasions(t.db);
    expect((await state()).links).toEqual({ [x.red]: "in", [x.blue]: "asked" });
    await asked(30);
    expect(await runOccasions(t.db)).toMatchObject({ removed: 1 });
    expect((await state()).links).toEqual({ [x.red]: "in" });
  });
});

describe("the notices", () => {
  const send = async (type: Parameters<typeof outbox.publish>[1], payload: object) => {
    const event = await t.db.withSystem("test", { clubId: x.club }, (tx) =>
      outbox.publish(tx, type, payload as never),
    );
    const handler = notificationsHandler({
      channels: { email: true, push: true },
      mail: { webUrl: "https://example.test", invitationTokenKey: undefined },
    });
    await outbox.dispatch(t.db, event, [handler]);
    // Again: nobody is told twice.
    await outbox.dispatch(t.db, event, [handler]);
    const { rows } = await t.query<{ who: string; type: string; subject: string }>(
      "admin",
      `SELECT recipient_person_id AS who, type, subject_type || ' ' || subject_id AS subject
       FROM notifications WHERE club_id = $1 ORDER BY id`,
      [x.club],
    );
    return rows;
  };
  const ids = () => ({ clubId: x.club, occasionId: x.cup, groupId: x.blue });

  it("a team's leaders are asked, and the cup's leaders get the answer", async () => {
    expect(await send("occasion.group.asked", ids())).toEqual([
      { who: x.coach, type: "occasion.group.asked", subject: `group_occasions ${x.blue}` },
    ]);
    const answered = { ...ids(), status: "in", byPersonId: x.coach };
    expect((await send("occasion.group.answered", answered)).slice(1)).toEqual([
      { who: x.maker, type: "occasion.group.joined", subject: `group ${x.cup}` },
    ]);
  });

  it("a question that is taken back is not sent", async () => {
    await t.query("admin", "DELETE FROM group_occasion_groups WHERE group_id = $1", [x.blue]);
    expect(await send("occasion.group.asked", ids())).toEqual([]);
  });

  it("a team that is taken out: its own leaders are told", async () => {
    const left = { ...ids(), status: "left", byPersonId: x.maker };
    expect((await send("occasion.group.answered", left)).map((n) => [n.who, n.type])).toEqual([
      [x.coach, "occasion.group.left"],
    ]);
  });
});
