// SPDX-License-Identifier: AGPL-3.0-only
// Places in somebody else's booking system (P3.15 part D, ADR 0051 and 0079)
// against the fake one: what is fetched and asked for, that nothing is booked
// twice or taken from the club however the other side fails, when a
// connection waits and stops, webhooks, where the server lets itself be
// sent, and that credentials are found nowhere.

import { cheapestCost, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { FakeBookingSystem } from "@laganda/plugin-fake-booking";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import { addDays, isoWeekday, localDate, type UpdateBookingSetupInput } from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import type { DomainError } from "../../platform/domain/domain-error.ts";
import { subscribeToFeatures } from "../../testing/billing.ts";
import { buildClub, type BuiltClub } from "../../testing/builders.ts";
import { auditActionsOf, historyOf } from "../../testing/core.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS } from "../../testing/test-app.ts";
import { integrationSend } from "../plugins/index.ts";
import { backoffMs } from "./integrations.service.ts";

const PLUGIN = "dev.laganda.fake-booking";
const KEY = "correct-horse-battery-staple";
const HOST = "norrby.fake-booking.example";

let t: TestDatabase;
let s: CoreServices;
let system: FakeBookingSystem;
let club: BuiltClub;
let groupId: string;
let locationId: string;
let connectionId: string;
let spaces: Record<string, string>;
/** What the plugin's requests go through; replaced by the tests of addresses. */
let send: ReturnType<typeof integrationSend>;
const throughFake = () =>
  integrationSend({
    local: [{ suffix: ".fake-booking.example", handle: (_host, r) => system.handle(r) }],
  });

const today = localDate(new Date(), "Europe/Stockholm");
/** The date of an ISO weekday, `weeks` weeks from this one. */
const weekday = (weeks: number, iso: number) => addDays(today, iso - isoWeekday(today) + weeks * 7);
const at = (date: string, clock: string) => `${date}T${clock}:00.000Z`;

const SETUP: UpdateBookingSetupInput = {
  active: true,
  unitCount: 2,
  slotMinutes: 30,
  maxDaysAhead: 300,
  minHoursBefore: 0,
  bufferMinutes: 0,
  freeCancelDays: 7,
  directFor: "groups",
  directWeekdays: [1, 2, 3, 4, 5, 6, 7],
  membersMayRent: true,
  spaces: [
    { name: "Hela", units: [1, 2] },
    { name: "Bana 1", units: [1] },
    { name: "Bana 2", units: [2] },
  ],
  hours: {
    weekly: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ weekday: d, opens: "00:00", closes: "24:00" })),
    dates: [],
  },
  confirm: true,
};

const code = (e: unknown) => (e as DomainError).code;
const rows = async <T extends object>(text: string, params: unknown[] = []) =>
  (await t.query<T>("admin", text, params)).rows;
/** The connection is due now, whatever it waits for. */
const runNow = async () => {
  await t.query(
    "admin",
    "UPDATE integration_connections SET next_sync_at = now() - interval '1 second' WHERE id = $1",
    [connectionId],
  );
  return s.integrations.sync(club.id, connectionId);
};
const state = () => s.integrations.state(club.ctx, PLUGIN);
const connection = async () =>
  (
    await rows<{
      status: string;
      stop_reason: string | null;
      failures: number;
      last_error: string | null;
      next_sync_at: Date;
      cursor: string | null;
    }>("SELECT * FROM integration_connections WHERE id = $1", [connectionId])
  )[0]!;

/** Asks for a time at the place, as a leader; the booking's ID is the key at the other side. */
async function ask(space: string, date: string, startTime = "18:00", endTime = "19:00") {
  const { request, bookings } = await s.bookings.requestForGroup(
    club.ctx,
    groupId,
    { spaceId: spaces[space]!, purpose: "training", date, startTime, endTime },
    { decide: true },
  );
  return { requestId: request.id, bookingId: bookings[0]!.id, request, bookings };
}
const statusOf = async (requestId: string) => {
  const { request, bookings } = await s.bookings.getRequest(club.ctx, requestId);
  return [request.status, ...bookings.map((b) => b.status)];
};
const external = () =>
  rows<{ external_ref: string; starts_at: Date; ends_at: Date; name: string }>(
    `SELECT b.external_ref, b.starts_at, b.ends_at, s.name FROM bookings b
     JOIN booking_spaces s ON s.id = b.space_id
     WHERE b.club_id = $1 AND b.status = 'external' ORDER BY b.starts_at, s.name`,
    [club.id],
  );
const events = async (type: string) =>
  (
    await rows<{ payload: { requestId?: string } }>(
      "SELECT payload FROM outbox.events WHERE type = $1 AND club_id = $2 ORDER BY created_at, id",
      [type, club.id],
    )
  ).map((r) => r.payload);

async function configure(host = HOST, apiKey = KEY) {
  await s.plugins.putClubPlugin(club.ctx, PLUGIN, {
    enabled: true,
    config: { host },
    secrets: { apiKey },
  });
}
async function pair(over: { hela?: string | null } = {}) {
  await s.bookings.setSource(
    club.ctx,
    locationId,
    {
      connectionId,
      spaces: [
        { id: spaces.Hela!, externalRef: over.hela === undefined ? "hall" : over.hela },
        { id: spaces["Bana 1"]!, externalRef: "hall-1" },
        { id: spaces["Bana 2"]!, externalRef: "hall-2" },
      ],
    },
    "sv",
  );
}

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db, { integrationSend: (url, init) => send(url, init) });
}, 120_000);
afterAll(async () => {
  await t?.drop();
});

/** A club of its own for every test, connected to a system of its own. */
beforeEach(async () => {
  send = throughFake();
  system = new FakeBookingSystem({ apiKey: KEY });
  club = await buildClub(s);
  groupId = (await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" })).id;
  locationId = (await s.activities.createLocation(club.ctx, { name: "Norrbyhallen" })).id;
  const { setup } = await s.bookings.updateSetup(club.ctx, locationId, SETUP);
  spaces = Object.fromEntries(setup.spaces.map((x) => [x.name, x.id]));
  await configure();
  await s.integrations.connect(club.ctx, PLUGIN);
  connectionId = (
    await rows<{ id: string }>("SELECT id FROM integration_connections WHERE club_id = $1", [
      club.id,
    ])
  )[0]!.id;
  await pair();
});

describe("connecting", () => {
  it("asks the other system first, and changes nothing when it refuses the key", async () => {
    const other = await buildClub(s);
    const put = (apiKey: string) =>
      s.plugins.putClubPlugin(other.ctx, PLUGIN, {
        enabled: true,
        config: { host: HOST },
        secrets: { apiKey },
      });
    await put("wrong");
    expect(await s.integrations.connect(other.ctx, PLUGIN).catch(code)).toBe(
      "integration_credentials",
    );
    expect((await s.integrations.state(other.ctx, PLUGIN)).status).toBe("off");
    await put(KEY);
    system.fail({ status: 503 });
    expect(await s.integrations.connect(other.ctx, PLUGIN).catch(code)).toBe(
      "integration_unavailable",
    );
    expect(await s.integrations.connect(other.ctx, PLUGIN)).toMatchObject({
      status: "active",
      webhook: true,
      sends: ["bookingParty", "bookingPurpose"],
      hosts: [HOST],
      spaces: [{ ref: "hall" }, { ref: "hall-1" }, { ref: "hall-2" }],
    });
  });

  it("takes only a host under the plugin's suffix, as a name and nothing else", async () => {
    for (const host of [
      "evil.example",
      "fake-booking.example",
      ".fake-booking.example",
      "norrby.fake-booking.example.evil.example",
      "norrby.fake-booking.example:8443",
      "norrby.fake-booking.example/path",
      "user@norrby.fake-booking.example",
      "127.0.0.1",
      "localhost",
      "[::1]",
      "a b.fake-booking.example",
    ]) {
      expect(await configure(host).catch(code), host).toBe("plugin_config_invalid");
    }
    await configure(" Norrby.Fake-Booking.example ");
    expect((await state()).hosts).toEqual([HOST]);
  });

  it("stops when the settings change, and turns the place off when it is disconnected", async () => {
    const mine = await ask("Bana 2", weekday(2, 2));
    system.take("hall-1", at(weekday(2, 2), "17:00"), at(weekday(2, 2), "18:00"));
    await runNow();
    expect(await external()).toHaveLength(1);
    await configure(HOST, "another-key-entirely");
    expect(await state()).toMatchObject({ status: "stopped", stopReason: "settings" });
    // Nothing of what was got with the old key is left.
    expect(await rows("SELECT 1 FROM plugin_secret_state WHERE club_id = $1", [club.id])).toEqual(
      [],
    );
    expect(await s.integrations.syncNow(club.ctx, PLUGIN).catch(code)).toBe("integration_off");
    await configure();
    await s.integrations.connect(club.ctx, PLUGIN);
    await s.integrations.disconnect(club.ctx, PLUGIN);
    expect((await state()).status).toBe("off");
    expect(system.hook()).toBeNull();
    for (const table of ["club_plugin_secrets", "plugin_secret_state", "integration_runs"]) {
      expect(await rows(`SELECT 1 FROM ${table} WHERE club_id = $1`, [club.id]), table).toEqual([]);
    }
    expect(await external()).toEqual([]);
    expect(await statusOf(mine.requestId)).toEqual(["requested", "requested"]);
    expect((await s.bookings.setup(club.ctx, locationId)).active).toBe(false);
  });
});

describe("what a sync changes here", () => {
  it("shows the other system's busy times without who has them, moves and frees them", async () => {
    const day = weekday(2, 1);
    const ref = system.take("hall-1", at(day, "10:00"), at(day, "12:00"));
    system.take("hall-2", at(weekday(80, 1), "10:00"), at(weekday(80, 1), "12:00"));
    await runNow();
    expect(await external()).toMatchObject([{ external_ref: ref, name: "Bana 1" }]);
    const calendar = await s.bookings.calendar(
      club.ctx,
      (await s.bookings.setup(club.ctx, locationId)).placeId!,
      { from: day, to: day },
    );
    expect(calendar.items).toMatchObject([
      { requestId: null, status: "confirmed", takenBy: { kind: "external", groupName: null } },
    ]);
    const check = await s.bookings.check(
      club.ctx,
      {
        spaceId: spaces.Hela!,
        renter: "group",
        date: day,
        startTime: "11:00",
        endTime: "12:30",
      },
      { decide: true },
    );
    expect(check).toMatchObject({
      problem: null,
      direct: false,
      times: [{ collisions: [{ takenBy: { kind: "external" } }] }],
    });
    // The other system sends names and titles: none of it is anywhere.
    const kept = await rows<{ x: string }>(
      `SELECT to_jsonb(b)::text AS x FROM bookings b WHERE club_id = $1
       UNION ALL SELECT to_jsonb(h)::text FROM history.record_changes h WHERE club_id = $1`,
      [club.id],
    );
    expect(kept.map((r) => r.x).join()).not.toMatch(/Somebody|Birthday/);

    system.move(ref, at(day, "13:00"), at(day, "14:00"));
    await runNow();
    expect((await external())[0]!.starts_at.toISOString()).toBe(at(day, "13:00"));
    system.release(ref);
    await runNow();
    expect(await external()).toEqual([]);
  });

  it("changes nothing when the same is fetched again, and finds what was missed once a day", async () => {
    const day = weekday(2, 1);
    const ref = system.take("hall", at(day, "10:00"), at(day, "12:00"));
    system.take("hall-1", at(day, "11:00"), at(day, "13:00"));
    await runNow();
    const before = await rows(
      "SELECT id, updated_at FROM bookings WHERE club_id = $1 ORDER BY id",
      [club.id],
    );
    const history = async () =>
      (await rows("SELECT 1 FROM history.record_changes WHERE club_id = $1", [club.id])).length;
    const written = await history();
    const full = () =>
      t.query(
        "admin",
        "UPDATE integration_connections SET full_at = now() - interval '2 days', full_started_at = now() - interval '3 days' WHERE id = $1",
        [connectionId],
      );
    await full();
    await runNow();
    expect(
      (
        await rows<{ id: string }>("SELECT id FROM bookings WHERE club_id = $1 ORDER BY id", [
          club.id,
        ])
      ).map((r) => r.id),
    ).toEqual((before as { id: string }[]).map((r) => r.id));
    expect(await history()).toBe(written);
    expect((await state()).runs).toHaveLength(1);

    // It forgot to say that a time was free; the daily listing no longer has it.
    system.release(ref);
    await t.query(
      "admin",
      "UPDATE integration_connections SET cursor = (SELECT split_part(cursor, '.', 1) || '.' || split_part(cursor, '.', 2) || '.999' FROM integration_connections WHERE id = $1) WHERE id = $1",
      [connectionId],
    );
    await runNow();
    expect(await external()).toHaveLength(2);
    await full();
    await runNow();
    expect(await external()).toHaveLength(1);
    // And what takes the units is whole again.
    const occupied = await rows<{ unit: number; starts_at: Date }>(
      "SELECT unit, starts_at FROM booking_occupancies WHERE club_id = $1 ORDER BY unit",
      [club.id],
    );
    expect(occupied.map((o) => [o.unit, o.starts_at.toISOString()])).toEqual([
      [1, at(day, "11:00")],
    ]);
  });

  it("reads page after page, and starts over when its place is forgotten", async () => {
    system.fillWithSchool(250);
    await runNow();
    const all = (await external()).length;
    expect(all).toBeGreaterThan(150);
    system.restart();
    const extra = system.take("hall-2", at(weekday(2, 6), "10:00"), at(weekday(2, 6), "11:00"));
    await runNow();
    const now = await external();
    expect(now).toHaveLength(all + 1);
    expect(now.map((r) => r.external_ref)).toContain(extra);
  });

  it("cuts a long closure into weeks", async () => {
    system.take("hall", at(weekday(3, 1), "00:00"), at(weekday(6, 1), "00:00"));
    await runNow();
    expect(await external()).toHaveLength(3);
  });
});

describe("what the club asks for", () => {
  it("is never decided here, whoever asks", async () => {
    const day = weekday(2, 3);
    const { requestId, request } = await ask("Bana 1", day);
    expect(request.status).toBe("requested");
    const as = { decide: true };
    expect(await s.bookings.decide(club.ctx, requestId, { decision: "approve" }).catch(code)).toBe(
      "booking_decided_elsewhere",
    );
    const mine = (renter: "me" | "none") =>
      s.bookings
        .requestForClub(
          club.ctx,
          {
            renter,
            spaceId: spaces["Bana 2"]!,
            purpose: "other",
            date: day,
            startTime: "10:00",
            endTime: "11:00",
          },
          as,
        )
        .catch(code);
    expect(await mine("me")).toBe("booking_rent_off");
    expect(await mine("none")).toBe("booking_decided_elsewhere");
    await pair({ hela: null });
    expect(await ask("Hela", day, "08:00", "09:00").catch(code)).toBe("booking_space_unpaired");
    // Nobody here is asked to decide, or reminded to.
    expect(await events("booking_request.created")).toEqual([]);
  });

  it("is sent once with the club's and the group's name, and booked when they say yes", async () => {
    const day = weekday(2, 3);
    const { requestId, bookingId } = await ask("Bana 1", day);
    expect((await connection()).next_sync_at.getTime()).toBeLessThanOrEqual(Date.now());
    await runNow();
    expect(system.booking(bookingId)).toMatchObject({ status: "waiting", spaces: ["hall-1"] });
    const sent = system.received.filter((r) => r.method === "PUT" && r.path.includes("bookings"));
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!.body)).toEqual({
      space: "hall-1",
      startsAt: at(day, localTimeUtc(day, "18:00")),
      endsAt: at(day, localTimeUtc(day, "19:00")),
      customer: `${club.name}, F2017`,
      customerNumber: null,
      purpose: "training",
    });
    await runNow();
    expect(system.asked).toBe(1);
    expect(await statusOf(requestId)).toEqual(["requested", "requested"]);

    system.answer(bookingId, "confirmed");
    await runNow();
    expect(await statusOf(requestId)).toEqual(["approved", "confirmed"]);
    expect(await external()).toEqual([]);
    expect(await events("booking_request.answered")).toEqual([{ clubId: club.id, requestId }]);
    expect(await auditActionsOf(t, requestId)).toEqual([
      "booking_request.created",
      "booking_request.approved",
    ]);
  });

  it("may be declined, and partly", async () => {
    const day = weekday(2, 3);
    const { request, bookings } = await s.bookings.requestForGroup(
      club.ctx,
      groupId,
      {
        spaceId: spaces["Bana 1"]!,
        purpose: "training",
        date: day,
        repeatUntil: addDays(day, 7),
        startTime: "18:00",
        endTime: "19:00",
      },
      { decide: false },
    );
    await runNow();
    system.answer(bookings[0]!.id, "declined");
    await runNow();
    expect(await statusOf(request.id)).toEqual(["requested", "declined", "requested"]);
    expect(await events("booking_request.answered")).toEqual([]);
    system.answer(bookings[1]!.id, "confirmed");
    await runNow();
    expect(await statusOf(request.id)).toEqual(["partly_approved", "declined", "confirmed"]);
    expect(await events("booking_request.answered")).toHaveLength(1);
  });

  it("is cancelled there when the club cancels, also when the answer was lost", async () => {
    const { requestId, bookingId } = await ask("Bana 1", weekday(2, 3));
    system.fail({ lost: true }, 1, /bookings/);
    await runNow();
    expect(system.asked).toBe(1);
    expect(await connection()).toMatchObject({ failures: 1, last_error: "unavailable" });
    await s.bookings.cancel(club.ctx, requestId, { decide: true });
    await runNow();
    expect(system.booking(bookingId)!.status).toBe("cancelled");
    expect(await statusOf(requestId)).toEqual(["cancelled", "cancelled"]);
    const calls = system.received.length;
    await runNow();
    // Said once: from now on it only fetches.
    expect(system.received.slice(calls).map((r) => r.method)).toEqual(["GET"]);
  });

  it("comes from activities too, which keep their time until the new one is booked", async () => {
    const day = weekday(3, 4);
    const { activity } = await s.activities.createActivity(club.ctx, groupId, {
      kind: "training",
      title: "Träning",
      startsAt: at(day, "16:00"),
      endsAt: at(day, "17:00"),
      locationId,
      spaceId: spaces["Bana 2"]!,
    });
    const booked = () =>
      rows<{ id: string; status: string }>(
        "SELECT id, status FROM bookings WHERE activity_id = $1 ORDER BY id",
        [activity.id],
      );
    const [first] = await booked();
    expect(first!.status).toBe("requested");
    await runNow();
    system.answer(first!.id, "confirmed");
    await runNow();
    await s.activities.updateActivity(club.ctx, activity.id, {
      startsAt: at(day, "18:00"),
      endsAt: at(day, "19:00"),
    });
    await runNow();
    const [, second] = await booked();
    expect((await booked()).map((b) => b.status)).toEqual(["confirmed", "requested"]);
    system.answer(second!.id, "confirmed");
    await runNow();
    expect((await booked()).map((b) => b.status)).toEqual(["cancelled", "confirmed"]);
    // The earlier time is let go there as well.
    await runNow();
    expect(system.booking(first!.id)!.status).toBe("cancelled");
    expect(system.booking(second!.id)!.status).toBe("confirmed");
  });
});

/** 18:00 in Stockholm as a UTC clock. */
function localTimeUtc(day: string, clock: string): string {
  const offset =
    (Date.parse(
      new Date(`${day}T12:00:00Z`)
        .toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" })
        .replace(" ", "T") + "Z",
    ) -
      Date.parse(`${day}T12:00:00Z`)) /
    3_600_000;
  return `${String(Number(clock.slice(0, 2)) - offset).padStart(2, "0")}${clock.slice(2)}`;
}

describe("a time the owner takes back", () => {
  const confirmed = async (space = "Bana 1") => {
    const asked = await ask(space, weekday(2, 3));
    await runNow();
    system.answer(asked.bookingId, "confirmed");
    await runNow();
    return asked;
  };

  it("is displaced, kept as a row, and told once", async () => {
    const { requestId, bookingId } = await confirmed();
    const b = system.booking(bookingId)!;
    const theirs = system.take("hall", b.startsAt, b.endsAt);
    await runNow();
    await runNow();
    expect(await statusOf(requestId)).toEqual(["approved", "displaced"]);
    expect((await external()).map((r) => r.external_ref)).toEqual([theirs]);
    expect(await events("booking.displaced")).toEqual([
      { clubId: club.id, requestId, bookingIds: [bookingId] },
    ]);
    expect(await auditActionsOf(t, bookingId)).toEqual(["booking.displaced"]);

    // They change their mind again: it is the club's once more.
    system.release(theirs);
    system.answer(bookingId, "confirmed");
    await runNow();
    expect(await statusOf(requestId)).toEqual(["approved", "confirmed"]);
  });

  it("stays when the other system has lost it, and whoever asked is told once", async () => {
    const { requestId, bookingId } = await confirmed();
    const listEverything = async () => {
      await t.query(
        "admin",
        "UPDATE integration_connections SET full_at = now() - interval '2 days', full_started_at = now() - interval '3 days' WHERE id = $1",
        [connectionId],
      );
      await runNow();
    };
    const missing = async () =>
      (await s.bookings.getRequest(club.ctx, requestId)).bookings.map((b) => b.missingThere);
    await listEverything();
    expect(await missing()).toEqual([false]);

    system.forget(bookingId);
    // Only a whole listing can show that something is gone.
    await runNow();
    expect(await missing()).toEqual([false]);
    await listEverything();
    await listEverything();
    expect(await missing()).toEqual([true]);
    expect(await statusOf(requestId)).toEqual(["approved", "confirmed"]);
    expect(await events("booking.missing")).toEqual([
      { clubId: club.id, requestId, bookingIds: [bookingId] },
    ]);

    // Under the club's own rule again, it says nothing any more.
    await s.bookings.setSource(club.ctx, locationId, { connectionId: null }, "sv");
    expect(await missing()).toEqual([false]);
  });

  it("never touches what the other system was not told of, nor books over it", async () => {
    // Booked before the place was connected.
    await s.bookings.setSource(club.ctx, locationId, { connectionId: null }, "sv");
    const old = await ask("Bana 1", weekday(2, 3));
    expect(old.request.status).toBe("approved");
    await pair();
    const source = await s.bookings.source(club.ctx, locationId, "sv");
    expect(source).toMatchObject({ unknownThere: 1, connectionId });
    const b = (await s.bookings.getRequest(club.ctx, old.requestId)).bookings[0]!;
    system.take("hall-1", b.startsAt.toISOString(), b.endsAt.toISOString());
    await runNow();
    expect(await statusOf(old.requestId)).toEqual(["approved", "confirmed"]);
    // Asked for at the same time, and they say yes: still never two at once.
    const again = await ask("Bana 1", weekday(2, 3), "18:30", "19:30");
    await runNow();
    system.answer(again.bookingId, "confirmed");
    await runNow();
    expect(await statusOf(again.requestId)).toEqual(["declined", "declined"]);
    await runNow();
    expect(system.booking(again.bookingId)!.status).toBe("cancelled");
    expect(await statusOf(old.requestId)).toEqual(["approved", "confirmed"]);
  });
});

describe("when the other side fails", () => {
  it("books once and loses nothing, however it fails", async () => {
    const day = weekday(2, 3);
    system.take("hall-2", at(day, "10:00"), at(day, "12:00"));
    const { requestId, bookingId } = await ask("Bana 1", day);
    for (const [fault, error] of [
      [{ status: 500 }, "unavailable"],
      [{ status: 429, retryAfter: "7200" }, "rate_limited"],
      [{ redirect: "https://10.0.0.1/" }, "bad_answer"],
    ] as const) {
      system.fail(fault, 1, /changes/);
      await runNow();
      expect(await connection(), error).toMatchObject({ status: "active", last_error: error });
    }
    expect((await connection()).failures).toBe(3);
    // The answer to the request is lost on the way, twice.
    system.fail({ lost: true }, 2, /bookings/);
    await runNow();
    await runNow();
    expect(await statusOf(requestId)).toEqual(["requested", "requested"]);
    await runNow();
    await runNow();
    expect(system.asked).toBe(1);
    expect(system.booking(bookingId)!.status).toBe("waiting");
    expect(await external()).toHaveLength(1);
    expect(await connection()).toMatchObject({ failures: 0, last_error: null });
    // A key that works gets a new token without anybody noticing.
    system.logOutAll();
    await runNow();
    expect(await connection()).toMatchObject({ failures: 0, last_error: null });
  });

  it("waits longer each time, at least as long as it is asked to, and at most a day", () => {
    const minutes = (n: number, after: number | null = null) =>
      backoffMs(n, 15, after, () => 0.5) / 60_000;
    expect([1, 2, 3, 7, 10, 50].map((n) => Math.round(minutes(n)))).toEqual([
      15, 30, 60, 960, 1440, 1440,
    ]);
    expect(minutes(1, 7200)).toBe(120);
    expect(backoffMs(1, 15, null, () => 0)).toBeLessThan(backoffMs(1, 15, null, () => 1));
  });

  it("is not woken by the club or a webhook while it waits", async () => {
    system.fail({ status: 500 });
    await runNow();
    const { next_sync_at: next } = await connection();
    expect(next.getTime()).toBeGreaterThan(Date.now() + 10 * 60_000);
    await ask("Bana 1", weekday(2, 3));
    const hook = system.hook()!;
    await s.integrations.hook(hook.url.split("/").at(-1)!, hook.headers, Buffer.from(hook.body));
    expect((await connection()).next_sync_at).toEqual(next);
    await s.integrations.syncNow(club.ctx, PLUGIN);
    expect((await connection()).next_sync_at.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("stops at once when the key is refused, and after ten failures, and says so once", async () => {
    system.changeKey("changed-over-there");
    await runNow();
    expect(await state()).toMatchObject({ status: "stopped", stopReason: "credentials" });
    expect(await events("integration.stopped")).toEqual([{ clubId: club.id, connectionId }]);
    expect(await runNow()).toBe(false);
    system.changeKey(KEY);
    await s.integrations.connect(club.ctx, PLUGIN);
    system.fail({ status: 500 }, 100);
    for (let n = 0; n < 9; n += 1) await runNow();
    expect((await state()).status).toBe("active");
    expect(await events("integration.stopped")).toHaveLength(1);
    await runNow();
    expect(await state()).toMatchObject({ status: "stopped", stopReason: "failures" });
    expect(await runNow()).toBe(false);
    expect(await events("integration.stopped")).toHaveLength(2);
  });

  it("goes on with the others when one request is not understood", async () => {
    const first = await ask("Bana 1", weekday(2, 3));
    const second = await ask("Bana 2", weekday(2, 4));
    system.fail({ status: 400 }, 1, /bookings/);
    await runNow();
    expect(system.booking(first.bookingId)).toBeUndefined();
    expect(system.booking(second.bookingId)!.status).toBe("waiting");
    expect((await connection()).failures).toBe(0);
  });

  it("gives the connection up when it is paused in the middle", async () => {
    system.take("hall-1", at(weekday(2, 1), "10:00"), at(weekday(2, 1), "12:00"));
    send = async (url, init) => {
      const answer = await throughFake()(url, init);
      if (url.includes("/changes")) await s.integrations.pause(club.ctx, PLUGIN);
      return answer;
    };
    await runNow();
    expect(await external()).toEqual([]);
    expect(await state()).toMatchObject({ status: "paused", lastSyncAt: null });
    send = throughFake();
    await s.integrations.resume(club.ctx, PLUGIN);
    await runNow();
    expect(await external()).toHaveLength(1);
  });

  it("runs a connection once at a time", async () => {
    await t.query(
      "admin",
      "UPDATE integration_connections SET next_sync_at = now() - interval '1 second'",
    );
    const ran = await Promise.all(
      Array.from({ length: 5 }, () => s.integrations.sync(club.id, connectionId)),
    );
    expect(ran.filter(Boolean)).toHaveLength(1);
  });
});

describe("webhooks", () => {
  const LATER = new Date(Date.now() + 600_000);
  const later = () =>
    t.query(
      "admin",
      "UPDATE integration_connections SET next_sync_at = $2, last_started_at = NULL WHERE id = $1",
      [connectionId, LATER.toISOString()],
    );
  const hinted = async () => (await connection()).next_sync_at.getTime() < LATER.getTime();
  const deliver = (over: {
    token?: string;
    headers?: Record<string, string>;
    body?: string;
    at?: Date;
  }) => {
    const hook = system.hook(over.at)!;
    return s.integrations.hook(
      over.token ?? hook.url.split("/").at(-1)!,
      { ...hook.headers, ...over.headers },
      Buffer.from(over.body ?? hook.body),
    );
  };

  it("move the next run to now when they prove themselves, and never otherwise", async () => {
    await later();
    await deliver({ token: "x".repeat(43) });
    await deliver({ body: "{}" });
    await deliver({ headers: { "webhook-signature": "v1,AAAA" } });
    await deliver({ headers: { "webhook-timestamp": "" } });
    await deliver({ at: new Date(Date.now() - 6 * 60_000) });
    await deliver({ at: new Date(Date.now() + 6 * 60_000) });
    await s.integrations.hook(system.hook()!.url.split("/").at(-1)!, {}, Buffer.alloc(0));
    await deliver({ body: "x".repeat(70_000) });
    expect(await hinted()).toBe(false);
    await deliver({});
    expect(await hinted()).toBe(true);
  });

  it("do nothing the second time, and lead to at most one run a minute", async () => {
    await later();
    const hook = system.hook()!;
    const again = () =>
      s.integrations.hook(hook.url.split("/").at(-1)!, hook.headers, Buffer.from(hook.body));
    await again();
    expect(await hinted()).toBe(true);
    await later();
    await again();
    expect(await hinted()).toBe(false);
    await runNow();
    await deliver({ at: new Date(Date.now() + 2_000) });
    const wait = (await connection()).next_sync_at.getTime() - Date.now();
    expect(wait).toBeGreaterThan(45_000);
    expect(wait).toBeLessThanOrEqual(60_000);
  });

  it("are not believed: what one says changes nothing until it has been fetched", async () => {
    const { bookingId, requestId } = await ask("Bana 1", weekday(2, 3));
    await runNow();
    const hook = system.hook()!;
    expect(hook.url).toMatch(
      /^https:\/\/api\.laganda\.localhost\/api\/v1\/integrations\/hooks\/[\w-]{43}$/,
    );
    await deliver({});
    expect(await statusOf(requestId)).toEqual(["requested", "requested"]);
    system.answer(bookingId, "confirmed");
    await runNow();
    expect(await statusOf(requestId)).toEqual(["approved", "confirmed"]);
  });
});

describe("where the server lets itself be sent", () => {
  it.each([
    "127.0.0.1",
    "10.0.0.5",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "::1",
    "fd00::1",
    "::ffff:127.0.0.1",
  ])("not to %s, whatever the name says", async (address) => {
    const refused: string[] = [];
    const family = address.includes(":") ? 6 : 4;
    send = integrationSend({
      fetch: { lookup: () => Promise.resolve([{ address, family }]) },
      onError: (e) => refused.push(e),
    });
    expect(await s.integrations.connect(club.ctx, PLUGIN).catch(code)).toBe(
      "integration_unavailable",
    );
    await runNow();
    expect(new Set(refused)).toEqual(new Set(["private_address"]));
    // Whoever wrote the name learns only that nobody answered.
    expect((await state()).lastError).toBe("unavailable");
  });

  it("not when one of the name's addresses is inside", async () => {
    const refused: string[] = [];
    send = integrationSend({
      fetch: {
        lookup: () =>
          Promise.resolve([
            { address: "93.184.215.14", family: 4 as const },
            { address: "10.0.0.5", family: 4 as const },
          ]),
      },
      onError: (e) => refused.push(e),
    });
    await runNow();
    expect(new Set(refused)).toEqual(new Set(["private_address"]));
  });

  it("asks for the name each time: one that has moved inside is refused", async () => {
    const refused: string[] = [];
    let moved = false;
    const inside = integrationSend({
      fetch: { lookup: () => Promise.resolve([{ address: "10.0.0.5", family: 4 as const }]) },
      onError: (e) => refused.push(e),
    });
    send = (url, init) => (moved ? inside(url, init) : throughFake()(url, init));
    await runNow();
    expect((await connection()).failures).toBe(0);
    moved = true;
    await runNow();
    expect(refused).toEqual(["private_address"]);
  });
});

describe("the club's credentials", () => {
  it("are encrypted, and in no answer, log, history, audit value or plain state", async () => {
    const { requestId } = await ask("Bana 1", weekday(2, 3));
    await runNow();
    system.changeKey("something-else");
    await runNow();
    const token = system.received
      .map((r) => /^Bearer (.+)$/.exec(r.headers.authorization ?? "")?.[1])
      .find(Boolean)!;
    const hook = system.hook()!;
    const secrets = [KEY, token, hook.url.split("/").at(-1)!];
    const everything = [
      JSON.stringify(await state()),
      JSON.stringify(await s.plugins.clubPlugins(club.ctx, "sv")),
      JSON.stringify(await s.bookings.source(club.ctx, locationId, "sv")),
      JSON.stringify((await s.bookings.getRequest(club.ctx, requestId)).request),
      ...(
        await Promise.all(
          [
            "history.record_changes",
            "audit.events",
            "outbox.events",
            "public.integration_connections",
            "public.integration_runs",
            "public.club_plugins",
            "public.plugin_state",
            "public.plugin_secret_state",
            "public.club_plugin_secrets",
          ].map((table) => rows<{ x: string }>(`SELECT to_jsonb(r)::text AS x FROM ${table} r`)),
        )
      ).flatMap((r) => r.map((x) => x.x)),
    ].join("\n");
    for (const secret of secrets) expect(everything).not.toContain(secret);
    expect(
      await rows("SELECT 1 FROM plugin_secret_state WHERE club_id = $1", [club.id]),
    ).toHaveLength(2);
    const changes = await historyOf(t, "public.integration_connections", connectionId);
    expect(changes.map((c) => c.operation)).toEqual(["INSERT", "UPDATE"]);
  });
});

describe("other clubs", () => {
  it("see nothing of a connection, and cannot use it for a place of theirs", async () => {
    const other = await buildClub(s);
    expect(await s.integrations.sync(other.id, connectionId)).toBe(false);
    const place = (await s.activities.createLocation(other.ctx, { name: "Hallen" })).id;
    const { setup } = await s.bookings.updateSetup(other.ctx, place, SETUP);
    const source = await s.bookings.source(other.ctx, place, "sv");
    expect(source).toMatchObject({ connectionId: null, systems: [] });
    expect(
      await s.bookings
        .setSource(
          other.ctx,
          place,
          { connectionId, spaces: [{ id: setup.spaces[0]!.id, externalRef: "hall" }] },
          "sv",
        )
        .catch(code),
    ).toBe("booking_source_invalid");
  });

  it("have places of their own: one space there is one space here", async () => {
    const place = (await s.activities.createLocation(club.ctx, { name: "Den andra" })).id;
    const { setup } = await s.bookings.updateSetup(club.ctx, place, SETUP);
    const pairWith = (externalRef: string) =>
      s.bookings
        .setSource(
          club.ctx,
          place,
          { connectionId, spaces: [{ id: setup.spaces[0]!.id, externalRef }] },
          "sv",
        )
        .catch(code);
    expect(await pairWith("hall-1")).toBe("booking_source_invalid");
    expect(await pairWith("nowhere")).toBe("booking_source_invalid");
  });
});

it("the job reads what is due by its index, however many connections there are", async () => {
  await t.query("admin", "CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
  await t.query(
    "admin",
    "UPDATE integration_connections SET next_sync_at = now() + interval '1 hour'",
  );
  const idle = async () => {
    await t.query("admin", "VACUUM (ANALYZE) integration_connections");
    return cheapestCost(t, "integrations:sync", async () => {
      expect(await s.integrations.syncDue()).toBe(0);
    });
  };
  const few = await idle();
  await t.query(
    "admin",
    `WITH p AS (INSERT INTO club_plugins (club_id, plugin_id, enabled)
       SELECT $1, 'se.test.budget-' || n, true FROM generate_series(1, 2000) n
       RETURNING club_id, plugin_id)
     INSERT INTO integration_connections (club_id, plugin_id, status, next_sync_at)
     SELECT club_id, plugin_id, 'active', now() + interval '1 hour' FROM p`,
    [club.id],
  );
  const many = await idle();
  expect(many.statements).toBe(1);
  expect(many.pages, `${few.pages} → ${many.pages} pages`).toBeLessThanOrEqual(10);
}, 90_000);

describe("through the API", () => {
  it("asks for a second factor, tells webhooks nothing, and logs no credential", async () => {
    const keys = { masterKeys: `test:${generateKeyBase64()}`, blindIndexKey: generateKeyBase64() };
    const own = createCoreServices(t.db, {
      encryption: new FieldEncryption(
        createKeyring({
          masterKeys: parseMasterKeys(keys.masterKeys),
          blindIndexKey: keys.blindIndexKey,
        }),
      ),
    });
    const app = await createTestApp({
      ENCRYPTION_MASTER_KEYS: keys.masterKeys,
      BLIND_INDEX_KEY: keys.blindIndexKey,
      NODE_ENV: "development",
      DATABASE_URL: t.url("app"),
      DEV_AUTH: "true",
      DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
      ...NO_RATE_LIMITS,
    });
    try {
      let mine = await buildClub(own);
      const inject = async (
        method: "GET" | "POST" | "PUT" | "DELETE",
        url: string,
        options: {
          payload?: object | string;
          headers?: Record<string, string>;
          mfa?: boolean;
        } = {},
      ) =>
        app.app
          .getHttpAdapter()
          .getInstance()
          .inject({
            method,
            url: `/api/v1${url}`,
            headers: {
              authorization: `Bearer ${await devToken(mine.manager.id, { mfa: options.mfa ?? true })}`,
              ...options.headers,
            },
            ...(options.payload === undefined ? {} : { payload: options.payload }),
          });
      let plugin = `/clubs/${mine.id}/plugins/${PLUGIN}`;
      expect((await inject("GET", `${plugin}/connection`, { mfa: false })).statusCode).toBe(403);
      // Only a plan can lack the feature, so with billing off every club has it.
      const billing = process.env.BILLING_ENABLED === "true";
      if (billing) {
        const refused = await inject("POST", `${plugin}/connection`, { payload: {} });
        expect(refused.statusCode).toBe(402);
        mine = await buildClub(own);
        await subscribeToFeatures(t, [mine.id], ["facility_booking"]);
        plugin = `/clubs/${mine.id}/plugins/${PLUGIN}`;
      }
      const saved = await inject("PUT", plugin, {
        payload: { enabled: true, config: { host: HOST }, secrets: { apiKey: KEY } },
      });
      expect(saved.statusCode, saved.body).toBe(204);
      const connected = await inject("POST", `${plugin}/connection`, { payload: {} });
      expect(connected.statusCode, connected.body).toBe(200);
      expect(connected.json()).toMatchObject({ status: "active", webhook: true });

      const hook = (token: string, payload: string) =>
        app.app
          .getHttpAdapter()
          .getInstance()
          .inject({
            method: "POST",
            url: `/api/v1/integrations/hooks/${token}`,
            headers: { "content-type": "application/json" },
            payload,
          });
      for (const token of ["x", "x".repeat(43), "%00"]) {
        const res = await hook(token, "{}");
        expect([res.statusCode, res.body], token).toEqual([204, ""]);
      }
      expect(app.rawLogs()).not.toContain(KEY);
      expect((await inject("DELETE", `${plugin}/connection`)).statusCode).toBe(204);
      expect((await inject("GET", `${plugin}/connection`)).json()).toMatchObject({ status: "off" });
    } finally {
      await app.close();
    }
  });
});
