// SPDX-License-Identifier: AGPL-3.0-only
// A team's matches from a calendar link (P3.43 part A, ADR 0105), through the
// API and the job, with a made-up calendar: a leader looks and says yes, the
// job follows every move once, what the leaders wrote stays, and nothing is
// taken away by a calendar that is empty or broken. The address is looked for
// everywhere it must not be.

import { cheapestCost, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { SafeFetchError } from "@laganda/server-kit/safe-fetch";
import type {
  ActivityDetail,
  ClubMatchCalendarPage,
  MatchCalendar,
  MatchCalendarList,
  MatchCalendarPreview,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import type { CalendarFetch } from "./calendar-fetch.ts";
import { MatchCalendarsService } from "./match-calendars.service.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let calendars: MatchCalendarsService;
let club: BuiltClub;
let other: BuiltClub;
let leader: BuiltPerson;
let outsider: BuiltPerson;

const TEAM = "Storängens IF F2017";
const HOST = "matcher.example.org";
const SECRET = "sdf8s7dfh3hemlig";
const address = (n: number | string = 1) => `https://${HOST}/kalender/${n}.ics?nyckel=${SECRET}`;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Noon in some days, on the minute. */
const inDays = (days: number, hour = 12) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return d;
};

interface Entry {
  uid: string;
  title: string;
  at: Date;
  place?: string;
  geo?: string;
  link?: string | null;
}
const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
const ics = (entries: readonly Entry[]) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    ...entries.flatMap((e) => [
      "BEGIN:VEVENT",
      `UID:${e.uid}@${HOST}`,
      `DTSTART:${stamp(e.at)}`,
      `DTEND:${stamp(new Date(e.at.getTime() + 1.5 * HOUR))}`,
      `SUMMARY:${e.title}`,
      "DESCRIPTION:Domare Anna Hemlig\\nF10 grupp 2",
      ...(e.place ? [`LOCATION:${e.place.replaceAll(",", "\\,")}`] : []),
      ...(e.geo ? [`GEO:${e.geo}`] : []),
      ...(e.link === null ? [] : [`URL:${e.link ?? `https://${HOST}/match/${e.uid}`}`]),
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
    "",
  ].join("\r\n");

/** What each address answers, and what was asked. */
const answers = new Map<string, () => { status?: number; body?: string; etag?: string }>();
const requests: { address: string; headers: Record<string, string> }[] = [];
const fetchIt: CalendarFetch = (url, headers) => {
  requests.push({ address: url, headers });
  const answer = answers.get(url)?.();
  if (!answer) return Promise.reject(new SafeFetchError("network"));
  return Promise.resolve({
    status: answer.status ?? 200,
    headers: answer.etag ? { etag: answer.etag } : {},
    body: Buffer.from(answer.body ?? ""),
  });
};
const serve = (entries: readonly Entry[], n: number | string = 1) =>
  answers.set(address(n), () => ({ body: ics(entries) }));

let clock = 0;
beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ENCRYPTION_MASTER_KEYS: `test:${Buffer.alloc(32, 7).toString("base64")}`,
    BLIND_INDEX_KEY: Buffer.alloc(32, 9).toString("base64"),
    ...NO_RATE_LIMITS,
  });
  calendars = app.app.get(MatchCalendarsService);
  // Never the network: the made-up calendars above. The clock can be ahead.
  Object.assign((calendars as unknown as { d: object }).d, {
    fetch: fetchIt,
    now: () => new Date(Date.now() + clock),
  });
  club = await buildClub(s);
  // At once: what a club has is remembered from the first question.
  await subscribeToFeatures(t, [club.id], ["facility_booking"]);
  other = await buildClub(s);
  outsider = await buildPerson(s);
  await s.memberships.addMember(club.ctx, outsider.id);
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});
beforeEach(async () => {
  // Another leader each time: how often one may fetch is limited.
  leader = await buildPerson(s);
  await s.memberships.addMember(club.ctx, leader.id);
  await t.query("admin", "DELETE FROM group_match_calendars");
  clock = 0;
  answers.clear();
  requests.length = 0;
});

let teams = 0;
async function team(of: BuiltClub = club): Promise<string> {
  teams += 1;
  const group = await s.groups.createGroup(of.ctx, { kind: "team", name: `F2017 ${teams}` });
  if (of === club) {
    await s.memberships.addToGroup(of.ctx, group.id, leader.id, "head_coach");
    await s.memberships.addToGroup(of.ctx, group.id, outsider.id);
  }
  return group.id;
}

async function api<T = unknown>(
  personId: string,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
): Promise<{ status: number; body: T; code: string | undefined; raw: string }> {
  const res = await app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId)}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
  const json: unknown = res.body ? res.json() : null;
  const code = (json as { detail?: string } | null)?.detail;
  return { status: res.statusCode, body: json as T, code, raw: res.body };
}

const preview = (group: string, body: object = { address: address() }) =>
  api<MatchCalendarPreview>(leader.id, "POST", `/groups/${group}/match-calendars/preview`, body);

async function connect(group: string, options: { n?: number | string; leaveOut?: string[] } = {}) {
  const seen = await preview(group, { address: address(options.n) });
  expect(seen.status, seen.raw).toBe(200);
  const res = await api<MatchCalendar>(leader.id, "POST", `/groups/${group}/match-calendars`, {
    token: seen.body.token,
    teamName: TEAM,
    leaveOut: options.leaveOut ?? [],
  });
  expect(res.status, res.raw).toBe(201);
  return res.body;
}

/** Another day: what was read is old, and every address is due. */
async function check(ahead = 4 * HOUR) {
  clock += ahead;
  await t.query(
    "admin",
    "UPDATE match_calendar_sources SET next_fetch_at = now() - interval '1 day'",
  );
  return calendars.checkDue();
}

const activity = async (id: string) =>
  (await api<ActivityDetail>(leader.id, "GET", `/activities/${id}`)).body;
const matchesOf = async (group: string) =>
  (
    await t.query<{ id: string; title: string; status: string; starts_at: Date }>(
      "admin",
      `SELECT a.id, a.title, a.status, a.starts_at FROM activities a
       JOIN activity_groups g ON g.activity_id = a.id WHERE g.group_id = $1 ORDER BY a.starts_at`,
      [group],
    )
  ).rows;
const events = async (type: string, id: string) =>
  (
    await t.query<{ payload: Record<string, unknown> }>(
      "admin",
      `SELECT payload FROM outbox.events WHERE type = $1
         AND ($2 IN (payload->>'calendarId', payload->>'activityId')) ORDER BY id`,
      [type, id],
    )
  ).rows.map((r) => r.payload);

const three = (): Entry[] => [
  { uid: "a", title: `${TEAM} - Bergsjö VK`, at: inDays(10), place: "Bana A, Storängshallen" },
  { uid: "b", title: `Kärra VK - ${TEAM}`, at: inDays(17), place: "Kärrahallen" },
  { uid: "c", title: `${TEAM} - Kungälvs VBK`, at: inDays(24), geo: "57.7012;11.9736" },
];

describe("looking at a calendar", () => {
  it("shows its matches, guesses the team's name and stores nothing", async () => {
    const group = await team();
    serve([
      ...three(),
      { uid: "old", title: `${TEAM} - Bergsjö VK`, at: inDays(-7) },
      { uid: "x", title: "Avslutning", at: inDays(30) },
      { uid: "y", title: "Bergsjö VK - Kärra VK", at: inDays(30) },
    ]);
    const before = await t.query("admin", "SELECT count(*) FROM match_calendar_sources");
    const { status, body, raw } = await preview(group);
    expect(status, raw).toBe(200);
    expect(body).toMatchObject({ host: HOST, name: HOST, teamName: TEAM });
    expect(body.matches.map((m) => [m.home, m.away, m.homeAway, m.existing])).toEqual([
      [TEAM, "Bergsjö VK", "home", null],
      ["Kärra VK", TEAM, "away", null],
      [TEAM, "Kungälvs VBK", "home", null],
    ]);
    expect(body.left.map((l) => l.reason).sort()).toEqual(["no_teams", "other_team", "played"]);
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain("Anna Hemlig");
    const after = await t.query("admin", "SELECT count(*) FROM match_calendar_sources");
    expect(after.rows).toEqual(before.rows);
    expect(await matchesOf(group)).toEqual([]);
  });

  it("knows the club's places by name, by a part of it and by the point", async () => {
    const group = await team();
    for (const place of [
      { name: "Storängshallen" },
      { name: "Sporthallen", latitude: 57.7013, longitude: 11.9737 },
    ]) {
      await s.activities.createLocation(club.ctx, place);
    }
    serve(three());
    expect((await preview(group)).body.matches.map((m) => m.locationName)).toEqual([
      "Storängshallen",
      null,
      "Sporthallen",
    ]);
  });

  it("asks when no name is in more matches than the others, and takes another name", async () => {
    const group = await team();
    serve([{ uid: "a", title: "A-laget - B-laget", at: inDays(10) }]);
    const first = await preview(group);
    expect(first.body).toMatchObject({ teamName: null, teamNames: ["A-laget", "B-laget"] });
    const second = await preview(group, { token: first.body.token, teamName: "B-laget" });
    expect(second.body.matches[0]).toMatchObject({ homeAway: "away" });
    // The same calendar, a moment later: not asked for again.
    expect(requests).toHaveLength(1);
  });

  it("refuses addresses that are none, not https, private, broken or too large", async () => {
    const group = await team();
    const of = async (given: string) => (await preview(group, { address: given })).code;
    expect(await of("inte en adress")).toBe("match_calendar_invalid");
    expect(await of("https://user:pass@matcher.example.org/1.ics")).toBe("match_calendar_invalid");
    expect(await of("http://matcher.example.org/1.ics")).toBe("match_calendar_not_https");
    expect(await of("https://matcher.example.org:8443/1.ics")).toBe("match_calendar_invalid");
    expect(requests).toEqual([]);
    for (const [error, code] of [
      ["private_address", "match_calendar_not_public"],
      ["not_https", "match_calendar_not_https"],
      ["too_large", "match_calendar_too_large"],
      ["timeout", "match_calendar_unreachable"],
    ] as const) {
      answers.set(address(error), () => {
        throw new SafeFetchError(error);
      });
      expect(await of(address(error))).toBe(code);
    }
    answers.set(address("login"), () => ({ body: "<!doctype html><title>Logga in</title>" }));
    expect(await of(address("login"))).toBe("match_calendar_not_a_calendar");
    answers.set(address("404"), () => ({ status: 404 }));
    expect(await of(address("404"))).toBe("match_calendar_unreachable");
    // A calendar program's own way to write it.
    serve(three());
    const res = await preview(group, { address: ` ${address().replace("https", "webcal")} ` });
    expect(res.body.matches).toHaveLength(3);
  });

  it("gives a token that is only that leader's, for that team, for half an hour", async () => {
    const [group, another] = [await team(), await team()];
    serve(three());
    const { token } = (await preview(group)).body;
    const use = async (who: string, where: string) =>
      (await api(who, "POST", `/groups/${where}/match-calendars`, { token, teamName: TEAM })).code;
    expect(await use(leader.id, another)).toBe("match_calendar_expired");
    expect(await use(club.manager.id, group)).toBe("match_calendar_expired");
    clock = 31 * 60_000;
    expect(await use(leader.id, group)).toBe("match_calendar_expired");
  });
});

describe("which groups are offered it", () => {
  const profile = (group: string, key: string) =>
    api(club.manager.id, "PUT", `/groups/${group}/profile`, { profile: { key } });
  const list = async (group: string) =>
    (await api<MatchCalendarList>(leader.id, "GET", `/groups/${group}/match-calendars`)).body;

  it("those that play matches; a choir and a board are refused, also with a token", async () => {
    const group = await team();
    serve(three());
    expect((await list(group)).offered).toBe(true);
    const { token } = (await preview(group)).body;
    for (const key of ["choir", "scout_troop", "general"]) {
      expect((await profile(group, key)).status).toBe(200);
      expect(await list(group)).toMatchObject({ items: [], offered: false });
      const looked = await preview(group);
      expect([looked.status, looked.code]).toEqual([409, "not_for_group_kind"]);
      const said = await api(leader.id, "POST", `/groups/${group}/match-calendars`, {
        token,
        teamName: TEAM,
      });
      expect([said.status, said.code]).toEqual([409, "not_for_group_kind"]);
    }
    expect(await matchesOf(group)).toEqual([]);
    expect((await profile(group, "handball")).status).toBe(200);
    expect((await preview(group)).status).toBe(200);
  });

  it("not where the club has turned matches off; one with a link keeps it, and can change it", async () => {
    const group = await team();
    serve(three());
    const calendar = await connect(group);
    await profile(group, "choir");
    const kept = await list(group);
    expect(kept.items.map((c) => c.id)).toEqual([calendar.id]);
    expect(kept.offered).toBe(true);
    const path = `/groups/${group}/match-calendars/${calendar.id}`;
    const entry = kept.items[0]!.entries[0]!;
    const out = await api(leader.id, "POST", `${path}/entries/${entry.id}/decision`, {
      action: "leave_out",
    });
    expect(out.status, out.raw).toBe(200);
    // The new season's link in, then the old one away.
    serve(three().slice(2), 2);
    const next = await connect(group, { n: 2 });
    expect((await api(leader.id, "DELETE", `${path}?matches=remove`)).status).toBe(204);
    const last = `/groups/${group}/match-calendars/${next.id}?matches=remove`;
    expect((await api(leader.id, "DELETE", last)).status).toBe(204);
    // Without a link it is as any other choir.
    expect((await list(group)).offered).toBe(false);
    expect((await preview(group)).code).toBe("not_for_group_kind");
  });
});

describe("saying yes", () => {
  it("makes the matches the team's, links the one that was there and leaves out the chosen", async () => {
    const group = await team();
    const own = await s.activities.createActivity(leader.as(club.id) as never, group, {
      kind: "match",
      title: "Bergsjö hemma",
      notes: "Ta med fika",
      startsAt: inDays(10, 9).toISOString(),
      endsAt: inDays(10, 10).toISOString(),
      meetAt: inDays(10, 8).toISOString(),
    });
    serve(three());
    const seen = (await preview(group)).body;
    expect(seen.matches[0]!.existing).toMatchObject({ id: own.activity.id });
    const calendar = await connect(group, { leaveOut: [seen.matches[2]!.key] });
    expect(calendar.entries.map((e) => [e.state, e.home])).toEqual([
      ["linked", TEAM],
      ["linked", "Kärra VK"],
      ["left_out", TEAM],
    ]);
    const rows = await matchesOf(group);
    expect(rows.map((r) => r.title)).toEqual(["Bergsjö hemma", `Kärra VK – ${TEAM}`]);
    // The calendar's time; the gathering an hour before, as the leader had it.
    expect(await activity(own.activity.id)).toMatchObject({
      startsAt: inDays(10).toISOString(),
      meetAt: inDays(10, 11).toISOString(),
      notes: "Ta med fika",
      opponent: "Bergsjö VK",
      homeAway: "home",
    });
    expect(await activity(rows[1]!.id)).toMatchObject({
      kind: "match",
      homeAway: "away",
      opponent: "Kärra VK",
      locationText: "Kärrahallen",
      matchCalendar: { name: HOST, link: `https://${HOST}/match/b`, place: true },
    });
    // Once more is refused, and makes nothing.
    const again = await api(leader.id, "POST", `/groups/${group}/match-calendars`, {
      token: seen.token,
      teamName: TEAM,
    });
    expect(again.code).toBe("match_calendar_exists");
    expect(await matchesOf(group)).toHaveLength(2);
  });

  it("leaves a temporary group's match alone: no team's calendar decides about it", async () => {
    const group = await team();
    const occasion = await api<{ groupId: string }>(
      leader.id,
      "POST",
      `/clubs/${club.id}/occasions`,
      { name: "Cupen", lastDay: inDays(20).toISOString().slice(0, 10), groupIds: [group] },
    );
    expect(occasion.status, occasion.raw).toBe(201);
    const cup = await api<{ id: string }>(
      leader.id,
      "POST",
      `/groups/${occasion.body.groupId}/activities`,
      {
        kind: "match",
        title: "Bergsjö på cupen",
        startsAt: inDays(10, 9).toISOString(),
        endsAt: inDays(10, 10).toISOString(),
      },
    );
    expect(cup.status, cup.raw).toBe(201);
    serve(three());
    expect((await preview(group)).body.matches.map((m) => m.existing)).toEqual([null, null, null]);
  });

  it("does not take a match in twice from two links, and refuses another team's name", async () => {
    const group = await team();
    serve(three(), "serie");
    serve([three()[0]!, { uid: "cup", title: `${TEAM} - Cuplaget`, at: inDays(40) }], "cup");
    await connect(group, { n: "serie" });
    const seen = (await preview(group, { address: address("cup") })).body;
    expect(seen.matches.map((m) => m.away)).toEqual(["Cuplaget"]);
    expect(seen.left.map((l) => l.reason)).toEqual(["already"]);
    const wrong = await api(leader.id, "POST", `/groups/${group}/match-calendars`, {
      token: seen.token,
      teamName: "Ett annat lag",
    });
    expect(wrong.code).toBe("match_calendar_empty");
    await connect(group, { n: "cup" });
    expect(await matchesOf(group)).toHaveLength(4);
  });
});

describe("following the calendar", () => {
  it("moves a match once, also when two checks run at once, and tells the leaders once", async () => {
    const group = await team();
    serve(three());
    const calendar = await connect(group);
    const id = calendar.entries[0]!.activityId!;
    const manager = club.manager.id;
    await api(leader.id, "PATCH", `/activities/${id}`, {
      notes: "Ta med vattenflaska",
      title: "Årets match",
      meetAt: inDays(10, 11).toISOString(),
    });
    const before = await activity(id);

    const moved = three();
    moved[0]!.at = inDays(11, 14);
    serve(moved);
    clock += 4 * HOUR;
    await t.query(
      "admin",
      "UPDATE match_calendar_sources SET next_fetch_at = now() - interval '1 day'",
    );
    await Promise.all([calendars.checkDue(), calendars.checkDue()]);
    await check();

    const after = await activity(id);
    expect(after).toMatchObject({
      title: "Årets match",
      notes: "Ta med vattenflaska",
      startsAt: inDays(11, 14).toISOString(),
      meetAt: inDays(11, 13).toISOString(),
      sequence: before.sequence + 1,
    });
    // As when a leader moves it: the event that tells the participants, once more.
    const updated = (await events("activity.changed", id)).filter((e) => e.change === "updated");
    expect(updated).toHaveLength(2);
    expect(await events("match_calendar.changed", calendar.id)).toEqual([
      {
        clubId: club.id,
        calendarId: calendar.id,
        addedIds: [],
        changedIds: [id],
        byPersonId: null,
      },
    ]);
    // Nobody did it: the calendar's job, in the audit log and the history.
    const { rows: log } = await t.query<{ actor_kind: string; actor_person_id: string | null }>(
      "admin",
      `SELECT actor_kind, actor_person_id FROM audit.events
       WHERE resource_id = $1 AND action = 'activity.updated' ORDER BY id DESC LIMIT 1`,
      [id],
    );
    expect(log).toEqual([{ actor_kind: "system_job", actor_person_id: null }]);
    const list = (await api<MatchCalendarList>(manager, "GET", `/groups/${group}/match-calendars`))
      .body;
    expect(list.items[0]!.entries.find((e) => e.id === calendar.entries[0]!.id)!.moved).toEqual({
      at: expect.any(String) as string,
      fromStartsAt: inDays(10).toISOString(),
      fromPlace: null,
    });

    // And back again.
    serve(three());
    await check();
    expect(await activity(id)).toMatchObject({
      startsAt: inDays(10).toISOString(),
      meetAt: inDays(10, 11).toISOString(),
    });
    expect(await matchesOf(group)).toHaveLength(3);
  });

  it("keeps the answers, the cars and the booked place as when a leader moves a match", async () => {
    const hall = await s.activities.createLocation(club.ctx, { name: `Matchhallen ${teams}` });
    const setup = await api(
      club.manager.id,
      "PUT",
      `/clubs/${club.id}/locations/${hall.id}/booking-setup`,
      {
        active: true,
        unitCount: 1,
        slotMinutes: 30,
        maxDaysAhead: 800,
        minHoursBefore: 0,
        bufferMinutes: 0,
        freeCancelDays: 7,
        directFor: "groups",
        directWeekdays: [1, 2, 3, 4, 5, 6, 7],
        membersMayRent: false,
        spaces: [{ name: "Hela hallen", units: [1] }],
        hours: {
          weekly: [1, 2, 3, 4, 5, 6, 7].map((d) => ({
            weekday: d,
            opens: "07:00",
            closes: "22:00",
          })),
          dates: [],
        },
      },
    );
    expect(setup.status, setup.raw).toBe(200);
    const group = await team();
    const at = (d: Date): Entry[] => [{ ...three()[0]!, place: hall.name, at: d }, three()[1]!];
    serve(at(inDays(10)));
    const id = (await connect(group)).entries[0]!.activityId!;
    const booked = async () =>
      (
        await t.query<{ starts_at: Date }>(
          "admin",
          `SELECT starts_at FROM bookings WHERE activity_id = $1 AND status = 'confirmed'`,
          [id],
        )
      ).rows.map((r) => r.starts_at.toISOString());
    expect(await booked()).toEqual([inDays(10).toISOString()]);
    await t.query(
      "admin",
      `INSERT INTO activity_responses (club_id, activity_id, person_id, status, responded_by_person_id)
       VALUES ($1, $2, $3, 'attending', $3)`,
      [club.id, id, outsider.id],
    );
    await t.query(
      "admin",
      `INSERT INTO carpool_offers (club_id, activity_id, driver_person_id, direction, seats)
       VALUES ($1, $2, $3, 'out', 3)`,
      [club.id, id, leader.id],
    );
    serve(at(inDays(11, 14)));
    await check();
    expect(await booked()).toEqual([inDays(11, 14).toISOString()]);
    for (const table of ["activity_responses", "carpool_offers"]) {
      const { rows } = await t.query("admin", `SELECT 1 FROM ${table} WHERE activity_id = $1`, [
        id,
      ]);
      expect(rows, table).toHaveLength(1);
    }
  });

  it("makes nothing twice, and knows an entry with a new identity by its page", async () => {
    const group = await team();
    serve(three());
    const calendar = await connect(group);
    expect(await check()).toMatchObject({ added: 0, changed: 0 });
    serve(
      three().map((e) => ({ ...e, link: `https://${HOST}/match/${e.uid}`, uid: `ny-${e.uid}` })),
    );
    expect(await check()).toMatchObject({ added: 0, changed: 0 });
    expect(await matchesOf(group)).toHaveLength(3);
    expect(await events("match_calendar.asked", calendar.id)).toEqual([]);
  });

  it("fetches an address once for all its teams, conditionally, and tells no team of another", async () => {
    const [one, two] = [await team(), await team(other)];
    answers.set(address("delad"), () => ({ body: ics(three()), etag: '"v1"' }));
    await connect(one, { n: "delad" });
    const seen = await api<MatchCalendarPreview>(
      other.manager.id,
      "POST",
      `/groups/${two}/match-calendars/preview`,
      { address: address("delad") },
    );
    expect(seen.body.left).toEqual([]);
    expect(seen.body.matches).toHaveLength(3);
    await api(other.manager.id, "POST", `/groups/${two}/match-calendars`, {
      token: seen.body.token,
      teamName: TEAM,
    });
    requests.length = 0;
    await check();
    answers.set(address("delad"), () => ({ status: 304 }));
    await check();
    expect(
      requests.filter((r) => r.address === address("delad")).map((r) => r.headers["if-none-match"]),
    ).toEqual([undefined, '"v1"']);
    expect(await matchesOf(one)).toHaveLength(3);
    expect(await matchesOf(two)).toHaveLength(3);
  });

  it("takes in a new match by itself, and asks when the team has one that day", async () => {
    const group = await team();
    serve(three());
    const calendar = await connect(group);
    const own = await s.activities.createActivity(leader.as(club.id) as never, group, {
      kind: "match",
      title: "Träningsmatch",
      startsAt: inDays(31, 8).toISOString(),
      endsAt: inDays(31, 9).toISOString(),
    });
    serve([
      ...three(),
      { uid: "d", title: `${TEAM} - Bergsjö VK`, at: inDays(31) },
      { uid: "e", title: `${TEAM} - Bergsjö VK`, at: inDays(38) },
    ]);
    expect(await check()).toMatchObject({ added: 1 });
    const { entries } = (
      await api<MatchCalendarList>(leader.id, "GET", `/groups/${group}/match-calendars`)
    ).body.items[0]!;
    const waiting = entries.find((e) => e.state === "waiting")!;
    expect(waiting).toMatchObject({ waitingFor: "same_day", existing: { id: own.activity.id } });
    expect(await events("match_calendar.asked", calendar.id)).toHaveLength(1);
    const linked = await api<MatchCalendar>(
      leader.id,
      "POST",
      `/groups/${group}/match-calendars/${calendar.id}/entries/${waiting.id}/decision`,
      { action: "link", activityId: own.activity.id },
    );
    expect(linked.status, linked.raw).toBe(200);
    expect(await activity(own.activity.id)).toMatchObject({
      title: "Träningsmatch",
      startsAt: inDays(31).toISOString(),
      opponent: "Bergsjö VK",
    });
    expect(await matchesOf(group)).toHaveLength(5);
  });

  it("never cancels a match that is gone: the leaders are asked, once", async () => {
    const group = await team();
    serve(three());
    const calendar = await connect(group);
    const gone = calendar.entries[1]!;
    serve(three().filter((e) => e.uid !== "b"));
    await check();
    await check();
    expect(await activity(gone.activityId!)).toMatchObject({ status: "scheduled" });
    expect(await events("match_calendar.asked", calendar.id)).toEqual([
      { clubId: club.id, calendarId: calendar.id, entryIds: [gone.id], byPersonId: null },
    ]);
    const decide = (action: string) =>
      api<MatchCalendar>(
        leader.id,
        "POST",
        `/groups/${group}/match-calendars/${calendar.id}/entries/${gone.id}/decision`,
        { action },
      );
    expect((await decide("keep")).body.entries.find((e) => e.id === gone.id)!.missing).toBe(false);
    // Back with a new time: it moves.
    serve(three().map((e) => (e.uid === "b" ? { ...e, at: inDays(18) } : e)));
    await check();
    expect(await activity(gone.activityId!)).toMatchObject({
      startsAt: inDays(18).toISOString(),
    });
    expect((await decide("cancel")).code).toBe("match_calendar_entry_changed");
    serve(three().filter((e) => e.uid !== "b"));
    await check();
    expect((await decide("cancel")).status).toBe(200);
    expect(await activity(gone.activityId!)).toMatchObject({ status: "cancelled" });
    // Cancelled stays cancelled when the calendar has it again.
    serve(three());
    await check();
    expect(await activity(gone.activityId!)).toMatchObject({ status: "cancelled" });
  });

  it("takes nothing away for an empty or broken calendar; the leaders hear after two days", async () => {
    const group = await team();
    serve(three());
    const calendar = await connect(group);
    for (const body of [ics([]), "BEGIN:VCALENDAR\r\nBEGIN:VEVENT", ics([]), "<html></html>"]) {
      answers.set(address(), () => ({ body }));
      await check();
    }
    expect(await events("match_calendar.failing", calendar.id)).toEqual([]);
    await check(2 * DAY);
    await check();
    expect(await events("match_calendar.failing", calendar.id)).toHaveLength(1);
    expect(await events("match_calendar.changed", calendar.id)).toEqual([]);
    expect(await events("match_calendar.asked", calendar.id)).toEqual([]);
    expect(await matchesOf(group)).toHaveLength(3);
    const list = () => api<MatchCalendarList>(leader.id, "GET", `/groups/${group}/match-calendars`);
    expect((await list()).body.items[0]!.failingSince).not.toBeNull();
    serve(three());
    await check();
    expect((await list()).body.items[0]!.failingSince).toBeNull();
  });

  it("leaves a match that has begun alone, and asks if the calendar gives it a new time", async () => {
    const group = await team();
    serve([
      ...three(),
      { uid: "d", title: `${TEAM} - Bergsjö VK`, at: new Date(Date.now() + HOUR) },
    ]);
    const calendar = await connect(group);
    const soon = calendar.entries.find(
      (e) => e.home === TEAM && Date.parse(e.startsAt) < Date.now() + DAY,
    )!;
    // The activities have the real clock: this one began an hour ago.
    await t.query(
      "admin",
      `UPDATE activities SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour'
       WHERE id = $1`,
      [soon.activityId],
    );
    serve([...three(), { uid: "d", title: `${TEAM} - Bergsjö VK`, at: inDays(3) }]);
    const played = await activity(soon.activityId!);
    await check(0);
    expect(await activity(soon.activityId!)).toMatchObject({ startsAt: played.startsAt });
    const waiting = (
      await api<MatchCalendarList>(leader.id, "GET", `/groups/${group}/match-calendars`)
    ).body.items[0]!.entries.find((e) => e.id === soon.id);
    expect(waiting).toMatchObject({ state: "waiting", waitingFor: "begun", activityId: null });
  });

  it("is looked at every three hours, and every hour from the day before a match", async () => {
    const next = async (n: string) => {
      const { rows } = await t.query<{ next_fetch_at: Date; last_fetched_at: Date }>(
        "admin",
        `SELECT s.next_fetch_at, s.last_fetched_at FROM match_calendar_sources s
         JOIN group_match_calendars c ON c.source_id = s.id WHERE c.id = $1`,
        [n],
      );
      return (rows[0]!.next_fetch_at.getTime() - rows[0]!.last_fetched_at.getTime()) / HOUR;
    };
    serve(three(), "langt");
    serve([{ uid: "z", title: `${TEAM} - Bergsjö VK`, at: inDays(1) }, three()[1]!], "snart");
    const far = await connect(await team(), { n: "langt" });
    const near = await connect(await team(), { n: "snart" });
    await check(0);
    expect(await next(far.id)).toBe(3);
    expect(await next(near.id)).toBe(1);
  });

  it("keeps the time of day where the club is when a match moves over the change to winter time", async () => {
    const group = await team();
    // The last Sunday in October next year; the calendar has local times.
    const year = new Date().getUTCFullYear() + 1;
    const sunday = new Date(Date.UTC(year, 9, 31));
    sunday.setUTCDate(31 - sunday.getUTCDay());
    const local = (days: number) => {
      const d = new Date(sunday.getTime() + days * DAY).toISOString().slice(0, 10);
      const day = d.replaceAll("-", "");
      return ics([{ uid: "m1", title: `${TEAM} - Norrby VK`, at: inDays(5) }])
        .replace(/DTSTART:.*/, `DTSTART;TZID=Europe/Stockholm:${day}T140000`)
        .replace(/DTEND:.*/, `DTEND;TZID=Europe/Stockholm:${day}T153000`);
    };
    answers.set(address(), () => ({ body: local(-1) }));
    await connect(group);
    const [before] = await matchesOf(group);
    expect(before!.starts_at.toISOString().slice(11, 16)).toBe("12:00");
    answers.set(address(), () => ({ body: local(0) }));
    expect(await check()).toMatchObject({ changed: 1 });
    const [after] = await matchesOf(group);
    expect(after!.starts_at.toISOString().slice(11, 16)).toBe("13:00");
    expect(after!.starts_at.getTime() - before!.starts_at.getTime()).toBe(DAY + HOUR);
    // And back again.
    answers.set(address(), () => ({ body: local(-1) }));
    expect(await check()).toMatchObject({ changed: 1 });
    expect((await matchesOf(group))[0]!.starts_at).toEqual(before!.starts_at);
  });

  it("is read at once when a leader asks, at most every five minutes", async () => {
    const group = await team();
    serve(three());
    const calendar = await connect(group);
    const ask = () =>
      api<MatchCalendar>(
        leader.id,
        "POST",
        `/groups/${group}/match-calendars/${calendar.id}/check`,
      );
    serve(three().map((e) => (e.uid === "a" ? { ...e, at: inDays(12) } : e)));
    clock = 60_000;
    expect((await ask()).body.entries[0]!.startsAt).toBe(inDays(12).toISOString());
    expect(await events("match_calendar.changed", calendar.id)).toMatchObject([
      { byPersonId: leader.id },
    ]);
    const soon = await ask();
    expect([soon.status, soon.code]).toEqual([429, "match_calendar_asked_recently"]);
    clock += 6 * 60_000;
    answers.set(address(), () => ({ status: 500 }));
    expect((await ask()).code).toBe("match_calendar_unreachable");
  });
});

describe("what the calendar decides", () => {
  it("cannot be changed here, also by an app that sends the whole form; the rest can", async () => {
    const group = await team();
    serve(three());
    const calendar = await connect(group);
    const entry = calendar.entries[1]!;
    const id = entry.activityId!;
    const patch = (body: object) => api(leader.id, "PATCH", `/activities/${id}`, body);
    for (const body of [
      { startsAt: inDays(17, 11).toISOString() },
      { opponent: "Någon annan" },
      { homeAway: "home" },
      { locationText: "Hemma" },
      { kind: "training" },
    ]) {
      const res = await patch(body);
      expect([res.status, res.code], JSON.stringify(body)).toEqual([409, "match_from_calendar"]);
    }
    const now = await activity(id);
    const whole = await patch({
      kind: now.kind,
      title: "Borta mot Kärra",
      startsAt: now.startsAt,
      endsAt: now.endsAt,
      locationId: null,
      locationText: now.locationText,
      opponent: now.opponent,
      homeAway: now.homeAway,
      notes: "Samåkning",
    });
    expect(whole.status, whole.raw).toBe(200);
    // Without its link everything is the team's, and it is not taken in again.
    await api(
      leader.id,
      "POST",
      `/groups/${group}/match-calendars/${calendar.id}/entries/${entry.id}/decision`,
      { action: "leave_out" },
    );
    expect((await patch({ startsAt: inDays(17, 11).toISOString() })).status).toBe(200);
    expect((await activity(id)).matchCalendar).toBeUndefined();
    await check();
    expect(await matchesOf(group)).toHaveLength(3);
    // A deleted one stays out too.
    const first = calendar.entries[0]!.activityId!;
    expect((await api(leader.id, "DELETE", `/activities/${first}`)).status).toBe(204);
    await check();
    expect(await matchesOf(group)).toHaveLength(2);
  });

  it("goes with the link, or stays, as the leader says", async () => {
    const group = await team();
    serve(three());
    const kept = await connect(group);
    const url = (id: string) => `/groups/${group}/match-calendars/${id}`;
    expect((await api(leader.id, "DELETE", `${url(kept.id)}?matches=keep`)).status).toBe(204);
    expect(await matchesOf(group)).toHaveLength(3);
    // The same link again: they are recognised.
    const again = await connect(group);
    expect(again.entries.map((e) => e.activityId)).toEqual(kept.entries.map((e) => e.activityId));
    const answered = again.entries[2]!.activityId!;
    await t.query(
      "admin",
      `INSERT INTO activity_responses (club_id, activity_id, person_id, status, responded_by_person_id)
       VALUES ($1, $2, $3, 'attending', $3)`,
      [club.id, answered, outsider.id],
    );
    expect((await api(leader.id, "DELETE", `${url(again.id)}?matches=remove`)).status).toBe(204);
    expect((await matchesOf(group)).map((m) => [m.id, m.status])).toEqual([
      [answered, "cancelled"],
    ]);
    const { rows } = await t.query(
      "admin",
      "SELECT 1 FROM match_calendar_sources WHERE followers = 0",
    );
    expect(rows).toEqual([]);
  });
});

describe("who may, and what is kept secret", () => {
  it("lets those who plan the activities in, and nobody else", async () => {
    const group = await team();
    serve(three());
    const calendar = await connect(group);
    const base = `/groups/${group}/match-calendars`;
    for (const [who, status] of [
      [outsider.id, 403],
      [other.manager.id, 404],
    ] as const) {
      expect((await api(who, "GET", base)).status).toBe(status);
      expect((await api(who, "POST", `${base}/preview`, { address: address() })).status).toBe(
        status,
      );
      expect((await api(who, "POST", `${base}/${calendar.id}/check`)).status).toBe(status);
      expect((await api(who, "DELETE", `${base}/${calendar.id}?matches=remove`)).status).toBe(
        status,
      );
    }
    // Another team's link by way of one's own team.
    const mine = await team();
    expect(
      (
        await api(
          leader.id,
          "DELETE",
          `/groups/${mine}/match-calendars/${calendar.id}?matches=keep`,
        )
      ).status,
    ).toBe(404);
    const list = await api<ClubMatchCalendarPage>(
      club.manager.id,
      "GET",
      `/clubs/${club.id}/match-calendars?limit=100`,
    );
    expect(list.body.items.find((c) => c.id === calendar.id)).toMatchObject({
      groupId: group,
      coming: 3,
    });
    expect((await api(leader.id, "GET", `/clubs/${club.id}/match-calendars`)).status).toBe(403);
  });

  it("has the address in no answer, log, audit event, history or outbox, and sealed in the table", async () => {
    const group = await team();
    serve(three());
    const calendar = await connect(group);
    await check();
    answers.set(address(), () => ({ status: 500 }));
    await check();
    const answersOf = [
      await api(leader.id, "GET", `/groups/${group}/match-calendars`),
      await api(club.manager.id, "GET", `/clubs/${club.id}/match-calendars`),
      await api(leader.id, "GET", `/activities/${calendar.entries[0]!.activityId}`),
      await api(club.manager.id, "GET", `/clubs/${club.id}/audit-events`),
      await api(club.manager.id, "GET", `/clubs/${club.id}/history`),
    ];
    for (const a of answersOf) expect(a.raw).not.toContain(SECRET);
    expect(app.rawLogs()).not.toContain(SECRET);
    expect(app.rawLogs()).not.toContain("/kalender/");
    for (const table of [
      "audit.events",
      "history.record_changes",
      "outbox.events",
      "public.match_calendar_sources",
      "public.group_match_calendars",
      "public.match_calendar_entries",
      "public.activities",
    ]) {
      const { rows } = await t.query<{ n: number }>(
        "admin",
        `SELECT count(*)::int AS n FROM ${table} x WHERE x::text LIKE '%' || $1 || '%'
           OR x::text LIKE '%Anna Hemlig%'`,
        [SECRET],
      );
      expect(rows[0]!.n, table).toBe(0);
    }
  });
});

it("the job reads what is due by its index, however many clubs and links there are", async () => {
  await t.query("admin", "CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
  const group = await team();
  serve([{ uid: "m1", title: `${TEAM} - Norrby VK`, at: inDays(20) }]);
  await connect(group);
  const settle = () =>
    t.query(
      "admin",
      "VACUUM (ANALYZE) match_calendar_sources, group_match_calendars, match_calendar_entries",
    );
  const quiet = () =>
    t.query("admin", "UPDATE match_calendar_sources SET next_fetch_at = now() + interval '1 day'");
  const costs = async () => {
    await quiet();
    await settle();
    const idle = await cheapestCost(t, "match_calendars:check", async () => {
      expect((await calendars.checkDue()).sources).toBe(0);
    });
    // One address due, in which nothing is new.
    const due = async () => {
      await t.query(
        "admin",
        `UPDATE match_calendar_sources SET next_fetch_at = now() - interval '1 day'
         WHERE id = (SELECT source_id FROM group_match_calendars WHERE group_id = $1)`,
        [group],
      );
    };
    const one = await cheapestCost(
      t,
      "match_calendars:check",
      async () => {
        expect(await calendars.checkDue()).toMatchObject({ sources: 1, changed: 0, failed: 0 });
      },
      due,
    );
    return { idle, one };
  };
  const few = await costs();
  await t.query(
    "admin",
    `WITH s AS (INSERT INTO match_calendar_sources (address_sealed, address_hash, next_fetch_at)
       SELECT 'x', 'noise-' || n, now() + interval '1 day' FROM generate_series(1, 2000) n
       RETURNING id),
     c AS (INSERT INTO group_match_calendars (club_id, group_id, source_id, host, team_name,
         created_by_person_id)
       SELECT $1, $2, id, 'noise.example.org', 'Noise', $3 FROM s RETURNING club_id, id)
     INSERT INTO match_calendar_entries (club_id, calendar_id, uid_hash, state, home, away,
       starts_at, ends_at)
     SELECT club_id, id, repeat(md5(n::text), 2), 'left_out', 'Noise', 'Other',
       now() + interval '3 days', now() + interval '3 days 1 hour'
     FROM c, generate_series(1, 5) n`,
    [other.id, await team(other), outsider.id],
  );
  const many = await costs();
  expect(many.idle.statements).toBeLessThanOrEqual(2);
  expect(many.idle.pages, `${few.idle.pages} → ${many.idle.pages}`).toBeLessThanOrEqual(10);
  // The indexes' own depth and no more: 2,000 links and 8,000 cost the same.
  expect(many.one.statements).toBe(few.one.statements);
  expect(many.one.pages, `${few.one.pages} → ${many.one.pages}`).toBeLessThanOrEqual(
    few.one.pages + 40,
  );
}, 90_000);
