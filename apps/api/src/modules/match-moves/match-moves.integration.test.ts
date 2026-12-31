// SPDX-License-Identifier: AGPL-3.0-only
// Moving a match between clubs (P3.42 part D) through the API: M1 to M8 of
// docs/dpia-moving-matches.md, and what happens when two things happen at once.

import { sql } from "@laganda/db";
import {
  addDays,
  type AskedMatchMove,
  type AskedMatchMoveList,
  type AskMatchMoveInput,
  localDate,
  type MatchMove,
  type MatchMoveOpponentList,
  type MatchMoveStatus,
  type MatchMoveTimesCheck,
  type PublicMatchMove,
  uuidv7,
} from "@laganda/shared";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { DAY, detailOf, HOUR, type Method, useConcurrencyTest } from "../../testing/concurrency.ts";
import { auditActionsOf } from "../../testing/core.ts";
import { MatchMovesService } from "./match-moves.service.ts";

const h = useConcurrencyTest();
const WORDS = "Hallen är uthyrd den dagen";

const admin = <T extends object>(text: string, values: unknown[] = []) =>
  h.t.query<T & Record<string, unknown>>("admin", text, values);
const call = (who: string | null, method: Method, path: string, body?: unknown) =>
  h.api(who, method, path, body === undefined ? {} : { body });
async function ok<T>(who: string | null, method: Method, path: string, body?: unknown): Promise<T> {
  const res = await call(who, method, path, body);
  expect(res.statusCode, `${method} ${path}: ${res.body}`).toBeLessThan(300);
  return res.json();
}
async function refused(status: number, code: string, ...args: Parameters<typeof call>) {
  const res = await call(...args);
  expect([res.statusCode, detailOf(res)], args.slice(1, 3).join(" ")).toEqual([status, code]);
}

interface Team {
  club: BuiltClub;
  group: string;
  leader: BuiltPerson;
}
/** Ten days from now at a fixed hour: never on the day a request ends. */
const START = Date.parse(`${addDays(localDate(new Date(), "Europe/Stockholm"), 10)}T12:00:00Z`);
const at = (days: number, hours = 0) => new Date(START + days * DAY + hours * HOUR).toISOString();

async function newTeam(
  name: string,
  options: { club?: object; leader?: object } = {},
): Promise<Team> {
  const club = await buildClub(h.s, { name, ...options.club });
  const group = (await h.s.groups.createGroup(club.ctx, { name: `${name} F12`, kind: "team" })).id;
  return { club, group, leader: await addLeader(club, group, options.leader) };
}
async function addLeader(club: BuiltClub, group: string, details: object = {}) {
  const leader = await buildPerson(h.s, details);
  await h.s.memberships.addMember(club.ctx, leader.id);
  await h.s.memberships.addToGroup(club.ctx, group, leader.id, "head_coach");
  return leader;
}
const newMatch = async (
  team: Team,
  startsAt = at(0),
  more: { kind?: "match" | "training"; meetAt?: string } = {},
) =>
  (
    await h.s.activities.createActivity(team.club.ctx, team.group, {
      kind: "match",
      title: "Matchen",
      opponent: "Motståndarna",
      startsAt,
      endsAt: new Date(Date.parse(startsAt) + 2 * HOUR).toISOString(),
      ...more,
    })
  ).activity.id;
const startOf = async (activityId: string) =>
  (
    await admin<{ starts_at: Date }>("SELECT starts_at FROM activities WHERE id = $1", [activityId])
  ).rows[0]!.starts_at.toISOString();

const input = (teams: Team[], more: Partial<AskMatchMoveInput> = {}): AskMatchMoveInput => ({
  times: [{ startsAt: at(2) }, { startsAt: at(3) }],
  reason: "place",
  teams: teams.map((t) => ({ clubId: t.club.id, groupId: t.group })),
  ...more,
});
/** As if two days ago: the day's limit is tested on its own. */
const ask = async (team: Team, match: string, body: AskMatchMoveInput): Promise<MatchMove> => {
  const move = await askToday(team, match, body);
  await admin("UPDATE match_moves SET created_at = created_at - interval '2 days' WHERE id = $1", [
    move.id,
  ]);
  return move;
};
const askToday = async (team: Team, match: string, body: AskMatchMoveInput): Promise<MatchMove> =>
  (await ok<MatchMoveStatus>(team.leader.id, "POST", `/activities/${match}/move`, body)).move!;
const askedOf = async (team: Team, who = team.leader.id) =>
  (await ok<AskedMatchMoveList>(who, "GET", `/groups/${team.group}/match-moves`)).items;
const answers = (move: { times: { id: string }[] }, ...can: boolean[]) =>
  move.times.map((t, i) => ({ timeId: t.id, can: can[i]! }));
const answer = (team: Team, askId: string, body: object) =>
  ok<AskedMatchMove>(team.leader.id, "PUT", `/groups/${team.group}/match-moves/${askId}/answer`, {
    seenAnsweredAt: null,
    ...body,
  });
const choose = (team: Team, match: string, move: MatchMove, time = 0) =>
  call(team.leader.id, "POST", `/activities/${match}/moves/${move.id}/choose`, {
    timeId: move.times[time]!.id,
  });
const applyJob = (clubId: string, moveId: string) =>
  h.app.app.get(MatchMovesService).applyJob(clubId, moveId);
const events = async (type: string, id: string) =>
  (
    await admin<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM outbox.events WHERE type = $1
         AND $2 IN (payload ->> 'askId', payload ->> 'moveId') ORDER BY created_at`,
      [type, id],
    )
  ).rows.map((r) => r.payload);

let home: Team;
let away: Team;
let third: Team;
beforeAll(async () => {
  away = await newTeam("Björkarna");
  third = await newTeam("Cederträden");
});
// A leader of its own for each test, within the requests an hour of one address.
beforeEach(async () => {
  home = await newTeam("Asparna");
});

describe("asking and answering", () => {
  it("goes from the question to a match that has moved in both calendars", async () => {
    const [match, theirs] = [
      await newMatch(home, at(0), { meetAt: at(0, -1) }),
      await newMatch(away, at(0, 1)),
    ];
    const clash = await newMatch(home, at(2, 1), { kind: "training" });
    const theirClash = await newMatch(away, at(3, -1), { kind: "training" });

    const path = `/activities/${match}/move`;
    const before = await ok<MatchMoveStatus>(home.leader.id, "GET", path);
    expect(before).toEqual({ canAsk: true, obstacle: null, applyIn: null, move: null });
    const check = await ok<MatchMoveTimesCheck>(home.leader.id, "POST", `${path}/check`, {
      times: [{ startsAt: at(2) }, { startsAt: at(3) }],
    });
    expect(check.items.map((t) => t.inTheWay.map((a) => a.activityId))).toEqual([[clash], []]);
    expect(check.items[0]!.endsAt).toBe(at(2, 2));

    const move = await ask(home, match, input([away], { words: WORDS }));
    expect(move).toMatchObject({
      state: "open",
      reason: "place",
      words: WORDS,
      from: { startsAt: at(0), endsAt: at(0, 2) },
      askedBy: { id: home.leader.id },
      teams: [
        {
          kind: "team",
          club: "Björkarna",
          name: "Björkarna F12",
          answeredAt: null,
          counts: false,
          link: null,
        },
      ],
    });
    // The match's day begins at midnight there: the request ends before it.
    expect(Date.parse(move.expiresAt)).toBeLessThan(START);
    expect(localDate(new Date(Date.parse(move.expiresAt) - 1), "Europe/Stockholm")).toBe(
      addDays(localDate(new Date(START), "Europe/Stockholm"), -1),
    );

    const [question] = await askedOf(away);
    expect(question).toMatchObject({ club: "Asparna", team: "Asparna F12", state: "open" });
    expect(question).not.toHaveProperty("reason");
    expect(question).not.toHaveProperty("words");
    const one = await ok<AskedMatchMove>(
      away.leader.id,
      "GET",
      `/groups/${away.group}/match-moves/${question!.id}`,
    );
    expect(one).toMatchObject({
      reason: "place",
      words: WORDS,
      askedBy: { name: `${home.leader.givenName} ${home.leader.familyName}` },
      otherTeams: 0,
      calendar: null,
    });
    // M4: their own calendar, and nothing of the asking team's.
    expect(one.times.map((t) => t.inTheWay.map((a) => a.activityId))).toEqual([[], [theirClash]]);
    expect(JSON.stringify(one)).not.toContain(clash);
    expect(one.candidates.map((c) => c.activityId)).toEqual([theirs]);

    const answered = await answer(away, question!.id, {
      answers: answers(move, true, false),
      activityId: theirs,
    });
    expect(answered).toMatchObject({
      answeredBy: { id: away.leader.id },
      calendar: "pointed",
      activityId: theirs,
    });
    const after = (await ok<MatchMoveStatus>(home.leader.id, "GET", path)).move!;
    expect(after.times.map((t) => t.agreed)).toEqual([true, false]);
    expect(after.teams[0]).toMatchObject({
      counts: true,
      answeredBy: { name: `${away.leader.givenName} ${away.leader.familyName}`, role: null },
    });
    // M4: whether they pointed it out is theirs.
    expect(JSON.stringify(after)).not.toContain(theirs);
    expect(JSON.stringify(after)).not.toContain(theirClash);

    // Not a time that somebody cannot.
    await refused(
      409,
      "match_move_not_agreed",
      home.leader.id,
      "POST",
      `/activities/${match}/moves/${move.id}/choose`,
      { timeId: move.times[1]!.id },
    );
    const chosen = await choose(home, match, move);
    expect(chosen.statusCode, chosen.body).toBe(200);
    expect(chosen.json<MatchMoveStatus>().move).toMatchObject({
      state: "moved",
      chosenTimeId: move.times[0]!.id,
    });
    expect(await startOf(match)).toBe(at(2));
    const { rows } = await admin<{ meet_at: Date }>(
      "SELECT meet_at FROM activities WHERE id = $1",
      [match],
    );
    expect(rows[0]!.meet_at.toISOString()).toBe(at(2, -1));
    // The other club's comes after, in a transaction of its own.
    expect(await startOf(theirs)).toBe(at(0, 1));
    expect(await events("match_move.agreed", move.id)).toEqual([
      { clubId: home.club.id, moveId: move.id },
    ]);
    await applyJob(home.club.id, move.id);
    expect(await startOf(theirs)).toBe(at(2));
    // Again: nothing more happens, and nobody is told twice.
    await applyJob(home.club.id, move.id);
    expect(await events("match_move.decided", question!.id)).toEqual([
      { clubId: away.club.id, groupId: away.group, askId: question!.id, how: "moved" },
    ]);
    expect((await askedOf(away))[0]).toMatchObject({ state: "moved", outcome: "moved" });

    expect(await auditActionsOf(h.t, move.id)).toEqual(["match_move.asked", "match_move.chosen"]);
    const { rows: log } = await admin<{ club_id: string; actor_person_id: string | null }>(
      `SELECT club_id, actor_person_id FROM audit.events
       WHERE resource_id = $1 AND action = 'match_move.answered'`,
      [question!.id],
    );
    expect(log).toHaveLength(2);
    expect(log).toContainEqual({ club_id: away.club.id, actor_person_id: away.leader.id });
    expect(log).toContainEqual({ club_id: home.club.id, actor_person_id: null });
  });

  it("lets a colleague change the answer while it is open, and only one who has seen it", async () => {
    const match = await newMatch(home);
    const move = await ask(home, match, input([away]));
    const askId = move.teams[0]!.id;
    const path = `/groups/${away.group}/match-moves/${askId}/answer`;
    const first = await answer(away, askId, { answers: answers(move, true, true) });
    const colleague = await addLeader(away.club, away.group);
    const body = { answers: answers(move, false, true), activityId: null };
    await refused(409, "match_move_answer_changed", colleague.id, "PUT", path, {
      ...body,
      seenAnsweredAt: null,
    });
    const second = await ok<AskedMatchMove>(colleague.id, "PUT", path, {
      ...body,
      seenAnsweredAt: first.answeredAt,
    });
    expect(second).toMatchObject({ calendar: "not_there", answeredBy: { id: colleague.id } });
    // Every time, each once, and of this request.
    for (const wrong of [
      [{ timeId: move.times[0]!.id, can: true }],
      [...answers(move, true, true), { timeId: uuidv7(), can: true }],
    ]) {
      const res = await call(colleague.id, "PUT", path, {
        answers: wrong,
        seenAnsweredAt: second.answeredAt,
      });
      expect([res.statusCode, detailOf(res)]).toEqual([400, "invalid_input"]);
    }
  });

  it("points out only what is about when the match is", async () => {
    const move = await ask(home, await newMatch(home), input([away]));
    const path = `/groups/${away.group}/match-moves/${move.teams[0]!.id}/answer`;
    const body = { answers: answers(move, true, true), seenAnsweredAt: null };
    for (const activityId of [
      await newMatch(away, at(5)),
      await newMatch(third),
      await newMatch(home, at(0, 1)),
    ]) {
      await refused(400, "match_move_wrong_match", away.leader.id, "PUT", path, {
        ...body,
        activityId,
      });
    }
  });

  it("changes and takes away the words, which are in no list, notice, log or history", async () => {
    const match = await newMatch(home);
    const secret = "Elva är sjuk";
    const move = await ask(home, match, input([away], { words: secret }));
    const askId = move.teams[0]!.id;
    const read = async () =>
      (
        await ok<AskedMatchMove>(
          away.leader.id,
          "GET",
          `/groups/${away.group}/match-moves/${askId}`,
        )
      ).words;
    expect(await read()).toBe(secret);
    const words = (value: string | null) =>
      ok<MatchMoveStatus>(home.leader.id, "PUT", `/activities/${match}/moves/${move.id}/words`, {
        words: value,
      });
    await words("Hallen läcker");
    expect(await read()).toBe("Hallen läcker");
    await words(null);
    expect(await read()).toBeNull();
    for (const table of [
      "outbox.events",
      "audit.events",
      "history.record_changes",
      "match_moves",
    ]) {
      const { rows } = await admin<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table} x WHERE x::text LIKE '%' || $1 || '%'`,
        [secret],
      );
      expect(rows[0]!.n, table).toBe(0);
    }
    const res = await call(home.leader.id, "PUT", `/activities/${match}/moves/${move.id}/words`, {
      words: "x".repeat(301),
    });
    expect(res.statusCode).toBe(400);
  });

  it("ends when it is taken back, and the asked team reads the words no more", async () => {
    const match = await newMatch(home);
    const move = await ask(home, match, input([away], { words: WORDS }));
    const askId = move.teams[0]!.id;
    const path = `/activities/${match}/moves/${move.id}`;
    const status = await ok<MatchMoveStatus>(home.leader.id, "POST", `${path}/withdraw`);
    expect(status).toMatchObject({ canAsk: true, move: { state: "withdrawn" } });
    await ok(home.leader.id, "POST", `${path}/withdraw`);
    expect(await events("match_move.ended", askId)).toEqual([
      { clubId: away.club.id, groupId: away.group, askId, how: "withdrawn" },
    ]);
    const one = await ok<AskedMatchMove>(
      away.leader.id,
      "GET",
      `/groups/${away.group}/match-moves/${askId}`,
    );
    expect(one).toMatchObject({ state: "withdrawn", words: null, candidates: [] });
    await refused(
      409,
      "match_move_closed",
      away.leader.id,
      "PUT",
      `/groups/${away.group}/match-moves/${askId}/answer`,
      { answers: answers(move, true, true), seenAnsweredAt: null },
    );
    expect((await choose(home, match, move)).statusCode).toBe(409);
    await refused(409, "match_move_closed", home.leader.id, "PUT", `${path}/words`, { words: "x" });
  });
});

describe("whose it is", () => {
  it("is for those who plan the team's activities", async () => {
    const match = await newMatch(home);
    const player = await buildPerson(h.s);
    await h.s.memberships.addMember(home.club.ctx, player.id);
    await h.s.memberships.addToGroup(home.club.ctx, home.group, player.id);
    const move = await ask(home, match, input([away, third]));
    const [toAway, toThird] = move.teams;
    for (const [who, status] of [
      [player.id, 403],
      [away.leader.id, 404],
    ] as const) {
      const res = await call(who, "GET", `/activities/${match}/move`);
      expect(res.statusCode, who).toBe(status);
    }
    const path = `/groups/${away.group}/match-moves`;
    expect((await call(home.leader.id, "GET", path)).statusCode).toBe(404);
    // Another team's question, from one's own team's page.
    await refused(404, "not_found", away.leader.id, "GET", `${path}/${toThird!.id}`);
    await refused(404, "not_found", away.leader.id, "PUT", `${path}/${toThird!.id}/answer`, {
      answers: answers(move, true, true),
      seenAnsweredAt: null,
    });
    // How many others, and never which or what they said.
    await answer(third, toThird!.id, { answers: answers(move, false, false) });
    const one = await ok<AskedMatchMove>(away.leader.id, "GET", `${path}/${toAway!.id}`);
    expect(one.otherTeams).toBe(1);
    expect(JSON.stringify(one)).not.toMatch(/Ceder/);

    // The page of the match says it to those who plan it, and to nobody else (M7).
    const page = (who: string) => ok<{ move?: unknown }>(who, "GET", `/activities/${match}`);
    expect((await page(home.leader.id)).move).toEqual({
      id: move.id,
      state: "open",
      agreed: null,
    });
    expect(await page(player.id)).not.toHaveProperty("move");
  });

  it("gives the other club no row of the tables", async () => {
    const move = await ask(home, await newMatch(home), input([away]));
    const count = (clubId: string) =>
      h.t.db.withTenant(
        { actorKind: "person", personId: away.leader.id, clubId, requestId: "test" },
        async (tx) => {
          const n: number[] = [];
          for (const table of [
            "match_moves",
            "match_move_times",
            "match_move_teams",
            "match_move_answers",
          ]) {
            const { rows } = await tx.execute<{ n: number }>(
              sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)}
                WHERE club_id = ${home.club.id}`,
            );
            n.push(rows[0]!.n);
          }
          return n;
        },
      );
    expect(move.state).toBe("open");
    expect(await count(away.club.id)).toEqual([0, 0, 0, 0]);
  });

  it("names no leader who is under 18, has no birth date or a protected identity, and not why", async () => {
    const today = localDate(new Date(), "Europe/Stockholm");
    const young = await newTeam("Dungen", { leader: { birthDate: addDays(today, -17 * 365) } });
    const hidden = await newTeam("Ekarna");
    const undated = await newTeam("Granarna");
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [hidden.leader.id]);
    await admin("UPDATE people SET birth_date = NULL WHERE id = $1", [undated.leader.id]);
    const shown: unknown[] = [];
    for (const team of [young, hidden, undated]) {
      // Asking
      const mine = await newMatch(team);
      const move = await ask(team, mine, input([away]));
      const asked = await ok<AskedMatchMove>(
        away.leader.id,
        "GET",
        `/groups/${away.group}/match-moves/${move.teams[0]!.id}`,
      );
      expect(asked.askedBy).toBeNull();
      expect(JSON.stringify(asked)).not.toContain(team.leader.familyName);
      // And answering
      const match = await newMatch(third);
      const theirs = await ask(third, match, input([team]));
      await answer(team, theirs.teams[0]!.id, { answers: answers(theirs, true, true) });
      const [row] = (await ok<MatchMoveStatus>(third.leader.id, "GET", `/activities/${match}/move`))
        .move!.teams;
      expect(row!.answeredBy).toBeNull();
      expect(JSON.stringify(row)).not.toContain(team.leader.familyName);
      const { club: _c, name: _n, id: _i, answeredAt: _a, answers: _s, ...rest } = row!;
      shown.push(rest);
    }
    expect(shown[1]).toEqual(shown[0]);
    expect(shown[2]).toEqual(shown[0]);
  });

  it("finds only clubs that others can find", async () => {
    const match = await newMatch(home);
    const closed = await newTeam("Findus invite", { club: { joinPolicy: "invite_only" } });
    const off = await newTeam("Findus off");
    const on = await newTeam("Findus on", { club: { joinPolicy: "invite_only" } });
    const open = await newTeam("Findus open");
    await admin("UPDATE clubs SET nearby_shown = false WHERE id = $1", [off.club.id]);
    await admin("UPDATE clubs SET nearby_shown = true WHERE id = $1", [on.club.id]);
    const search = async (q: string) =>
      (
        await ok<MatchMoveOpponentList>(
          home.leader.id,
          "GET",
          `/activities/${match}/move-teams?q=${encodeURIComponent(q)}`,
        )
      ).items;
    expect((await search("findus")).map((i) => [i.club, i.groupId])).toEqual([
      ["Findus on", on.group],
      ["Findus open", open.group],
    ]);
    expect((await search("aspar")).map((i) => i.clubId)).not.toContain(home.club.id);
    for (const team of [closed, off, home]) {
      const res = await call(home.leader.id, "POST", `/activities/${match}/move`, input([team]));
      expect([res.statusCode, detailOf(res)]).toEqual([404, "not_found"]);
    }
    // A group of another club under the wrong club.
    const res = await call(
      home.leader.id,
      "POST",
      `/activities/${match}/move`,
      input([], { teams: [{ clubId: open.club.id, groupId: closed.group }] }),
    );
    expect(res.statusCode).toBe(404);
  });
});

describe("limits", () => {
  it("has one open request for a match, and a few a day for each leader", async () => {
    const team = await newTeam("Hasslarna");
    const match = await newMatch(team);
    await askToday(team, match, input([away]));
    await refused(
      409,
      "match_move_open",
      team.leader.id,
      "POST",
      `/activities/${match}/move`,
      input([third]),
    );
    for (let i = 0; i < 4; i++) await askToday(team, await newMatch(team), input([away]));
    await refused(
      429,
      "match_move_limit",
      team.leader.id,
      "POST",
      `/activities/${await newMatch(team)}/move`,
      input([away]),
    );
  });

  it("does not ask a team again that has said no to every time", async () => {
    const team = await newTeam("Idegranarna");
    const match = await newMatch(team);
    const move = await ask(team, match, input([away]));
    await answer(away, move.teams[0]!.id, { answers: answers(move, false, false) });
    await ok(team.leader.id, "POST", `/activities/${match}/moves/${move.id}/withdraw`);
    await refused(
      409,
      "match_move_declined",
      team.leader.id,
      "POST",
      `/activities/${match}/move`,
      input([away], { times: [{ startsAt: at(6) }] }),
    );
    // Another team can be asked.
    await ask(team, match, input([third]));
  });

  it("refuses times and matches that cannot be asked about", async () => {
    const path = async (id: string | Promise<string>) => `/activities/${await id}/move`;
    const who = home.leader.id;
    const match = await path(newMatch(home));
    for (const times of [
      [{ startsAt: at(0) }],
      [{ startsAt: new Date(Date.now() - HOUR).toISOString() }],
      [{ startsAt: at(500) }],
      [{ startsAt: at(2), endsAt: at(5) }],
    ]) {
      await refused(400, "match_move_time_invalid", who, "POST", match, input([away], { times }));
    }
    // The first new time is today.
    await refused(
      409,
      "match_move_too_late",
      who,
      "POST",
      match,
      input([away], { times: [{ startsAt: new Date(Date.now() + 60_000).toISOString() }] }),
    );
    const soon = new Date(Date.now() + 60_000).toISOString();
    const today = await path(newMatch(home, soon));
    expect(await ok<MatchMoveStatus>(who, "GET", today)).toMatchObject({ obstacle: "too_late" });
    await refused(409, "match_move_too_late", who, "POST", today, input([away]));
    const training = await path(newMatch(home, at(0), { kind: "training" }));
    expect(await ok<MatchMoveStatus>(who, "GET", training)).toMatchObject({
      obstacle: "not_a_match",
    });
    await refused(409, "match_move_not_a_match", who, "POST", training, input([away]));
    for (const body of [
      input([]),
      input([away, away]),
      input([away], { times: [{ startsAt: at(2) }, { startsAt: at(2) }] }),
      input([away], { times: [1, 2, 3, 4, 5, 6].map((d) => ({ startsAt: at(d) })) }),
      input([away], { links: ["a", "b", "c", "d", "e"].map((name) => ({ name })) }),
    ]) {
      expect((await call(who, "POST", match, body)).statusCode).toBe(400);
    }
  });
});

describe("a team outside Laganda", () => {
  const keyOf = (move: MatchMove, i = 0) => move.teams[i]!.link!.split("/").at(-1)!;
  const byLink = (key: string) => `/public/match-moves/${key}`;

  it("answers by a link, and counts when the leader has said who it is", async () => {
    const match = await newMatch(home);
    const path = `/activities/${match}`;
    const move = await ask(
      home,
      match,
      input([], { links: [{ name: "Norrby P12" }], words: WORDS }),
    );
    expect(move.teams[0]).toMatchObject({ kind: "link", club: null, name: "Norrby P12" });
    const key = keyOf(move);
    // Shown once, and only a hash is kept.
    const status = await ok<MatchMoveStatus>(home.leader.id, "GET", `${path}/move`);
    expect(status.move!.teams[0]!.link).toBeNull();
    const { rows } = await admin<{ n: number }>(
      "SELECT count(*)::int AS n FROM match_move_teams t WHERE t::text LIKE '%' || $1 || '%'",
      [key],
    );
    expect(rows[0]!.n).toBe(0);

    const page = await ok<PublicMatchMove>(null, "GET", byLink(key));
    expect(page).toMatchObject({
      club: "Asparna",
      team: "Asparna F12",
      words: WORDS,
      answered: false,
      askedBy: { name: `${home.leader.givenName} ${home.leader.familyName}` },
    });
    expect(Object.keys(page).sort()).toEqual(
      ["answered", "askedBy", "club", "expiresAt", "from", "opponent", "reason", "team", "timeZone"]
        .concat(["times", "words"])
        .sort(),
    );
    const said = { answers: answers(move, true, false), name: "Lena Lund", role: "Tränare" };
    const after = await ok<PublicMatchMove>(null, "POST", byLink(key), said);
    expect(after.answered).toBe(true);
    // Whoever has the link reads nobody's name in it.
    expect(JSON.stringify(after)).not.toContain("Lena");

    const shown = (await ok<MatchMoveStatus>(home.leader.id, "GET", `${path}/move`)).move!;
    expect(shown.teams[0]).toMatchObject({
      counts: false,
      answeredBy: { name: "Lena Lund", role: "Tränare" },
    });
    expect(shown.times[0]!.agreed).toBe(false);
    expect(detailOf(await choose(home, match, move))).toBe("match_move_not_agreed");

    // A new answer since the leader looked is looked at first.
    const confirm = `${path}/moves/${move.id}/teams/${move.teams[0]!.id}/confirm`;
    const seen = { answeredAt: shown.teams[0]!.answeredAt! };
    await ok(null, "POST", byLink(key), { ...said, name: "Olle Lund" });
    await refused(409, "match_move_answer_changed", home.leader.id, "POST", confirm, seen);
    const now = (await ok<MatchMoveStatus>(home.leader.id, "GET", `${path}/move`)).move!;
    const confirmed = await ok<MatchMoveStatus>(home.leader.id, "POST", confirm, {
      answeredAt: now.teams[0]!.answeredAt!,
    });
    expect(confirmed.move!.times[0]!.agreed).toBe(true);
    // An answer after that has to be confirmed again.
    await ok(null, "POST", byLink(key), said);
    expect((await choose(home, match, move)).statusCode).toBe(409);
    const last = (await ok<MatchMoveStatus>(home.leader.id, "GET", `${path}/move`)).move!;
    await ok(home.leader.id, "POST", confirm, { answeredAt: last.teams[0]!.answeredAt! });
    expect((await choose(home, match, move)).statusCode).toBe(200);
    await applyJob(home.club.id, move.id);
    // Over: the link says nothing more.
    expect((await call(null, "GET", byLink(key))).statusCode).toBe(404);

    const { rows: kept } = await admin<{ n: number }>(
      `SELECT (SELECT count(*) FROM match_move_teams x WHERE x::text LIKE '%Lena Lund%')
         + (SELECT count(*) FROM history.record_changes x WHERE x::text LIKE '%Lena Lund%')
         + (SELECT count(*) FROM audit.events x WHERE x::text LIKE '%Lena Lund%') AS n`,
    );
    expect(Number(kept[0]!.n)).toBe(0);
  });

  it("answers the same for a link that is wrong, replaced, stopped or over", async () => {
    const match = await newMatch(home);
    const links = [{ name: "Ett" }, { name: "Två" }];
    const move = await ask(home, match, input([], { links }));
    const path = `/activities/${match}/moves/${move.id}`;
    const [first, second] = [keyOf(move, 0), keyOf(move, 1)];
    const said = { answers: answers(move, true, true), name: "Lena Lund", role: "Tränare" };
    await ok(null, "POST", byLink(first), said);
    const replaced = await ok<MatchMoveStatus>(
      home.leader.id,
      "POST",
      `${path}/teams/${move.teams[0]!.id}/link`,
    );
    // The wrong answer went with its link.
    expect(replaced.move!.teams[0]).toMatchObject({
      answeredAt: null,
      answeredBy: null,
      answers: [],
    });
    const fresh = keyOf(replaced.move!, 0);
    await ok(null, "GET", byLink(fresh));
    const removed = await ok<MatchMoveStatus>(
      home.leader.id,
      "DELETE",
      `${path}/teams/${move.teams[1]!.id}`,
    );
    expect(removed.move!.teams[1]!.removed).toBe(true);
    await refused(
      409,
      "match_move_last_team",
      home.leader.id,
      "DELETE",
      `${path}/teams/${move.teams[0]!.id}`,
    );
    const seen = new Set<string>();
    const look = async (key: string) => {
      for (const method of ["GET", "POST"] as const) {
        const res = await call(null, method, byLink(key), method === "POST" ? said : undefined);
        const { instance: _i, requestId: _r, ...body } = res.json<Record<string, unknown>>();
        seen.add(JSON.stringify([res.statusCode, body]));
      }
    };
    for (const key of ["x".repeat(43), first, second]) await look(key);
    await ok(home.leader.id, "POST", `${path}/withdraw`);
    await look(fresh);
    expect([...seen]).toHaveLength(1);
    expect([...seen][0]).toContain("404");
  });
});

describe("when the match moves in the calendars", () => {
  const agreed = async (team: Team, others: { team: Team; activityId?: string | null }[]) => {
    const match = await newMatch(team);
    const move = await ask(team, match, input(others.map((o) => o.team)));
    for (const [i, other] of others.entries()) {
      await answer(other.team, move.teams[i]!.id, {
        answers: answers(move, true, true),
        ...(other.activityId === undefined ? {} : { activityId: other.activityId }),
      });
    }
    return { match, move };
  };
  const outcome = async (askId: string) =>
    (await events("match_move.decided", askId)).map((e) => e.how);

  it("tells a team whose calendar would not, and moves the others", async () => {
    const team = await newTeam("Lindarna");
    const [cancelled, movedOff, theirs] = [
      await newMatch(away, at(0, 2)),
      await newMatch(third, at(0, 2)),
      await newMatch(home, at(0, 2)),
    ];
    const { match, move } = await agreed(team, [
      { team: away, activityId: cancelled },
      { team: third, activityId: movedOff },
      { team: home, activityId: theirs },
      { team: await newTeam("Oxlarna"), activityId: null },
    ]);
    await h.s.activities.cancelActivity(away.club.ctx, cancelled, {});
    await h.s.activities.updateActivity(third.club.ctx, movedOff, {
      startsAt: at(20),
      endsAt: at(20, 2),
    });
    expect((await choose(team, match, move)).statusCode).toBe(200);
    await applyJob(team.club.id, move.id);
    expect(await Promise.all(move.teams.map((t) => outcome(t.id)))).toEqual([
      ["gone"],
      ["refused"],
      ["moved"],
      ["none"],
    ]);
    expect(await startOf(movedOff)).toBe(at(20));
    expect(await startOf(theirs)).toBe(at(2));
    // The asking team is not told what is in the others' calendars.
    const status = (await ok<MatchMoveStatus>(team.leader.id, "GET", `/activities/${match}/move`))
      .move!;
    expect(status.teams[0]).not.toHaveProperty("outcome");
  });

  /** The activity comes from a calendar link (P3.43). */
  async function fromCalendar(team: Team, activityId: string) {
    const { rows } = await admin<{ id: string }>(
      `INSERT INTO match_calendar_sources (address_hash, address_sealed)
       VALUES (encode(sha256($1::bytea), 'hex'), 'x') RETURNING id`,
      [activityId],
    );
    await admin(
      `WITH c AS (INSERT INTO group_match_calendars (club_id, group_id, source_id, host, team_name,
           created_by_person_id)
         VALUES ($1, $2, $3, 'matches.example.org', 'Laget', $8) RETURNING id)
       INSERT INTO match_calendar_entries (club_id, calendar_id, uid_hash, state, home, away,
         starts_at, ends_at, activity_id, link)
       SELECT $1, c.id, encode(sha256($7::bytea), 'hex'), 'linked', 'Laget', 'Andra', $5, $6,
         $4::uuid, 'https://matches.example.org/1' FROM c`,
      [
        team.club.id,
        team.group,
        rows[0]!.id,
        activityId,
        at(0),
        at(0, 2),
        activityId,
        team.leader.id,
      ],
    );
  }

  it("does not move a match from the federation's calendar: it follows the calendar", async () => {
    const theirs = await newMatch(away, at(0, 2));
    const { match, move } = await agreed(home, [{ team: away, activityId: theirs }]);
    await fromCalendar(home, match);
    const askId = move.teams[0]!.id;
    expect((await choose(home, match, move)).statusCode).toBe(200);
    const status = await ok<MatchMoveStatus>(home.leader.id, "GET", `/activities/${match}/move`);
    expect(status).toMatchObject({
      canAsk: false,
      obstacle: "open_request",
      applyIn: { link: "https://matches.example.org/1" },
      move: { state: "applying", chosenTimeId: move.times[0]!.id },
    });
    expect(await startOf(match)).toBe(at(0));
    expect(await outcome(askId)).toEqual(["applying"]);
    const page = await ok<{ move?: unknown }>(home.leader.id, "GET", `/activities/${match}`);
    expect(page.move).toEqual({
      id: move.id,
      state: "applying",
      agreed: { startsAt: at(2), endsAt: at(2, 2) },
    });
    // The job does nothing before the match has moved.
    await applyJob(home.club.id, move.id);
    expect(await startOf(theirs)).toBe(at(0, 2));

    // The calendar has the new time.
    await h.t.db.withSystem("test", { clubId: home.club.id }, (tx) =>
      h.s.activities.updateActivityInTx(
        tx,
        { clubId: home.club.id },
        match,
        { startsAt: at(2), endsAt: at(2, 2) },
        { fromSource: true },
      ),
    );
    expect(await events("match_move.agreed", move.id)).toHaveLength(1);
    await applyJob(home.club.id, move.id);
    expect(await startOf(theirs)).toBe(at(2));
    expect(await outcome(askId)).toEqual(["applying", "moved"]);
  });

  it("leaves an asked team's match that comes from the federation's calendar", async () => {
    const theirs = await newMatch(away, at(0, 2));
    await fromCalendar(away, theirs);
    const { match, move } = await agreed(home, [{ team: away, activityId: theirs }]);
    expect((await choose(home, match, move)).statusCode).toBe(200);
    await applyJob(home.club.id, move.id);
    expect(await startOf(theirs)).toBe(at(0, 2));
    expect(await outcome(move.teams[0]!.id)).toEqual(["calendar"]);
  });
});

describe("two things at once", () => {
  it("takes one of two first answers", async () => {
    const move = await ask(third, await newMatch(third), input([away]));
    const colleague = await addLeader(away.club, away.group);
    const path = `/groups/${away.group}/match-moves/${move.teams[0]!.id}/answer`;
    const results = await Promise.all(
      [away.leader.id, colleague.id].map((who, i) =>
        call(who, "PUT", path, { answers: answers(move, i === 0, i === 1), seenAnsweredAt: null }),
      ),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const { rows } = await admin<{ n: number }>(
      "SELECT count(*)::int AS n FROM match_move_answers WHERE team_id = $1",
      [move.teams[0]!.id],
    );
    expect(rows[0]!.n).toBe(2);
  });

  it("asks once, chooses once, and an answer and a choice come one after the other", async () => {
    const team = await newTeam("Rönnarna");
    const match = await newMatch(team);
    const asked = await Promise.all(
      [away, third, away].map((t) =>
        call(team.leader.id, "POST", `/activities/${match}/move`, input([t])),
      ),
    );
    expect(asked.map((r) => r.statusCode).sort()).toEqual([201, 409, 409]);
    const move = asked.find((r) => r.statusCode === 201)!.json<MatchMoveStatus>().move!;
    const other = move.teams[0]!.club === "Björkarna" ? away : third;
    const askId = move.teams[0]!.id;
    const first = await answer(other, askId, { answers: answers(move, true, true) });
    const [chosen, again, changed] = await Promise.all([
      choose(team, match, move, 0),
      choose(team, match, move, 1),
      call(other.leader.id, "PUT", `/groups/${other.group}/match-moves/${askId}/answer`, {
        answers: answers(move, false, false),
        seenAnsweredAt: first.answeredAt,
      }),
    ]);
    const start = await startOf(match);
    if (changed.statusCode === 200) {
      expect([chosen.statusCode, again.statusCode]).toEqual([409, 409]);
      expect(start).toBe(at(0));
    } else {
      expect([chosen.statusCode, again.statusCode].sort()).toEqual([200, 409]);
      expect(start).toBe(chosen.statusCode === 200 ? at(2) : at(3));
    }
  });

  it("is over when the match is moved, cancelled or taken away meanwhile", async () => {
    const team = await newTeam("Sälgarna");
    const how = async (askId: string) =>
      (await events("match_move.ended", askId)).map((e) => e.how);
    const open = async () => {
      const match = await newMatch(team);
      const move = await ask(team, match, input([away]));
      return { match, move, askId: move.teams[0]!.id };
    };
    const moved = await open();
    await h.s.activities.updateActivity(team.club.ctx, moved.match, {
      startsAt: at(1),
      endsAt: at(1, 2),
    });
    expect((await choose(team, moved.match, moved.move)).statusCode).toBe(409);
    expect(await how(moved.askId)).toEqual(["overtaken"]);
    expect(await events("match_move.closed", moved.move.id)).toEqual([
      {
        clubId: team.club.id,
        moveId: moved.move.id,
        how: "overtaken",
        byPersonId: team.club.manager.id,
      },
    ]);
    const cancelled = await open();
    await h.s.activities.cancelActivity(team.club.ctx, cancelled.match, {});
    expect(await how(cancelled.askId)).toEqual(["overtaken"]);
    const gone = await open();
    await admin("DELETE FROM activities WHERE id = $1", [gone.match]);
    expect(await how(gone.askId)).toEqual(["overtaken"]);
    await refused(
      404,
      "not_found",
      away.leader.id,
      "GET",
      `/groups/${away.group}/match-moves/${gone.askId}`,
    );
    // A new title leaves it as it is.
    const kept = await open();
    await h.s.activities.updateActivity(team.club.ctx, kept.match, { title: "Derbyt" });
    expect(await how(kept.askId)).toEqual([]);
    // The team is archived: it asks nobody any more.
    await admin("UPDATE groups SET archived_at = now() WHERE id = $1", [team.group]);
    expect(await how(kept.askId)).toEqual(["withdrawn"]);
  });

  it("is over when its time has passed, also before the job has come to it", async () => {
    const team = await newTeam("Tallarna");
    const match = await newMatch(team);
    const move = await ask(team, match, input([away], { links: [{ name: "Ett" }] }));
    await admin("UPDATE match_moves SET expires_at = now() - interval '1 second' WHERE id = $1", [
      move.id,
    ]);
    const askId = move.teams.find((t) => t.kind === "team")!.id;
    await refused(
      409,
      "match_move_closed",
      away.leader.id,
      "PUT",
      `/groups/${away.group}/match-moves/${askId}/answer`,
      { answers: answers(move, true, true), seenAnsweredAt: null },
    );
    const key = move.teams
      .find((t) => t.link)!
      .link!.split("/")
      .at(-1)!;
    expect((await call(null, "GET", `/public/match-moves/${key}`)).statusCode).toBe(404);
    const status = await ok<MatchMoveStatus>(team.leader.id, "GET", `/activities/${match}/move`);
    expect(status).toMatchObject({ canAsk: true, move: { state: "expired" } });
    // Asking again ends it properly.
    await ask(team, match, input([third]));
    expect((await events("match_move.ended", askId)).map((e) => e.how)).toEqual(["expired"]);
  });
});

it("gives a leader what they asked and answered, and an erasure leaves the teams", async () => {
  const team = await newTeam("Uddens");
  const match = await newMatch(team);
  const move = await ask(team, match, input([away], { words: WORDS }));
  const askId = move.teams[0]!.id;
  await answer(away, askId, { answers: answers(move, true, false) });
  const given = await h.t.db.withSystem("test", { clubId: team.club.id }, (tx) =>
    h.s.matchMoves.askedByInTx(tx, team.club.id, team.leader.id),
  );
  expect(given).toMatchObject([
    { asked: true, reason: "place", words: WORDS, proposedTimes: [at(2), at(3)] },
  ]);
  for (const person of [team.leader.id, away.leader.id]) {
    await h.t.query("retention", "SELECT privacy.erase_person($1, 'test')", [person]);
  }
  const { rows } = await admin(
    `SELECT m.asked_by_person_id, m.words_sealed, t.answered_by_person_id, t.other_group_id,
       (SELECT count(*)::int FROM match_move_answers a WHERE a.team_id = t.id) AS answers
     FROM match_moves m JOIN match_move_teams t ON t.move_id = m.id WHERE m.id = $1`,
    [move.id],
  );
  expect(rows).toEqual([
    {
      ...{ asked_by_person_id: null, words_sealed: null, answered_by_person_id: null },
      ...{ other_group_id: away.group, answers: 2 },
    },
  ]);
  const status = (
    await h.api(team.club.manager.id, "GET", `/activities/${match}/move`, { mfa: true })
  ).json<MatchMoveStatus>();
  expect(status.move).toMatchObject({ askedBy: null, teams: [{ answeredBy: null, counts: true }] });
});

it("needs a login for everything but the link", async () => {
  expect((await call(null, "GET", `/groups/${home.group}/match-moves`)).statusCode).toBe(401);
});
