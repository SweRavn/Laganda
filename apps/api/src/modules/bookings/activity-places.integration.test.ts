// SPDX-License-Identifier: AGPL-3.0-only
// Activities, series and programmes book their place (P3.15 part C, ADR
// 0079) through the API: an activity can always be saved, what became of its
// place, moving and cancelling, series over daylight-saving time, the daily
// extension, "this and following", decisions with a time that is kept, races,
// a place that is turned on, and clubs without the feature.

import { sql } from "@laganda/db";
import {
  type Activity,
  addDays,
  type BookingCheck,
  type BookingPlaceList,
  type BookingRequest,
  type BookingRequestPage,
  type BookingSetup,
  type BookingSetupResult,
  isoWeekday,
  localDate,
  localTime,
  type ProgrammeDetail,
  type ProgrammeTemplate,
  type Series,
  type SeriesChangeResult,
  uuidv7,
} from "@laganda/shared";
import { beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import {
  type ApiResponse,
  type ConcurrencyTest,
  type Method,
  useConcurrencyTest,
} from "../../testing/concurrency.ts";

const ZONE = "Europe/Stockholm";
const today = localDate(new Date(), ZONE);
const weekday = (weeks: number, iso: number) => addDays(today, iso - isoWeekday(today) + weeks * 7);

const SETUP = {
  active: true,
  unitCount: 2,
  slotMinutes: 30,
  maxDaysAhead: 800,
  minHoursBefore: 0,
  bufferMinutes: 0,
  freeCancelDays: 7,
  directFor: "groups",
  directWeekdays: [1, 2, 3, 4, 5, 6],
  membersMayRent: true,
  spaces: [
    { name: "Hela hallen", units: [1, 2] },
    { name: "Halva A", units: [1] },
    { name: "Halva B", units: [2] },
  ],
  hours: {
    weekly: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ weekday: d, opens: "07:00", closes: "22:00" })),
    dates: [],
  },
};

interface World {
  club: BuiltClub;
  teamId: string;
  seniorsId: string;
  coach: BuiltPerson;
  seniorCoach: BuiltPerson;
  member: BuiltPerson;
  hallId: string;
  lawnId: string;
}

async function build(h: ConcurrencyTest, features: string[]): Promise<World> {
  const { s } = h;
  const club = await buildClub(s);
  if (features.length > 0) await subscribeToFeatures(h.t, [club.id], features);
  const teamId = (await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" })).id;
  const seniorsId = (await s.groups.createGroup(club.ctx, { name: "Herr senior", kind: "team" }))
    .id;
  const coach = await buildPerson(s);
  const seniorCoach = await buildPerson(s);
  const member = await buildPerson(s);
  for (const p of [coach, seniorCoach, member]) await s.memberships.addMember(club.ctx, p.id);
  await s.memberships.addToGroup(club.ctx, teamId, coach.id, "head_coach");
  await s.memberships.addToGroup(club.ctx, teamId, member.id);
  await s.memberships.addToGroup(club.ctx, seniorsId, seniorCoach.id, "head_coach");
  const hallId = (await s.activities.createLocation(club.ctx, { name: "Hallen" })).id;
  const lawnId = (await s.activities.createLocation(club.ctx, { name: "Gräsplanen" })).id;
  return { club, teamId, seniorsId, coach, seniorCoach, member, hallId, lawnId };
}

const calls = (h: ConcurrencyTest) => ({
  api: (person: { id: string }, method: Method, url: string, body?: unknown) =>
    h.api(person.id, method, url, body === undefined ? {} : { body }),
});
const ok = <T>(res: ApiResponse, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json<T>();
};
const at = (date: string, hour: number) => {
  // Local hours, so that the opening hours do not depend on the season.
  const utc = new Date(`${date}T${String(hour).padStart(2, "0")}:00:00Z`);
  const offset = Number(localTime(utc, ZONE).slice(0, 2)) - hour;
  return new Date(utc.getTime() - offset * 3_600_000).toISOString();
};

describe("with facility booking", () => {
  const h = useConcurrencyTest();
  const { api } = calls(h);
  let w: World;
  let setup: BookingSetup;
  const space = (name: string) => setup.spaces.find((s) => s.name === name)!.id;
  const activity = (date: string, hour = 18, extra: object = {}) => ({
    kind: "training",
    title: "Träning",
    startsAt: at(date, hour),
    endsAt: at(date, hour + 1),
    locationId: w.hallId,
    ...extra,
  });
  const create = async (person: BuiltPerson, groupId: string, body: object) =>
    ok<Activity>(await api(person, "POST", `/groups/${groupId}/activities`, body), 201);
  const series = async (person: BuiltPerson, groupId: string, body: object) =>
    ok<SeriesChangeResult>(
      await api(person, "POST", `/groups/${groupId}/activity-series`, body),
      201,
    );
  const decide = (id: string, decision: string) =>
    api(w.club.manager, "POST", `/booking-requests/${id}/decision`, { decision });
  /** What the activities have booked and asked for, by start. */
  const bookings = async (ids: readonly string[]) =>
    (
      await h.t.query<{ activity_id: string; status: string; starts_at: Date; units: number }>(
        "admin",
        `SELECT b.activity_id, b.status, b.starts_at, (SELECT count(*)::int
           FROM booking_occupancies o WHERE o.booking_id = b.id) AS units
         FROM bookings b WHERE b.activity_id = ANY ($1) AND b.status IN ('requested', 'confirmed')
         ORDER BY b.starts_at, b.id`,
        [ids],
      )
    ).rows.map((r) => ({
      id: r.activity_id,
      status: r.status,
      startsAt: r.starts_at.toISOString(),
      units: r.units,
    }));
  const sessionsOf = async (seriesId: string) =>
    (
      await h.t.query<{ id: string; starts_at: Date }>(
        "admin",
        `SELECT id, starts_at FROM activities WHERE series_id = $1 AND status = 'scheduled'
         ORDER BY starts_at`,
        [seriesId],
      )
    ).rows;
  const eventsOf = async (type: string, requestId: string) =>
    (
      await h.t.query<{ id: string }>(
        "admin",
        `SELECT id FROM outbox.events WHERE type = $1 AND payload ->> 'requestId' = $2`,
        [type, requestId],
      )
    ).rows.length;
  /** Sessions far ahead that were never made, as before the daily job. */
  const forget = async (seriesId: string, from: string) => {
    const ids = (await sessionsOf(seriesId)).filter((a) => a.starts_at >= new Date(at(from, 0)));
    const gone = ids.map((a) => a.id);
    await h.t.query("admin", `DELETE FROM bookings WHERE activity_id = ANY ($1)`, [gone]);
    await h.t.query("admin", `DELETE FROM activities WHERE id = ANY ($1)`, [gone]);
    await h.t.query("admin", `UPDATE activity_series SET materialized_until = $2 WHERE id = $1`, [
      seriesId,
      addDays(from, -1),
    ]);
  };

  beforeAll(async () => {
    w = await build(h, ["facility_booking"]);
    ({ setup } = ok<BookingSetupResult>(
      await api(
        w.club.manager,
        "PUT",
        `/clubs/${w.club.id}/locations/${w.hallId}/booking-setup`,
        SETUP,
      ),
    ));
  });

  describe("an activity", () => {
    it("books the whole place for an app that says no space, and another waits", async () => {
      const date = weekday(1, 1);
      const first = await create(w.coach, w.teamId, activity(date));
      expect(first).toMatchObject({
        spaceId: null,
        placeBooking: { status: "confirmed", spaceName: "Hela hallen", collisions: [] },
      });
      expect(await bookings([first.id])).toMatchObject([{ status: "confirmed", units: 2 }]);
      const second = await create(w.seniorCoach, w.seniorsId, activity(date));
      expect(second.placeBooking).toMatchObject({
        status: "taken",
        spaceName: "Hela hallen",
        collisions: [{ spaceName: "Hela hallen", takenBy: { kind: "group", groupName: "F2017" } }],
      });
      // It is asked for once, and whoever decides is told once.
      const request = second.placeBooking!.requestId!;
      expect(await eventsOf("booking_request.created", request)).toBe(1);
      expect(await eventsOf("booking_request.created", first.placeBooking!.requestId!)).toBe(0);
      expect((await decide(request, "approve")).statusCode).toBe(409);
      // Two halves side by side.
      const a = { spaceId: space("Halva A") };
      const next = weekday(1, 2);
      const one = await create(w.coach, w.teamId, activity(next, 18, a));
      const two = await create(
        w.seniorCoach,
        w.seniorsId,
        activity(next, 18, { spaceId: space("Halva B") }),
      );
      expect([one, two].map((x) => x.placeBooking?.status)).toEqual(["confirmed", "confirmed"]);
      expect(one.spaceId).toBe(a.spaceId);
    });

    it("tells the others only whether the place is confirmed", async () => {
      const date = weekday(1, 3);
      await create(w.seniorCoach, w.seniorsId, activity(date));
      const mine = await create(w.coach, w.teamId, activity(date));
      const seen = ok<Activity>(await api(w.member, "GET", `/activities/${mine.id}`));
      expect(seen.placeBooking).toEqual({
        status: "unconfirmed",
        spaceName: null,
        requestId: null,
        kept: null,
        collisions: [],
      });
      const own = ok<Activity>(await api(w.coach, "GET", `/activities/${mine.id}`));
      expect(own.placeBooking).toMatchObject({ status: "taken", collisions: [{}] });
      // Lists and "Mitt schema" say nothing of it.
      for (const url of [
        `/groups/${w.teamId}/activities?from=${at(date, 0)}&to=${at(date, 23)}`,
        `/me/schedule?from=${at(date, 0)}&to=${at(date, 23)}`,
      ]) {
        const res = await api(w.member, "GET", url);
        expect(res.statusCode, res.body).toBe(200);
        expect(res.body).not.toContain("placeBooking");
      }
    });

    it("is saved as before at a place that is not booked", async () => {
      const saved = await create(
        w.coach,
        w.teamId,
        activity(weekday(1, 1), 18, { locationId: w.lawnId }),
      );
      expect(saved.placeBooking).toBeNull();
      expect(await bookings([saved.id])).toEqual([]);
      const wrong = await api(
        w.coach,
        "POST",
        `/groups/${w.teamId}/activities`,
        activity(weekday(1, 1), 18, { locationId: w.lawnId, spaceId: space("Halva A") }),
      );
      expect(wrong.statusCode).toBe(404);
    });

    it("waits when the place's rules would refuse it, and on days that are decided", async () => {
      const night = await create(w.coach, w.teamId, activity(weekday(1, 4), 22));
      const sunday = await create(w.coach, w.teamId, activity(weekday(1, 7)));
      expect([night, sunday].map((x) => x.placeBooking?.status)).toEqual(["waiting", "waiting"]);
      // Whoever decides books at once.
      const theirs = ok<Activity>(
        await api(w.club.manager, "POST", `/groups/${w.teamId}/activities`, {
          ...activity(weekday(1, 7), 20),
        }),
        201,
      );
      expect(theirs.placeBooking?.status).toBe("confirmed");
    });

    it("keeps its time until the new one is confirmed, and frees it then", async () => {
      const [from, to] = [weekday(2, 2), weekday(2, 7)];
      const saved = await create(w.coach, w.teamId, activity(from));
      const moved = ok<Activity>(
        await api(w.coach, "PATCH", `/activities/${saved.id}`, {
          startsAt: at(to, 18),
          endsAt: at(to, 19),
        }),
      );
      expect(moved.placeBooking).toMatchObject({
        status: "waiting",
        kept: { startsAt: at(from, 18), spaceName: "Hela hallen" },
      });
      expect((await bookings([saved.id])).map((b) => b.status)).toEqual(["confirmed", "requested"]);
      const { requestId } = moved.placeBooking!;
      ok(await decide(requestId!, "approve"));
      expect(await bookings([saved.id])).toMatchObject([
        { status: "confirmed", startsAt: at(to, 18) },
      ]);
      const other = await create(w.seniorCoach, w.seniorsId, activity(from));
      expect(other.placeBooking?.status).toBe("confirmed");
    });

    it("moves over its own time, and keeps its space when an app does not name it", async () => {
      const date = weekday(2, 3);
      const saved = await create(
        w.coach,
        w.teamId,
        activity(date, 18, { spaceId: space("Halva A") }),
      );
      const later = ok<Activity>(
        await api(w.coach, "PATCH", `/activities/${saved.id}`, {
          startsAt: new Date(Date.parse(saved.startsAt) + 1_800_000).toISOString(),
          endsAt: new Date(Date.parse(saved.endsAt) + 1_800_000).toISOString(),
          locationId: w.hallId,
        }),
      );
      expect(later).toMatchObject({
        spaceId: space("Halva A"),
        placeBooking: { status: "confirmed", spaceName: "Halva A", kept: null },
      });
      // Going back to what it has takes the question back.
      const other = await create(
        w.seniorCoach,
        w.seniorsId,
        activity(weekday(2, 4), 18, { spaceId: space("Halva A") }),
      );
      expect(other.placeBooking?.status).toBe("confirmed");
      const patch = (body: object) => api(w.coach, "PATCH", `/activities/${saved.id}`, body);
      const taken = ok<Activity>(await patch({ startsAt: other.startsAt, endsAt: other.endsAt }));
      expect(taken.placeBooking).toMatchObject({ status: "taken", kept: { spaceName: "Halva A" } });
      const back = ok<Activity>(await patch({ startsAt: later.startsAt, endsAt: later.endsAt }));
      expect(back.placeBooking).toMatchObject({ status: "confirmed", kept: null });
      const request = ok<BookingRequest>(
        await api(w.coach, "GET", `/booking-requests/${taken.placeBooking!.requestId!}`),
      );
      expect(request.status).toBe("cancelled");
    });

    it("gives its time back when cancelled, moved away or deleted, and asks again when restored", async () => {
      const date = weekday(2, 5);
      const next = async () =>
        (await create(w.seniorCoach, w.seniorsId, activity(date))).placeBooking?.status;
      const url = (a: Activity) => `/activities/${a.id}`;
      const clear = () =>
        h.t.query(
          "admin",
          `DELETE FROM bookings b USING activities a WHERE a.id = b.activity_id AND a.starts_at = $1`,
          [at(date, 18)],
        );
      const cancelled = await create(w.coach, w.teamId, activity(date));
      ok(await api(w.coach, "POST", `${url(cancelled)}/cancel`, {}));
      expect(await bookings([cancelled.id])).toEqual([]);
      expect(await next()).toBe("confirmed");
      const restored = ok<Activity>(await api(w.coach, "POST", `${url(cancelled)}/restore`));
      expect(restored.placeBooking?.status).toBe("taken");
      await clear();
      const away = await create(w.coach, w.teamId, activity(date));
      const gone = ok<Activity>(await api(w.coach, "PATCH", url(away), { locationId: w.lawnId }));
      expect(gone.placeBooking).toBeNull();
      expect(await next()).toBe("confirmed");
      await clear();
      const deleted = await create(w.coach, w.teamId, activity(date));
      expect((await api(w.coach, "DELETE", url(deleted))).statusCode).toBeLessThan(300);
      expect(await next()).toBe("confirmed");
    });

    it("of two saved at the same moment, both are saved and one has the place", async () => {
      const date = weekday(3, 1);
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          i % 2
            ? api(w.coach, "POST", `/groups/${w.teamId}/activities`, activity(date))
            : api(w.seniorCoach, "POST", `/groups/${w.seniorsId}/activities`, activity(date)),
        ),
      );
      const states = results.map((r) => ok<Activity>(r, 201).placeBooking?.status);
      expect(states.sort()).toEqual(["confirmed", ...Array<string>(7).fill("taken")]);
    });

    it("moved and decided at the same moment: never an error, never two times", async () => {
      const to = weekday(3, 7);
      const saved = await Promise.all(
        [1, 2, 3, 4].map((d) => create(w.coach, w.teamId, activity(weekday(3, d + 1), 18))),
      );
      const moved = [];
      for (const [i, a] of saved.entries()) {
        moved.push(
          ok<Activity>(
            await api(w.coach, "PATCH", `/activities/${a.id}`, {
              startsAt: at(to, 9 + i),
              endsAt: at(to, 10 + i),
            }),
          ),
        );
      }
      const results = await Promise.all(
        moved.flatMap((a, i) => [
          decide(a.placeBooking!.requestId!, "approve"),
          api(w.coach, "PATCH", `/activities/${a.id}`, {
            startsAt: at(weekday(3, 2 + ((i + 1) % 4)), 18),
            endsAt: at(weekday(3, 2 + ((i + 1) % 4)), 19),
          }),
        ]),
      );
      expect(results.map((r) => r.statusCode).filter((code) => ![200, 409].includes(code))).toEqual(
        [],
      );
      const rows = await bookings(moved.map((a) => a.id));
      const confirmed = rows.filter((b) => b.status === "confirmed");
      expect(new Set(confirmed.map((b) => b.id)).size).toBe(confirmed.length);
      expect(confirmed.every((b) => b.units === 2)).toBe(true);
    });
  });

  describe("a series", () => {
    it("books every session at its local time over daylight-saving changes", async () => {
      const startsOn = weekday(4, 2);
      const created = await series(w.coach, w.teamId, {
        title: "Tisdagar",
        locationId: w.hallId,
        spaceId: space("Halva A"),
        slots: [{ weekday: 2, startTime: "20:00", durationMinutes: 60 }],
        startsOn,
        endsOn: addDays(startsOn, 51 * 7),
      });
      const sessions = await sessionsOf(created.series.id);
      expect(sessions).toHaveLength(52);
      expect(new Set(sessions.map((a) => localTime(a.starts_at, ZONE)))).toEqual(
        new Set(["20:00"]),
      );
      const rows = await bookings(sessions.map((a) => a.id));
      expect(rows.map((b) => b.startsAt)).toEqual(sessions.map((a) => a.starts_at.toISOString()));
      expect(rows.every((b) => b.status === "confirmed" && b.units === 1)).toBe(true);
      const detail = ok<Series>(await api(w.coach, "GET", `/activity-series/${created.series.id}`));
      expect(detail.placeBooking).toEqual({
        status: "confirmed",
        spaceName: "Halva A",
        confirmed: 52,
        waiting: 0,
        taken: 0,
        unbooked: 0,
      });
    });

    it("says which dates are taken, in one request, and the free ones can be approved", async () => {
      const startsOn = weekday(4, 3);
      const busy = [1, 3].map((week) => addDays(startsOn, week * 7));
      for (const date of busy) await create(w.seniorCoach, w.seniorsId, activity(date, 20));
      const created = await series(w.coach, w.teamId, {
        title: "Onsdagar",
        locationId: w.hallId,
        slots: [{ weekday: 3, startTime: "20:00", durationMinutes: 60 }],
        startsOn,
        endsOn: addDays(startsOn, 5 * 7),
      });
      const detail = ok<Series>(await api(w.coach, "GET", `/activity-series/${created.series.id}`));
      expect(detail.placeBooking).toMatchObject({ status: "taken", confirmed: 4, taken: 2 });
      const { items } = ok<BookingRequestPage>(
        await api(w.club.manager, "GET", `/clubs/${w.club.id}/booking-requests?status=requested`),
      );
      const request = items[0]!;
      expect(request).toMatchObject({ times: 2, taken: 2, takenBy: { groupName: "F2017" } });
      const { bookings: times } = ok<BookingRequest>(
        await api(w.club.manager, "GET", `/booking-requests/${request.id}`),
      );
      expect(times.map((t) => localDate(new Date(t.startsAt), ZONE))).toEqual(busy);
      expect(times.every((t) => t.collisions[0]?.takenBy.groupName === "Herr senior")).toBe(true);
      // One of the dates becomes free.
      const [first] = await bookings(
        (
          await h.t.query<{ id: string }>(
            "admin",
            `SELECT a.id FROM activities a JOIN bookings b ON b.activity_id = a.id
             WHERE a.starts_at = $1 AND b.status = 'confirmed'`,
            [at(busy[0]!, 20)],
          )
        ).rows.map((r) => r.id),
      );
      ok(await api(w.seniorCoach, "POST", `/activities/${first!.id}/cancel`, {}));
      const partly = ok<BookingRequest>(await decide(request.id, "approve_free"));
      expect(partly).toMatchObject({ status: "partly_approved", confirmed: 1 });
    });

    it("is changed, split, skipped and restored without losing or doubling a booking", async () => {
      const startsOn = weekday(4, 4);
      const created = await series(w.coach, w.teamId, {
        title: "Torsdagar",
        locationId: w.hallId,
        spaceId: space("Halva B"),
        slots: [{ weekday: 4, startTime: "19:00", durationMinutes: 60 }],
        startsOn,
        endsOn: addDays(startsOn, 9 * 7),
      });
      const { id } = created.series;
      const all = await sessionsOf(id);
      const url = `/activity-series/${id}`;
      // An hour earlier from the third session on, without naming the space.
      ok(
        await api(w.coach, "PATCH", url, {
          from: addDays(startsOn, 14),
          locationId: w.hallId,
          slots: [{ weekday: 4, startTime: "18:00", durationMinutes: 60 }],
        }),
      );
      let rows = await bookings(all.map((a) => a.id));
      expect(rows.map((b) => localTime(new Date(b.startsAt), ZONE))).toEqual([
        ...Array<string>(2).fill("19:00"),
        ...Array<string>(8).fill("18:00"),
      ]);
      expect(rows.every((b) => b.status === "confirmed" && b.units === 1)).toBe(true);
      // "This and following" with only a new title: every booking stays.
      const split = ok<SeriesChangeResult>(
        await api(w.coach, "POST", `${url}/split`, {
          activityId: all[5]!.id,
          title: "Torsdagar igen",
        }),
        201,
      );
      expect(split.series.id).not.toBe(id);
      expect(await bookings(all.map((a) => a.id))).toEqual(rows);
      const skipped = localDate(all[7]!.starts_at, ZONE);
      const later = `/activity-series/${split.series.id}/skipped-dates`;
      expect((await api(w.coach, "POST", later, { from: skipped })).statusCode).toBeLessThan(300);
      const left = await h.t.query<{ n: number }>(
        "admin",
        `SELECT count(*)::int AS n FROM bookings WHERE activity_id IS NULL
           AND status IN ('requested', 'confirmed')`,
      );
      expect(left.rows[0]!.n).toBe(0);
      rows = await bookings(all.map((a) => a.id));
      expect(rows).toHaveLength(9);
      const free = await create(
        w.seniorCoach,
        w.seniorsId,
        activity(skipped, 18, { spaceId: space("Halva B") }),
      );
      expect(free.placeBooking?.status).toBe("confirmed");
      const back = ok<SeriesChangeResult>(await api(w.coach, "DELETE", `${later}/${skipped}`));
      expect(back.series.placeBooking).toMatchObject({ status: "taken", confirmed: 4, taken: 1 });
    });

    it("splits what waits with it", async () => {
      const startsOn = weekday(4, 7);
      const created = await series(w.coach, w.teamId, {
        title: "Söndagar",
        locationId: w.hallId,
        slots: [{ weekday: 7, startTime: "10:00", durationMinutes: 60 }],
        startsOn,
        endsOn: addDays(startsOn, 5 * 7),
      });
      const all = await sessionsOf(created.series.id);
      const split = ok<SeriesChangeResult>(
        await api(w.coach, "POST", `/activity-series/${created.series.id}/split`, {
          activityId: all[2]!.id,
          slots: [{ weekday: 7, startTime: "12:00", durationMinutes: 60 }],
        }),
        201,
      );
      expect(split.series.placeBooking).toMatchObject({ waiting: 4, confirmed: 0 });
      expect((await bookings(all.map((a) => a.id))).length).toBeLessThanOrEqual(6);
      const before = ok<Series>(await api(w.coach, "GET", `/activity-series/${created.series.id}`));
      expect(before.placeBooking).toMatchObject({ waiting: 2 });
    });

    it("books the sessions that the daily job adds, and joins the request that waits", async () => {
      const make = (day: number) =>
        series(w.coach, w.teamId, {
          title: "Tills vidare",
          locationId: w.hallId,
          slots: [{ weekday: day, startTime: "08:00", durationMinutes: 60 }],
          startsOn: weekday(4, day),
          endsOn: null,
        });
      const [direct, asked] = [await make(6), await make(7)];
      const waiting = async () =>
        (
          await h.t.query<{ id: string }>(
            "admin",
            `SELECT id FROM booking_requests WHERE series_id = $1 AND status = 'requested'`,
            [asked.series.id],
          )
        ).rows.map((r) => r.id);
      const [request, ...more] = await waiting();
      expect(more).toEqual([]);
      for (const { series: of } of [direct, asked]) {
        const planned = (await sessionsOf(of.id)).length;
        await forget(of.id, weekday(40, 1));
        expect(await h.s.activities.extendSeries(w.club.id, of.id)).toBeGreaterThan(0);
        const ids = (await sessionsOf(of.id)).map((a) => a.id);
        expect(ids).toHaveLength(planned);
        expect(await bookings(ids)).toHaveLength(planned);
        expect(await h.s.activities.extendSeries(w.club.id, of.id)).toBe(0);
      }
      expect(await waiting()).toEqual([request]);
      expect(await eventsOf("booking_request.created", request!)).toBe(1);
    });

    it("loses only the date that has come when nobody answers", async () => {
      const startsOn = weekday(5, 7);
      const created = await series(w.coach, w.teamId, {
        title: "Obesvarad",
        locationId: w.hallId,
        slots: [{ weekday: 7, startTime: "14:00", durationMinutes: 60 }],
        startsOn,
        endsOn: addDays(startsOn, 14),
      });
      const all = (await sessionsOf(created.series.id)).map((a) => a.id);
      const [first] = await bookings(all);
      const request = (
        await h.t.query<{ id: string }>(
          "admin",
          `SELECT id FROM booking_requests WHERE series_id = $1`,
          [created.series.id],
        )
      ).rows[0]!.id;
      const pass = async (id: string) => {
        await h.t.query(
          "admin",
          `UPDATE bookings SET starts_at = now() - interval '1 minute', ends_at = now() + interval '1 hour' WHERE activity_id = $1`,
          [id],
        );
        await h.t.query(
          "admin",
          `UPDATE booking_requests SET first_starts_at = now() - interval '1 minute' WHERE id = $1`,
          [request],
        );
        await h.s.bookings.handleDue(w.club.id, request);
      };
      const state = async () =>
        ok<BookingRequest>(await api(w.coach, "GET", `/booking-requests/${request}`));
      await pass(first!.id);
      expect(await state()).toMatchObject({ status: "requested", canCancel: true });
      expect((await state()).bookings.filter((b) => b.status === "requested")).toHaveLength(2);
      expect(await eventsOf("booking_request.answered", request)).toBe(0);
      await h.t.query(
        "admin",
        `UPDATE bookings SET starts_at = now() - interval '1 minute', ends_at = now() + interval '1 hour' WHERE activity_id = ANY ($1)`,
        [all],
      );
      await pass(all.at(-1)!);
      expect((await state()).status).toBe("expired");
      expect(await eventsOf("booking_request.answered", request)).toBe(1);
    });
  });

  it("a programme books the places of its activities, and says what it lacks", async () => {
    const templates = `/clubs/${w.club.id}/programme-templates`;
    const template = ok<ProgrammeTemplate>(
      await api(w.coach, "POST", templates, {
        name: "Minicup",
        groupId: w.teamId,
        source: { empty: true },
      }),
      201,
    );
    const item = (ref: string, startTime: string, endTime: string, spaceId: string | null) => ({
      ref,
      kind: "activity",
      dayOffset: 0,
      startTime,
      endDayOffset: 0,
      endTime,
      slotKeys: ["team"],
      title: ref,
      activityKind: "training",
      locationId: w.hallId,
      spaceId,
    });
    const filled = await api(w.coach, "PATCH", `${templates}/${template.id}`, {
      slots: [{ key: "team", label: "Laget", defaultGroupId: w.teamId }],
      items: [
        item("Match 1", "09:00", "10:00", space("Halva A")),
        item("Match 2", "09:30", "10:30", space("Halva B")),
        item("Final", "11:00", "12:00", null),
      ],
    });
    expect(filled.statusCode, filled.body).toBe(204);
    // Herr senior has half B then.
    const firstDay = weekday(7, 6);
    await create(w.seniorCoach, w.seniorsId, activity(firstDay, 10, { spaceId: space("Halva B") }));
    const { programme, placeBooking } = ok<
      Pick<ProgrammeDetail, "placeBooking"> & { programme: { id: string } }
    >(await api(w.coach, "POST", `${templates}/${template.id}/apply`, { firstDay }), 201);
    const url = `/clubs/${w.club.id}/programmes/${programme.id}`;
    expect(placeBooking).toMatchObject({ status: "taken", confirmed: 2, taken: 1 });
    expect(ok<ProgrammeDetail>(await api(w.coach, "GET", url)).placeBooking).toEqual({
      status: "taken",
      spaceName: null,
      confirmed: 2,
      waiting: 0,
      taken: 1,
      unbooked: 0,
    });
    // Those who do not manage it are not told.
    expect(ok<ProgrammeDetail>(await api(w.member, "GET", url)).placeBooking ?? null).toBeNull();
    const laid = await h.t.query<{ id: string }>(
      "admin",
      "SELECT id FROM activities WHERE programme_id = $1 ORDER BY starts_at",
      [programme.id],
    );
    const ids = laid.rows.map((r) => r.id);
    expect((await bookings(ids)).map((b) => [b.status, b.units])).toEqual([
      ["confirmed", 1],
      ["requested", 0],
      ["confirmed", 2],
    ]);
    // Removed, nothing of it holds a time.
    expect((await api(w.coach, "DELETE", url)).statusCode).toBe(204);
    expect(await bookings(ids)).toEqual([]);
  });

  it("checks for an activity or a series without counting what it has itself", async () => {
    const date = weekday(6, 1);
    const own = await create(w.coach, w.teamId, activity(date));
    const check = async (extra: object) =>
      ok<BookingCheck>(
        await api(w.coach, "POST", `/clubs/${w.club.id}/booking-checks`, {
          spaceId: space("Hela hallen"),
          date,
          startTime: "18:30",
          endTime: "19:30",
          ...extra,
        }),
      ).times.map((t) => t.free);
    expect(await check({})).toEqual([false]);
    expect(await check({ activityId: own.id })).toEqual([true]);
    expect(await check({ dates: [date, addDays(date, 1), addDays(date, 9)] })).toEqual([
      false,
      true,
      true,
    ]);
  });

  it("does not reach another club's places", async () => {
    const other = await build(h, ["facility_booking"]);
    const res = await api(other.coach, "POST", `/groups/${other.teamId}/activities`, {
      ...activity(weekday(1, 1), 18, { locationId: other.hallId, spaceId: space("Halva A") }),
    });
    expect(res.statusCode).toBe(404);
  });

  it("asks for all of a place that has no space for it, without showing one", async () => {
    const other = await build(h, ["facility_booking"]);
    const url = `/clubs/${other.club.id}/locations/${other.hallId}/booking-setup`;
    const body = { ...SETUP, spaces: SETUP.spaces.slice(1) };
    ok(await api(other.club.manager, "PUT", url, body));
    const dates = [1, 2, 3].map((d) => weekday(2, d));
    for (const date of dates) {
      const saved = await create(
        other.coach,
        other.teamId,
        activity(date, 18, { locationId: other.hallId }),
      );
      expect(saved.placeBooking).toMatchObject({ status: "confirmed", spaceName: "Hallen" });
      expect(await bookings([saved.id])).toMatchObject([{ units: 2 }]);
    }
    const places = ok<BookingPlaceList>(
      await api(other.coach, "GET", `/clubs/${other.club.id}/booking-places`),
    );
    expect(places.items[0]!.spaces.map((s) => s.name)).toEqual(["Halva A", "Halva B"]);
    const { rows } = await h.t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM booking_spaces WHERE club_id = $1`,
      [other.club.id],
    );
    expect(rows[0]!.n).toBe(3);
  });

  it("books what is planned when a place is turned on, and keeps it when it is turned off", async () => {
    const other = await build(h, ["facility_booking"]);
    const date = weekday(2, 1);
    const at_ = { locationId: other.hallId };
    const made = [
      await create(other.coach, other.teamId, activity(date, 18, at_)),
      await create(other.seniorCoach, other.seniorsId, activity(date, 18, at_)),
      await create(other.coach, other.teamId, activity(weekday(2, 7), 18, at_)),
    ];
    expect(made.every((a) => a.placeBooking === null)).toBe(true);
    const url = `/clubs/${other.club.id}/locations/${other.hallId}/booking-setup`;
    const preview = ok<BookingSetupResult>(await api(other.club.manager, "PUT", url, SETUP));
    expect(preview).toMatchObject({ saved: false, effects: { activities: 3 } });
    const saved = ok<BookingSetupResult>(
      await api(other.club.manager, "PUT", url, { ...SETUP, confirm: true }),
    );
    const status = async (a: Activity) =>
      ok<Activity>(await api(other.club.manager, "GET", `/activities/${a.id}`)).placeBooking
        ?.status;
    expect([await status(made[0]!), await status(made[1]!), await status(made[2]!)]).toEqual([
      "confirmed",
      "taken",
      "confirmed",
    ]);
    // Turned off: what is booked stays, and nothing new is asked for.
    const spaces = saved.setup.spaces.map(({ id, name, units }) => ({ id, name, units }));
    ok(
      await api(other.club.manager, "PUT", url, { ...SETUP, spaces, active: false, confirm: true }),
    );
    expect(await status(made[0]!)).toBe("confirmed");
    const later = await create(other.coach, other.teamId, activity(weekday(3, 2), 18, at_));
    expect(later.placeBooking).toBeNull();
  });

  it("the database refuses what the locks would have let through", async () => {
    const date = weekday(7, 1);
    const saved = await create(w.coach, w.teamId, activity(date));
    const [row] = await bookings([saved.id]);
    await expect(
      h.t.db.withTenant(w.club.ctx, (tx) =>
        tx.execute(sql`
          INSERT INTO booking_occupancies (club_id, booking_id, place_id, unit, during)
          SELECT club_id, ${uuidv7()}, place_id, 1, tstzrange(starts_at, ends_at)
          FROM bookings WHERE activity_id = ${row!.id}`),
      ),
    ).rejects.toThrow();
  });
});

describe.each([
  ["the installation has turned it off", { FEATURE_FACILITY_BOOKING: "false" }],
  ["the club's plan does not have it", { BILLING_ENABLED: "true" }],
])("when %s", (_, env) => {
  const h = useConcurrencyTest(env);
  const { api } = calls(h);

  it("activities are saved and moved without a word about booking", async () => {
    const w = await build(h, []);
    await h.s.bookings.updateSetup(w.club.ctx, w.hallId, SETUP as never);
    const date = weekday(1, 1);
    const saved = ok<Activity>(
      await api(w.coach, "POST", `/groups/${w.teamId}/activities`, {
        kind: "training",
        title: "Träning",
        startsAt: at(date, 18),
        endsAt: at(date, 19),
        locationId: w.hallId,
      }),
      201,
    );
    expect(saved.placeBooking).toBeNull();
    const moved = ok<Activity>(
      await api(w.coach, "PATCH", `/activities/${saved.id}`, { endsAt: at(date, 20) }),
    );
    expect(moved.placeBooking).toBeNull();
    const seen = ok<Activity>(await api(w.member, "GET", `/activities/${saved.id}`));
    expect(seen.placeBooking).toBeNull();
    const { rows } = await h.t.query("admin", `SELECT 1 FROM bookings`);
    expect(rows).toEqual([]);
  });
});
