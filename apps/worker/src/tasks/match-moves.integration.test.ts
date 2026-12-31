// SPDX-License-Identifier: AGPL-3.0-only
// The jobs and notices of moving a match between clubs (P3.42 part D, M1, M6
// to M8 of docs/dpia-moving-matches.md) against the database: what ends, who
// is reminded, what is deleted when, and who is told of what.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { renderNotice } from "@laganda/server-kit/notifications";
import { MATCH_MOVE_OUTCOMES, type NotificationType, uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { matchMovesDaily, matchMovesDue, matchMovesHandler } from "./match-moves.ts";

let t: TestDatabase;
async function admin<T extends Record<string, unknown>>(statement: string, params: unknown[] = []) {
  return (await t.query<T>("admin", statement, params)).rows;
}

interface Team {
  club: string;
  group: string;
  coach: string;
  player: string;
  parent: string;
}
async function newTeam(name: string): Promise<Team> {
  const x: Team = {
    ...{ club: uuidv7(), group: uuidv7() },
    ...{ coach: uuidv7(), player: uuidv7(), parent: uuidv7() },
  };
  for (const person of [x.coach, x.player, x.parent]) {
    await admin("INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Test', 'Person')", [
      person,
    ]);
    await admin(
      "INSERT INTO accounts (person_id, email, email_verified_at, locale) VALUES ($1, $2, now(), 'sv')",
      [person, `p-${person.slice(-12)}@example.test`],
    );
  }
  const session = await t.connect("admin");
  try {
    await session.query("BEGIN");
    await session.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, $2, $3, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [x.club, name, `club-${x.club.slice(-8)}`],
    );
    await session.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [x.club, x.coach],
    );
    await session.query("COMMIT");
  } finally {
    await session.end();
  }
  await admin("INSERT INTO groups (id, club_id, kind, name) VALUES ($1, $2, 'team', 'F2016')", [
    x.group,
    x.club,
  ]);
  await admin(
    `INSERT INTO group_memberships (club_id, group_id, person_id, function, valid_from) VALUES
      ($1, $2, $3, 'head_coach', now() - interval '1 year'),
      ($1, $2, $4, 'member', now() - interval '1 year')`,
    [x.club, x.group, x.coach, x.player],
  );
  await admin(
    `INSERT INTO guardianships (guardian_person_id, ward_person_id, kind, rights) VALUES
      ($1, $2, 'parent', '{act_on_behalf,receive_messages,view_schedule,sign_up,see_medical}')`,
    [x.parent, x.player],
  );
  return x;
}

let [home, away, third]: Team[] = [];
beforeAll(async () => {
  t = await createTestDatabase();
  home = await newTeam("Asparna");
  away = await newTeam("Björkarna");
  third = await newTeam("Cederträden");
});
afterAll(async () => {
  await t?.drop();
});

/** A request to `away` and `third`, and one by a link; times as SQL intervals from now. */
async function request(
  values: { starts?: string; expires?: string; remind?: string | null; state?: string } = {},
) {
  const { starts = "7 days", expires = "6 days", remind = "3 days", state = "open" } = values;
  const id = {
    move: uuidv7(),
    match: uuidv7(),
    time: uuidv7(),
    asks: [uuidv7(), uuidv7(), uuidv7()],
  };
  await admin(
    `INSERT INTO activities (id, club_id, kind, title, created_by_person_id, starts_at, ends_at)
     VALUES ($1, $2, 'match', 'Matchen', $4, now() + $3::interval, now() + $3::interval + interval '1 hour')`,
    [id.match, home!.club, starts, home!.coach],
  );
  await admin("INSERT INTO activity_groups (club_id, activity_id, group_id) VALUES ($1, $2, $3)", [
    ...[home!.club, id.match, home!.group],
  ]);
  await admin(
    `INSERT INTO match_moves (id, club_id, activity_id, reason, words_sealed, from_starts_at,
       from_ends_at, match_ends_at, expires_at, remind_at, asked_by_person_id)
     SELECT $1, club_id, id, 'place', 'sealed', starts_at, ends_at, ends_at,
       now() + $3::interval, now() + $4::interval, $5 FROM activities WHERE id = $2`,
    [id.move, id.match, expires, remind, home!.coach],
  );
  await admin(
    `INSERT INTO match_move_times (id, club_id, move_id, starts_at, ends_at)
     VALUES ($1, $2, $3, now() + interval '9 days', now() + interval '10 days')`,
    [id.time, home!.club, id.move],
  );
  for (const [i, team] of [away!, third!].entries()) {
    await admin(
      `INSERT INTO match_move_teams (id, club_id, move_id, other_club_id, other_group_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [id.asks[i], home!.club, id.move, team.club, team.group],
    );
  }
  await admin(
    `INSERT INTO match_move_teams (id, club_id, move_id, link_name, answered_at,
       answered_name_sealed, answered_role_sealed) VALUES ($1, $2, $3, 'Norrby', now(), 'n', 'r')`,
    [id.asks[2], home!.club, id.move],
  );
  if (state !== "open") {
    await admin(
      `UPDATE match_moves SET state = $2, chosen_time_id = $3,
         closed_at = CASE WHEN $2 = 'applying' THEN NULL ELSE now() END WHERE id = $1`,
      [id.move, state, id.time],
    );
  }
  return id;
}
const moveOf = async (id: string) =>
  (await admin("SELECT state, words_sealed, remind_at FROM match_moves WHERE id = $1", [id]))[0];
const eventsOf = (ids: string[]) =>
  admin<{ type: string; payload: Record<string, unknown> }>(
    `SELECT type, payload FROM outbox.events
     WHERE payload ->> 'askId' = ANY ($1) OR payload ->> 'moveId' = ANY ($1) ORDER BY id`,
    [ids],
  );

describe("match_moves:due", () => {
  it("ends what nobody chose in time, and tells the teams", async () => {
    const late = await request({ expires: "-1 minute", remind: null });
    const open = await request();
    const applying = await request({ expires: "-1 minute", state: "applying" });
    expect(await matchMovesDue(t.db)).toEqual({ ended: 2, reminded: 0 });
    expect(await matchMovesDue(t.db)).toEqual({ ended: 0, reminded: 0 });
    expect(await moveOf(late.move)).toMatchObject({ state: "expired" });
    expect(await moveOf(open.move)).toMatchObject({ state: "open" });
    expect(await moveOf(applying.move)).toMatchObject({ state: "expired" });
    const told = await eventsOf([late.move, ...late.asks]);
    expect(told.map((e) => e.type).sort()).toEqual([
      "match_move.closed",
      "match_move.ended",
      "match_move.ended",
    ]);
    expect(told).toContainEqual({
      type: "match_move.closed",
      payload: { clubId: home!.club, moveId: late.move, how: "expired", byPersonId: null },
    });
    // The match has begun, and they all knew the answer.
    expect(await eventsOf([applying.move, ...applying.asks])).toEqual([]);
  });

  it("reminds once, and only a team in Laganda that has not answered", async () => {
    const id = await request({ remind: "-1 minute" });
    await admin("UPDATE match_move_teams SET answered_at = now() WHERE id = $1", [id.asks[1]]);
    expect(await matchMovesDue(t.db)).toEqual({ ended: 0, reminded: 1 });
    expect(await matchMovesDue(t.db)).toEqual({ ended: 0, reminded: 0 });
    expect(await eventsOf(id.asks)).toEqual([
      {
        type: "match_move.reminder",
        payload: { clubId: away!.club, groupId: away!.group, askId: id.asks[0] },
      },
    ]);
  });
});

it("match_moves:daily clears the words and names after 90 days, and deletes after 12 months", async () => {
  const [kept, cleared, gone] = [
    await request({ starts: "-88 days", state: "moved" }),
    await request({ starts: "-92 days", state: "moved" }),
    await request({ starts: "-370 days", state: "withdrawn" }),
  ];
  expect(await matchMovesDaily(t.db)).toEqual({ cleared: 1, deleted: 1 });
  expect(await matchMovesDaily(t.db)).toEqual({ cleared: 0, deleted: 0 });
  expect(await moveOf(kept.move)).toMatchObject({ words_sealed: "sealed" });
  expect(await moveOf(cleared.move)).toMatchObject({ words_sealed: null });
  expect(await moveOf(gone.move)).toBeUndefined();
  const names = async (ask: string) =>
    (
      await admin(
        "SELECT link_name, answered_name_sealed AS n, answered_role_sealed AS r FROM match_move_teams WHERE id = $1",
        [ask],
      )
    )[0];
  expect(await names(kept.asks[2]!)).toEqual({ link_name: "Norrby", n: "n", r: "r" });
  expect(await names(cleared.asks[2]!)).toEqual({ link_name: "Norrby", n: null, r: null });
});

it("queues the job that moves the other teams' matches, once", async () => {
  const payload = { clubId: home!.club, moveId: uuidv7() };
  for (let i = 0; i < 2; i++) {
    await t.db.withSystem("test", {}, (tx) =>
      matchMovesHandler().handle({ type: "match_move.agreed", payload } as never, tx),
    );
  }
  expect(
    await admin("SELECT task_identifier FROM graphile_worker.jobs WHERE key = $1", [
      `match_moves:apply:${payload.moveId}`,
    ]),
  ).toEqual([{ task_identifier: "match_moves:apply" }]);
});

describe("notices", () => {
  const handler = notificationsHandler({
    channels: { email: true, push: true },
    mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
  });
  async function told(type: string, payload: Record<string, unknown>, subject: string) {
    const event = { id: uuidv7(), type, payload, idempotencyKey: uuidv7() };
    // Twice, as a redelivered event: one notice.
    for (let i = 0; i < 2; i += 1) {
      await t.db.withSystem("test", {}, (tx) => handler.handle(event as never, tx));
    }
    return admin<{ to: string; type: NotificationType; subject_type: string; params: object }>(
      `SELECT recipient_person_id AS to, type, subject_type, params FROM notifications
       WHERE subject_id = $1 ORDER BY id`,
      [subject],
    );
  }

  it("go to those who plan the asked team, never to a player or a guardian", async () => {
    const id = await request();
    const asked = { clubId: away!.club, groupId: away!.group, askId: id.asks[0]! };
    const params = { group: "F2016", groupId: away!.group };
    const first = {
      ...{ to: away!.coach, type: "match_move.asked", subject_type: "match_move_ask", params },
    };
    expect(await told("match_move.asked", asked, asked.askId)).toEqual([first]);
    expect(await told("match_move.reminder", asked, asked.askId)).toEqual([
      first,
      { ...first, type: "match_move.reminder" },
    ]);
    const kinds = [...MATCH_MOVE_OUTCOMES, "applying"] as const;
    for (const how of kinds) await told("match_move.decided", { ...asked, how }, asked.askId);
    const all = await told("match_move.ended", { ...asked, how: "withdrawn" }, asked.askId);
    expect(all).toHaveLength(2 + kinds.length + 1);
    expect(new Set(all.map((n) => n.to))).toEqual(new Set([away!.coach]));
    // Every kind has its own text, in each language, and leads to the request.
    for (const locale of ["sv", "en", "nb"] as const) {
      const texts = all.map((n) =>
        renderNotice(locale, {
          ...{ type: n.type, clubId: away!.club, clubName: "Björkarna" },
          ...{ subjectType: n.subject_type, subjectId: asked.askId, params: { ...n.params } },
        }),
      );
      expect(new Set(texts.map((x) => x.title + x.body)).size).toBe(all.length);
      for (const text of texts) {
        expect(text.link).toBe(`/groups/${away!.group}/match-moves/${asked.askId}`);
        expect(text.body).toContain("Björkarna · F2016");
      }
    }
  });

  it("are not sent for a question that is answered or over before they go", async () => {
    const id = await request();
    const asked = { clubId: away!.club, groupId: away!.group, askId: id.asks[0]! };
    await admin("UPDATE match_moves SET state = 'withdrawn', closed_at = now() WHERE id = $1", [
      id.move,
    ]);
    expect(await told("match_move.asked", asked, asked.askId)).toEqual([]);
  });

  it("tell the asking team of answers, and that it is over, but not who did it", async () => {
    const id = await request();
    const answered = { clubId: home!.club, moveId: id.move, askId: id.asks[0]! };
    const notice = {
      ...{ to: home!.coach, type: "match_move.answered", subject_type: "activity_move" },
      params: { group: "F2016" },
    };
    expect(await told("match_move.answered", answered, id.match)).toEqual([notice]);
    const closed = { clubId: home!.club, moveId: id.move, how: "overtaken" };
    expect(
      await told("match_move.closed", { ...closed, byPersonId: home!.coach }, id.match),
    ).toEqual([notice]);
    expect(await told("match_move.closed", { ...closed, byPersonId: null }, id.match)).toEqual([
      notice,
      { ...notice, type: "match_move.ended", params: { group: "F2016", kind: "overtaken" } },
    ]);
  });
});
