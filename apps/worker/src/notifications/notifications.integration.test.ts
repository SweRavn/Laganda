// SPDX-License-Identifier: AGPL-3.0-only
// Notifications (P1.7) against PostgreSQL: who gets which notice, the
// channels by settings and devices, the daily email and the 24-hour rule,
// quiet hours, debounced late declines, reminders, push failures,
// redelivery and the email to the old address. Needs the local services.

import { randomUUID } from "node:crypto";

import { outbox, sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { hashPushToken, sealPushToken } from "@laganda/server-kit/notifications";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { memoryMailProvider } from "../mail.ts";
import { runDueAnnouncements } from "../tasks/announcements.ts";
import {
  askTheThirteen,
  cleanUpDevelopmentPlans,
  publishFollowupDays,
  publishNewPlanLeaders,
  tellTheAdults,
} from "../tasks/development-plans.ts";
import { cleanUpGivenProgrammes } from "../tasks/given-programmes.ts";
import { cleanUpWorkoutSharing, publishNewLeaders } from "../tasks/workout-sharing.ts";
import {
  deliverDigests,
  deliverEmails,
  deliverPush,
  type DeliveryDependencies,
} from "./deliver.ts";
import { emailAtOnce, nextDigest, quietUntil } from "./fanout.ts";
import { notificationsHandler } from "./handler.ts";
import { memoryPushProvider } from "./push.ts";
import { activityFacts, answerers, leaders, participants } from "./recipients.ts";
import {
  dutyRemindersTask,
  eventRemindersTask,
  fanoutTask,
  responseRemindersTask,
  responseRequestsTask,
  sizeChecksTask,
} from "./tasks.ts";

let t: TestDatabase;
const KEY = "worker-test-notification-key-0123456789";
const WEB = "https://laganda.test";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.drop();
});

const handler = (now?: Date) =>
  notificationsHandler({
    channels: { email: true, push: true },
    mail: { webUrl: WEB, invitationTokenKey: undefined },
    ...(now ? { now: () => now } : {}),
  });

function delivery(mail = memoryMailProvider(), push = memoryPushProvider()) {
  const deps: DeliveryDependencies = {
    db: t.db,
    mail,
    push,
    tokenKey: KEY,
    webUrl: WEB,
    mailOptions: { webUrl: WEB, invitationTokenKey: undefined },
    pushPerHour: 10,
  };
  return { deps, mail, push };
}

const helpers = { logger: { info: () => undefined, debug: () => undefined } } as never;

/**
 * A club with team F2016: a coach; Elsa (child, no account) with Anna (parent,
 * a phone with push) and Mikael (parent, no phone, English); Gunilla (relative,
 * view_schedule only); Nils (contact person: receive_messages + view_schedule).
 */
async function team() {
  const ids = {
    club: uuidv7(),
    group: uuidv7(),
    coach: uuidv7(),
    elsa: uuidv7(),
    anna: uuidv7(),
    mikael: uuidv7(),
    gunilla: uuidv7(),
    nils: uuidv7(),
  };
  const s = await t.connect("admin");
  try {
    await s.query("BEGIN");
    await s.query(
      `INSERT INTO people (id, given_name, family_name) VALUES
        ($1, 'Kim', 'Coach'), ($2, 'Elsa', 'Lindqvist'), ($3, 'Anna', 'Lindqvist'),
        ($4, 'Mikael', 'Lindqvist'), ($5, 'Gunilla', 'Berg'), ($6, 'Nils', 'Granqvist')`,
      [ids.coach, ids.elsa, ids.anna, ids.mikael, ids.gunilla, ids.nils],
    );
    for (const [person, locale] of [
      [ids.coach, "sv"],
      [ids.anna, "sv"],
      [ids.mikael, "en"],
      [ids.gunilla, "sv"],
      [ids.nils, "sv"],
    ] as const) {
      await s.query(
        `INSERT INTO accounts (person_id, email, email_verified_at, locale) VALUES ($1, $2, now(), $3)`,
        [person, `p-${person.slice(-12)}@example.test`, locale],
      );
    }
    await s.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Notis IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [ids.club, `notis-${ids.club.slice(-8)}`],
    );
    await s.query(
      `INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')`,
      [ids.club, ids.coach],
    );
    await s.query(`INSERT INTO groups (id, club_id, kind, name) VALUES ($1, $2, 'team', 'F2016')`, [
      ids.group,
      ids.club,
    ]);
    await s.query(
      `INSERT INTO group_memberships (club_id, group_id, person_id, function, valid_from) VALUES
        ($1, $2, $3, 'head_coach', now() - interval '1 year'),
        ($1, $2, $4, 'member', now() - interval '1 year')`,
      [ids.club, ids.group, ids.coach, ids.elsa],
    );
    await s.query(
      `INSERT INTO guardianships (guardian_person_id, ward_person_id, kind, rights) VALUES
        ($1, $5, 'parent', '{act_on_behalf,receive_messages,view_schedule,sign_up,see_medical}'),
        ($2, $5, 'parent', '{act_on_behalf,receive_messages,view_schedule,sign_up,see_medical}'),
        ($3, $5, 'relative', '{view_schedule}'),
        ($4, $5, 'contact_person', '{view_schedule,receive_messages}')`,
      [ids.anna, ids.mikael, ids.gunilla, ids.nils, ids.elsa],
    );
    const token = `ExponentPushToken[anna-${ids.anna.slice(-8)}]`;
    await s.query(
      `INSERT INTO push_devices (account_id, token_hash, token_sealed, platform)
       SELECT id, $2, $3, 'ios' FROM accounts WHERE person_id = $1`,
      [ids.anna, hashPushToken(token), sealPushToken(KEY, token)],
    );
    await s.query("COMMIT");
    return { ...ids, annaToken: token };
  } finally {
    await s.end();
  }
}

async function activity(
  x: Awaited<ReturnType<typeof team>>,
  startsInMs: number,
  options: { responseMode?: string; respondByInMs?: number } = {},
): Promise<string> {
  const id = uuidv7();
  const starts = new Date(Date.now() + startsInMs);
  await t.query(
    "admin",
    `INSERT INTO activities (id, club_id, kind, title, starts_at, ends_at, created_by_person_id, response_mode, respond_by)
     VALUES ($1, $2, 'training', 'Träning', $3, $4, $5, $6, $7)`,
    [
      id,
      x.club,
      starts,
      new Date(starts.getTime() + HOUR),
      x.coach,
      options.responseMode ?? "optional",
      options.respondByInMs === undefined ? null : new Date(Date.now() + options.respondByInMs),
    ],
  );
  await t.query(
    "admin",
    `INSERT INTO activity_groups (club_id, activity_id, group_id) VALUES ($1, $2, $3)`,
    [x.club, id, x.group],
  );
  return id;
}

const publish = (clubId: string, type: Parameters<typeof outbox.publish>[1], payload: object) =>
  t.db.withSystem("test", { clubId }, (tx) => outbox.publish(tx, type, payload as never));

async function noticesOf(personId: string) {
  const { rows } = await t.query<{
    type: string;
    about_person_ids: string[];
    id: string;
    subject_id: string;
  }>(
    "admin",
    "SELECT id, type, about_person_ids, subject_id FROM notifications WHERE recipient_person_id = $1 ORDER BY id",
    [personId],
  );
  return rows;
}

async function deliveriesOf(personId: string) {
  const { rows } = await t.query<{ channel: string; status: string; digest: boolean }>(
    "admin",
    `SELECT d.channel, d.status, d.digest FROM notification_deliveries d
     JOIN notifications n ON n.id = d.notification_id WHERE n.recipient_person_id = $1 ORDER BY d.channel`,
    [personId],
  );
  return rows;
}

describe("timing rules", () => {
  it("emails at once what is due before the next daily email plus 24 hours", () => {
    const now = new Date("2026-11-02T10:00:00Z"); // 11:00 in Stockholm
    const digest = nextDigest(now, "Europe/Stockholm");
    expect(digest.toISOString()).toBe("2026-11-02T16:00:00.000Z"); // 17:00 local
    expect(emailAtOnce("activity.cancelled", new Date("2026-11-03T15:00:00Z"), digest)).toBe(true);
    expect(emailAtOnce("activity.cancelled", new Date("2026-11-03T17:00:00Z"), digest)).toBe(false);
    expect(emailAtOnce("members.exported", null, digest)).toBe(true);
    expect(nextDigest(new Date("2026-11-02T16:30:00Z"), "Europe/Stockholm").toISOString()).toBe(
      "2026-11-03T16:00:00.000Z",
    );
  });

  it("knows the quiet hours across midnight", () => {
    const quiet = { from: "21:00", to: "07:00" };
    expect(
      quietUntil(new Date("2026-11-02T21:30:00Z"), "Europe/Stockholm", quiet)?.toISOString(),
    ).toBe("2026-11-03T06:00:00.000Z");
    expect(
      quietUntil(new Date("2026-11-02T04:00:00Z"), "Europe/Stockholm", quiet)?.toISOString(),
    ).toBe("2026-11-02T06:00:00.000Z");
    expect(quietUntil(new Date("2026-11-02T12:00:00Z"), "Europe/Stockholm", quiet)).toBeNull();
    expect(quietUntil(new Date("2026-11-02T22:00:00Z"), "Europe/Stockholm", null)).toBeNull();
  });
});

describe("a cancelled activity", () => {
  it("reaches the guardians and the contact person once, by push or email, never the relative", async () => {
    const x = await team();
    const id = await activity(x, 3 * DAY);
    await t.query("admin", "UPDATE activities SET status = 'cancelled' WHERE id = $1", [id]);
    // Outside quiet hours (12:00 in Stockholm).
    const noon = new Date();
    noon.setUTCHours(11, 0, 0, 0);
    const event = await publish(x.club, "activity.changed", {
      clubId: x.club,
      activityId: id,
      change: "cancelled",
    });
    await outbox.dispatch(t.db, event, [handler(noon)]);
    for (const p of [x.anna, x.mikael, x.nils]) {
      expect((await noticesOf(p)).map((n) => [n.type, n.about_person_ids])).toEqual([
        ["activity.cancelled", [x.elsa]],
      ]);
    }
    expect(await noticesOf(x.gunilla)).toEqual([]);
    expect(await noticesOf(x.coach)).toEqual([]);
    // Anna has the app: push, no email (no_app); Mikael has none: email, in three days: the daily email.
    expect(await deliveriesOf(x.anna)).toEqual([
      { channel: "push", status: "queued", digest: false },
    ]);
    expect(await deliveriesOf(x.mikael)).toEqual([
      { channel: "email", status: "held", digest: true },
    ]);

    // A redelivered event creates nothing more.
    await t.query("admin", "DELETE FROM outbox.deliveries WHERE event_id = $1", [event]);
    await t.query("admin", "UPDATE outbox.events SET status = 'pending' WHERE id = $1", [event]);
    await outbox.dispatch(t.db, event, [handler(noon)]);
    expect(await noticesOf(x.anna)).toHaveLength(1);

    const { deps, push } = delivery();
    await deliverPush(deps, noon);
    const toAnna = push.sent.filter((m) => m.to === x.annaToken);
    expect(toAnna).toHaveLength(1);
    expect(toAnna[0]).toMatchObject({ channelId: "schedule" });
    expect(toAnna[0]!.title).toContain("Inställt: Träning");
    // No names on the lock screen.
    expect(`${toAnna[0]!.title} ${toAnna[0]!.body}`).not.toMatch(/Elsa|Lindqvist/);
  });

  it("emails at once when it is tomorrow (24-hour rule), in the recipient's language with the ward's name", async () => {
    const x = await team();
    const id = await activity(x, 20 * HOUR);
    await t.query("admin", "UPDATE activities SET status = 'cancelled' WHERE id = $1", [id]);
    const event = await publish(x.club, "activity.changed", {
      clubId: x.club,
      activityId: id,
      change: "cancelled",
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await deliveriesOf(x.mikael)).toEqual([
      { channel: "email", status: "queued", digest: false },
    ]);
    const { deps, mail } = delivery();
    await deliverEmails(deps, new Date(Date.now() + 1000));
    const toMikael = mail.sent.filter((m) => m.to.includes(x.mikael.slice(-12)));
    expect(toMikael).toHaveLength(1);
    expect(toMikael[0]!.subject).toContain("Cancelled: Träning");
    expect(toMikael[0]!.text).toContain("About: Elsa Lindqvist");
    expect(toMikael[0]!.text).toContain(`${WEB}/activities/${id}`);
    expect(toMikael[0]!.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("names a protected person only to their family and who may see them, globally or in the club (SEC-002)", async () => {
    const hidden = "a member (protected identity)";
    for (const protect of [
      "UPDATE people SET protected_identity = true WHERE id = $1",
      `INSERT INTO club_profiles (club_id, person_id, protected_identity_club)
         SELECT club_id, person_id, true FROM group_memberships WHERE person_id = $1`,
    ]) {
      const x = await team();
      await t.query("admin", protect, [x.elsa]);
      // Mikael is Elsa's guardian; Gunilla was, and only owns the group now.
      await t.query(
        "admin",
        "UPDATE guardianships SET valid_to = now(), status = 'ended' WHERE guardian_person_id = $1",
        [x.gunilla],
      );
      await t.query("admin", "UPDATE accounts SET locale = 'en' WHERE person_id = ANY ($1)", [
        [x.mikael, x.gunilla, x.coach],
      ]);
      for (const [person, category, type] of [
        [x.mikael, "schedule", "activity.cancelled"],
        [x.gunilla, "waitlist", "waitlist.entry.received"],
        [x.gunilla, "leader", "response.late_decline"],
        [x.coach, "club_admin", "membership.left"],
      ] as const) {
        const { rows } = await t.query<{ id: string }>(
          "admin",
          `INSERT INTO notifications (recipient_person_id, club_id, category, type, subject_type,
             subject_id, about_person_ids, params, dedupe_key)
           VALUES ($1, $2, $3, $4, 'club', $2, $5, '{"title": "Träning", "group": "F2016"}', $6)
           RETURNING id`,
          [person, x.club, category, type, [x.elsa], uuidv7()],
        );
        await t.query(
          "admin",
          `INSERT INTO notification_deliveries (notification_id, channel, status, send_after, digest)
           VALUES ($1, 'email', 'queued', now(), false)`,
          [rows[0]!.id],
        );
      }
      const { deps, mail } = delivery();
      await deliverEmails(deps, new Date(Date.now() + 1000));
      const about = (person: string) =>
        mail.sent
          .filter((m) => m.to.includes(person.slice(-12)))
          .map((m) => /^About: (.*)$/m.exec(m.text)?.[1]);
      expect(about(x.mikael)).toEqual(["Elsa Lindqvist"]);
      expect(about(x.gunilla)).toEqual([hidden, hidden]);
      expect(about(x.coach)).toEqual(["Elsa Lindqvist"]);
    }
  });

  it("is not news three weeks ahead", async () => {
    const x = await team();
    const id = await activity(x, 21 * DAY);
    const event = await publish(x.club, "activity.changed", {
      clubId: x.club,
      activityId: id,
      change: "cancelled",
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await noticesOf(x.anna)).toEqual([]);
  });
});

describe("call-ups", () => {
  it("are told at once however far ahead, and only to those called up", async () => {
    const x = await team();
    const id = await activity(x, 40 * DAY);
    const event = await publish(x.club, "activity.invitees.changed", {
      clubId: x.club,
      activityId: id,
      added: [x.elsa],
      removed: [],
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect((await noticesOf(x.anna)).map((n) => n.type)).toEqual(["callup.added"]);
    expect(await noticesOf(x.coach)).toEqual([]);
  });
});

describe("the daily email", () => {
  it("collects every held notice in one email; read ones are left out", async () => {
    const x = await team();
    const [a, b, c] = [
      await activity(x, 5 * DAY),
      await activity(x, 6 * DAY),
      await activity(x, 7 * DAY),
    ];
    for (const id of [a, b, c]) {
      await t.query("admin", "UPDATE activities SET status = 'cancelled' WHERE id = $1", [id]);
      const event = await publish(x.club, "activity.changed", {
        clubId: x.club,
        activityId: id,
        change: "cancelled",
      });
      await outbox.dispatch(t.db, event, [handler()]);
    }
    const [first] = await noticesOf(x.mikael);
    await t.query("admin", "UPDATE notifications SET read_at = now() WHERE id = $1", [first!.id]);
    const { deps, mail } = delivery();
    await deliverDigests(deps, new Date(Date.now() + 2 * DAY));
    const toMikael = mail.sent.filter((m) => m.to.includes(x.mikael.slice(-12)));
    expect(toMikael).toHaveLength(1);
    expect(toMikael[0]!.subject).toBe("Laganda: 2 updates for you");
    expect(toMikael[0]!.text.match(/Cancelled: Träning/g)).toHaveLength(2);
    // Sent once: the next run has nothing.
    await deliverDigests(deps, new Date(Date.now() + 2 * DAY));
    expect(mail.sent.filter((m) => m.to.includes(x.mikael.slice(-12)))).toHaveLength(1);
  });
});

describe("Done in attendance (P3.33)", () => {
  const doneIn = (x: Awaited<ReturnType<typeof team>>, id: string, by: string, change = "absent") =>
    publish(x.club, "attendance.done", {
      clubId: x.club,
      activityId: id,
      byPersonId: by,
      absent: change === "absent" ? [x.elsa] : [],
      arrived: change === "arrived" ? [x.elsa] : [],
    });

  it("reaches the guardians with the rights to it, never the child or who pressed", async () => {
    const x = await team();
    const id = await activity(x, -HOUR / 2);
    const noon = new Date();
    noon.setUTCHours(11, 0, 0, 0);
    await outbox.dispatch(t.db, await doneIn(x, id, x.mikael), [handler(noon)]);
    for (const p of [x.anna, x.nils]) {
      expect((await noticesOf(p)).map((n) => [n.type, n.about_person_ids])).toEqual([
        ["attendance.absent", [x.elsa]],
      ]);
    }
    for (const p of [x.elsa, x.mikael, x.gunilla, x.coach]) expect(await noticesOf(p)).toEqual([]);
    // Without the app: by email at once, not in the daily email.
    expect(await deliveriesOf(x.nils)).toEqual([
      { channel: "email", status: "queued", digest: false },
    ]);
    const { deps, push } = delivery();
    await deliverPush(deps, noon);
    const toAnna = push.sent.filter((m) => m.to === x.annaToken);
    expect(toAnna).toHaveLength(1);
    // No name on a locked phone.
    expect(JSON.stringify(toAnna[0])).not.toMatch(/Elsa|Lindqvist/);
    expect(toAnna[0]!.title).toContain("Kom inte: Träning");

    await outbox.dispatch(t.db, await doneIn(x, id, x.coach, "arrived"), [handler(noon)]);
    expect((await noticesOf(x.anna)).map((n) => n.type)).toEqual([
      "attendance.absent",
      "attendance.arrived",
    ]);
  });

  it("waits for the morning once the activity is over, and is sent then", async () => {
    const x = await team();
    const night = new Date();
    night.setUTCHours(22, 0, 0, 0); // 23:00 in Stockholm
    const over = await activity(x, night.getTime() - Date.now() - 3 * HOUR);
    await outbox.dispatch(t.db, await doneIn(x, over, x.coach), [handler(night)]);
    expect(await deliveriesOf(x.anna)).toEqual([
      { channel: "push", status: "held", digest: false },
    ]);
    const { deps, push } = delivery();
    await deliverPush(deps, new Date(night.getTime() + 12 * HOUR));
    expect(push.sent.filter((m) => m.to === x.annaToken)).toHaveLength(1);

    // Still going on: at once, also at night.
    const y = await team();
    const now = await activity(y, night.getTime() - Date.now() - HOUR / 2);
    await outbox.dispatch(t.db, await doneIn(y, now, y.coach), [handler(night)]);
    expect(await deliveriesOf(y.anna)).toEqual([
      { channel: "push", status: "queued", digest: false },
    ]);
  });
});

describe("quiet hours", () => {
  it("hold a push until morning, and drop it when it was read meanwhile", async () => {
    const x = await team();
    const id = await activity(x, 5 * DAY);
    await t.query("admin", "UPDATE activities SET status = 'cancelled' WHERE id = $1", [id]);
    const night = new Date();
    night.setUTCHours(22, 0, 0, 0); // 23:00 in Stockholm
    const event = await publish(x.club, "activity.changed", {
      clubId: x.club,
      activityId: id,
      change: "cancelled",
    });
    await outbox.dispatch(t.db, event, [handler(night)]);
    expect(await deliveriesOf(x.anna)).toEqual([
      { channel: "push", status: "held", digest: false },
    ]);
    await t.query(
      "admin",
      "UPDATE notifications SET read_at = now() WHERE recipient_person_id = $1",
      [x.anna],
    );
    const { deps, push } = delivery();
    await deliverPush(deps, new Date(night.getTime() + 12 * HOUR));
    expect(push.sent.filter((m) => m.to === x.annaToken)).toHaveLength(0);
    expect(await deliveriesOf(x.anna)).toEqual([
      { channel: "push", status: "skipped", digest: false },
    ]);
  });
});

describe("late declines", () => {
  it("tell the leaders after five minutes, unless the answer changed back", async () => {
    const x = await team();
    const id = await activity(x, 30 * HOUR, { responseMode: "requested", respondByInMs: -HOUR });
    await t.query(
      "admin",
      `INSERT INTO activity_responses (club_id, activity_id, person_id, status, responded_by_person_id)
       VALUES ($1, $2, $3, 'not_attending', $4)`,
      [x.club, id, x.elsa, x.anna],
    );
    const event = await publish(x.club, "activity.response.changed", {
      clubId: x.club,
      activityId: id,
      personId: x.elsa,
      change: "set",
    });
    await outbox.dispatch(t.db, event, [handler()]);
    const { rows: jobs } = await t.query<{ key: string }>(
      "admin",
      "SELECT key FROM graphile_worker._private_jobs WHERE key LIKE 'notify:late:%'",
    );
    expect(jobs.map((j) => j.key)).toContain(`notify:late:${id}:${x.elsa}`);

    const run = fanoutTask({ db: t.db, channels: { email: true, push: true } });
    await run({ kind: "late", clubId: x.club, activityId: id, personId: x.elsa }, helpers);
    expect((await noticesOf(x.coach)).map((n) => [n.type, n.about_person_ids])).toEqual([
      ["response.late_decline", [x.elsa]],
    ]);
    expect(await noticesOf(x.anna)).toEqual([]);

    // Changed back: no notice.
    const other = await activity(x, 30 * HOUR, { responseMode: "requested", respondByInMs: -HOUR });
    await t.query(
      "admin",
      `INSERT INTO activity_responses (club_id, activity_id, person_id, status, responded_by_person_id)
       VALUES ($1, $2, $3, 'attending', $4)`,
      [x.club, other, x.elsa, x.anna],
    );
    await run({ kind: "late", clubId: x.club, activityId: other, personId: x.elsa }, helpers);
    expect(await noticesOf(x.coach)).toHaveLength(1);
  });
});

describe("answer reminders", () => {
  it("go once to those who may answer for someone who has not", async () => {
    const x = await team();
    const id = await activity(x, 2 * DAY, { responseMode: "requested", respondByInMs: 12 * HOUR });
    const remind = responseRemindersTask({ db: t.db, channels: { email: true, push: true } });
    await remind({}, helpers);
    await remind({}, helpers);
    expect((await noticesOf(x.anna)).map((n) => n.type)).toEqual(["response.reminder"]);
    // The coach answers too (P2.7b) and has not.
    expect((await noticesOf(x.coach)).map((n) => n.type)).toEqual(["response.reminder"]);
    // Nils (contact person) may not answer; Gunilla neither.
    expect(await noticesOf(x.nils)).toEqual([]);
    expect(await noticesOf(x.gunilla)).toEqual([]);
    void id;
  });
});

describe("answer requests (P1.14)", () => {
  it("go once, when their time has come, to those who may answer for someone who has not", async () => {
    const x = await team();
    const due = await activity(x, 3 * DAY);
    const later = await activity(x, 5 * DAY);
    const answered = await activity(x, 3 * DAY);
    const started = await activity(x, -HOUR);
    await t.query(
      "admin",
      `UPDATE activities SET request_at = CASE WHEN id = $2 THEN now() + interval '1 day' ELSE now() - interval '1 minute' END
       WHERE id = ANY ($1::uuid[])`,
      [[due, later, answered, started], later],
    );
    await t.query(
      "admin",
      `INSERT INTO activity_responses (club_id, activity_id, person_id, status, responded_by_person_id)
       VALUES ($1, $2, $3, 'attending', $4)`,
      [x.club, answered, x.elsa, x.anna],
    );
    const request = responseRequestsTask({ db: t.db, channels: { email: true, push: true } });
    await request({}, helpers);
    await request({}, helpers);
    expect((await noticesOf(x.anna)).map((n) => [n.type, n.subject_id])).toEqual([
      ["response.requested", due],
    ]);
    // Nils (contact person) may not answer.
    expect(await noticesOf(x.nils)).toEqual([]);
    const { rows } = await t.query<{ id: string; sent: boolean }>(
      "admin",
      "SELECT id, requested_at IS NOT NULL AS sent FROM activities WHERE id = ANY ($1::uuid[])",
      [[due, later, answered, started]],
    );
    expect(Object.fromEntries(rows.map((r) => [r.id, r.sent]))).toEqual({
      [due]: true,
      [later]: false,
      [answered]: true,
      [started]: true,
    });
  });
});

describe("push failures", () => {
  it("disable a device the provider no longer knows", async () => {
    const x = await team();
    const id = await activity(x, 3 * DAY);
    await t.query("admin", "UPDATE activities SET status = 'cancelled' WHERE id = $1", [id]);
    const noon = new Date();
    noon.setUTCHours(11, 0, 0, 0);
    const event = await publish(x.club, "activity.changed", {
      clubId: x.club,
      activityId: id,
      change: "cancelled",
    });
    await outbox.dispatch(t.db, event, [handler(noon)]);
    const push = memoryPushProvider();
    push.unregistered.add(x.annaToken);
    const { deps } = delivery(memoryMailProvider(), push);
    await deliverPush(deps, noon);
    const { rows } = await t.query<{ disabled: boolean }>(
      "admin",
      `SELECT d.disabled_at IS NOT NULL AS disabled FROM push_devices d JOIN accounts a ON a.id = d.account_id
       WHERE a.person_id = $1`,
      [x.anna],
    );
    expect(rows).toEqual([{ disabled: true }]);
  });
});

describe("email changes", () => {
  it("are told to the old address at once", async () => {
    const x = await team();
    const { rows } = await t.query<{ id: string; email: string }>(
      "admin",
      "SELECT id, email FROM accounts WHERE person_id = $1",
      [x.mikael],
    );
    const account = rows[0]!;
    await t.db.withSystem("test", {}, (tx) =>
      tx.execute(
        sql`UPDATE accounts SET email = ${`new-${account.id.slice(-8)}@example.test`} WHERE id = ${account.id}`,
      ),
    );
    const event = await publish(x.club, "account.email.changed", {
      accountId: account.id,
      personId: x.mikael,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    const { deps, mail } = delivery();
    await deliverEmails(deps, new Date(Date.now() + 1000));
    const sent = mail.sent.filter((m) => m.subject === "Your email address changed");
    expect(sent.map((m) => m.to)).toEqual([account.email]);
    expect(sent[0]!.headers).toEqual({});
  });
});

describe("a birth date the club filled in", () => {
  it("is told to the person, without the date", async () => {
    const x = await team();
    const event = await publish(x.club, "person.birth_date.added", {
      clubId: x.club,
      personId: x.mikael,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    const { rows } = await t.query<{ recipient_person_id: string; params: unknown }>(
      "admin",
      "SELECT recipient_person_id, params FROM notifications WHERE type = 'birth_date.added' AND club_id = $1",
      [x.club],
    );
    expect(rows).toEqual([{ recipient_person_id: x.mikael, params: {} }]);
  });
});

// --- Every type: who gets it, and who does not (P1.7 acceptance) -------------------

async function event(
  x: Awaited<ReturnType<typeof team>>,
  options: { status?: string; closesInMs?: number; audience?: string } = {},
) {
  const id = uuidv7();
  await t.query(
    "admin",
    `INSERT INTO events (id, club_id, title, audience, status, starts_at, ends_at, registration_closes_at,
                         capacity, created_by_person_id)
     VALUES ($1, $2, 'Cupen', $3, $4, now() + interval '20 days', now() + interval '20 days 6 hours',
             now() + make_interval(secs => $5::double precision / 1000), 10, $6)`,
    [
      id,
      x.club,
      options.audience ?? "groups",
      options.status ?? "published",
      options.closesInMs ?? 10 * DAY,
      x.coach,
    ],
  );
  await t.query(
    "admin",
    `INSERT INTO event_groups (club_id, event_id, group_id) VALUES ($1, $2, $3)`,
    [x.club, id, x.group],
  );
  return id;
}

async function registration(
  x: Awaited<ReturnType<typeof team>>,
  eventId: string,
  status: string,
  by: string,
  decided = false,
) {
  const id = uuidv7();
  await t.query(
    "admin",
    `INSERT INTO event_registrations (id, club_id, event_id, person_id, registered_by_person_id, status,
                                      decided_by_person_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, x.club, eventId, x.elsa, by, status, decided ? x.coach : null],
  );
  return id;
}

const types = async (personId: string) => (await noticesOf(personId)).map((n) => n.type);

describe("every type reaches the right people", () => {
  it("activity.restored and activity.added: the roster's guardians and contact person, not the relative", async () => {
    const x = await team();
    const restored = await activity(x, 3 * DAY);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "activity.changed", {
        clubId: x.club,
        activityId: restored,
        change: "restored",
      }),
      [handler()],
    );
    const added = await activity(x, 4 * DAY);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "activity.changed", {
        clubId: x.club,
        activityId: added,
        change: "created",
      }),
      [handler()],
    );
    for (const p of [x.anna, x.mikael, x.nils]) {
      expect(await types(p)).toEqual(["activity.restored", "activity.added"]);
    }
    expect(await types(x.gunilla)).toEqual([]);
    expect(await types(x.coach)).toEqual([]);
  });

  it("activity.added: not for a session of a series, nor far ahead unless answers are asked for", async () => {
    const x = await team();
    const series = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO activity_series (id, club_id, kind, title, slots, starts_on, ends_on, created_by_person_id)
       VALUES ($1, $2, 'training', 'Träning', '[]', current_date, current_date + 60, $3)`,
      [series, x.club, x.coach],
    );
    const inSeries = await activity(x, 2 * DAY);
    await t.query("admin", "UPDATE activities SET series_id = $1 WHERE id = $2", [
      series,
      inSeries,
    ]);
    const far = await activity(x, 30 * DAY);
    const farRequested = await activity(x, 30 * DAY, { responseMode: "requested" });
    for (const id of [inSeries, far, farRequested]) {
      await outbox.dispatch(
        t.db,
        await publish(x.club, "activity.changed", {
          clubId: x.club,
          activityId: id,
          change: "created",
        }),
        [handler()],
      );
    }
    const notices = await noticesOf(x.anna);
    expect(notices.map((n) => n.type)).toEqual(["activity.added"]);
  });

  it("activity.moved: once per version to the roster's guardians; not after it started, nor three weeks ahead", async () => {
    const x = await team();
    const run = fanoutTask({ db: t.db, channels: { email: true, push: true } });
    const soon = await activity(x, 3 * DAY);
    await run({ kind: "activity", clubId: x.club, activityId: soon }, helpers);
    await run({ kind: "activity", clubId: x.club, activityId: soon }, helpers);
    await t.query("admin", "UPDATE activities SET sequence = sequence + 1 WHERE id = $1", [soon]);
    await run({ kind: "activity", clubId: x.club, activityId: soon }, helpers);
    const far = await activity(x, 21 * DAY);
    await run({ kind: "activity", clubId: x.club, activityId: far }, helpers);
    const past = await activity(x, -HOUR);
    await run({ kind: "activity", clubId: x.club, activityId: past }, helpers);
    expect(await types(x.anna)).toEqual(["activity.moved", "activity.moved"]);
    expect(await types(x.nils)).toEqual(["activity.moved", "activity.moved"]);
    expect(await types(x.gunilla)).toEqual([]);
  });

  it("series.changed: the members' guardians when a session is within two weeks", async () => {
    const x = await team();
    const series = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO activity_series (id, club_id, kind, title, slots, starts_on, ends_on, created_by_person_id)
       VALUES ($1, $2, 'training', 'Träning', '[]', current_date, current_date + 60, $3)`,
      [series, x.club, x.coach],
    );
    await t.query(
      "admin",
      `INSERT INTO activity_series_groups (club_id, series_id, group_id) VALUES ($1, $2, $3)`,
      [x.club, series, x.group],
    );
    const run = fanoutTask({ db: t.db, channels: { email: true, push: true } });
    // No session yet: nothing.
    await run({ kind: "series", clubId: x.club, seriesId: series }, helpers);
    expect(await types(x.anna)).toEqual([]);
    const session = await activity(x, 5 * DAY);
    await t.query("admin", "UPDATE activities SET series_id = $1 WHERE id = $2", [series, session]);
    await run({ kind: "series", clubId: x.club, seriesId: series }, helpers);
    expect(await types(x.anna)).toEqual(["series.changed"]);
    expect(await types(x.nils)).toEqual(["series.changed"]);
    expect(await types(x.gunilla)).toEqual([]);
    expect(await types(x.coach)).toEqual([]);
  });

  it("a guest hears of nothing but what they are called up to (ADR 0101)", async () => {
    const x = await team();
    // The club was made without its type's roles.
    await t.query(
      "admin",
      `WITH made AS (
         INSERT INTO roles (club_id, scope, template_key, locked, names, sort_order, guest)
         VALUES ($1, 'group', 'guest_player', false, '{"sv": "Gästspelare"}', 99, true)
         ON CONFLICT DO NOTHING RETURNING id)
       INSERT INTO role_permissions (club_id, role_id, permission)
       SELECT $1, id, 'group.participate' FROM made`,
      [x.club],
    );
    await t.db.withSystem("test", { clubId: x.club }, (tx) =>
      tx.execute(sql`
        UPDATE group_memberships
        SET role_id = (SELECT id FROM roles WHERE club_id = ${x.club}::uuid AND guest LIMIT 1)
        WHERE group_id = ${x.group}::uuid AND person_id = ${x.elsa}::uuid`),
    );
    const { rows } = await t.query<{ guest: boolean }>(
      "admin",
      "SELECT guest FROM group_memberships WHERE group_id = $1 AND person_id = $2",
      [x.group, x.elsa],
    );
    expect(rows).toEqual([{ guest: true }]);
    const plain = await activity(x, 5 * DAY);
    const called = await activity(x, 6 * DAY);
    await t.query("admin", "UPDATE activities SET invitees_only = true WHERE id = $1", [called]);
    await t.query(
      "admin",
      `INSERT INTO activity_invitees (club_id, activity_id, person_id, invited_by_person_id)
       VALUES ($1, $2, $3, $4)`,
      [x.club, called, x.elsa, x.coach],
    );
    await t.db.withSystem("test", { clubId: x.club }, async (tx) => {
      expect(await participants(tx, plain)).toEqual([]);
      expect(await answerers(tx, plain)).toEqual([x.coach]);
      expect(await participants(tx, called)).toEqual([x.elsa]);
      expect((await answerers(tx, called)).sort()).toEqual([x.elsa, x.coach].sort());
    });
    // A series with only the plain session says nothing to her family.
    const series = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO activity_series (id, club_id, kind, title, slots, starts_on, ends_on, created_by_person_id)
       VALUES ($1, $2, 'training', 'Träning', '[]', current_date, current_date + 60, $3)`,
      [series, x.club, x.coach],
    );
    await t.query(
      "admin",
      `INSERT INTO activity_series_groups (club_id, series_id, group_id) VALUES ($1, $2, $3)`,
      [x.club, series, x.group],
    );
    const run = fanoutTask({ db: t.db, channels: { email: true, push: true } });
    await t.query("admin", "UPDATE activities SET series_id = $1 WHERE id = $2", [series, plain]);
    await run({ kind: "series", clubId: x.club, seriesId: series }, helpers);
    expect(await types(x.anna)).toEqual([]);
    await t.query("admin", "UPDATE activities SET series_id = $1 WHERE id = $2", [series, called]);
    await run({ kind: "series", clubId: x.club, seriesId: series }, helpers);
    expect(await types(x.anna)).toEqual(["series.changed"]);
  });

  it("a section's activity reaches those it is for, and its own leaders lead it (ADR 0101)", async () => {
    const x = await team();
    // The team is below a section with a leader and a member of its board.
    const [section, chief, board, trainer] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
    await t.query(
      "admin",
      `WITH g AS (INSERT INTO groups (id, club_id, kind, name) VALUES ($2, $1, 'section', 'Fotboll'))
       INSERT INTO people (id, given_name, family_name) VALUES ($3, 'Siv', 'Chef'), ($4, 'Bo', 'Styrelse'),
         ($5, 'Tor', 'Tränare')`,
      [x.club, section, chief, board, trainer],
    );
    await t.query(
      "admin",
      `INSERT INTO group_memberships (club_id, group_id, person_id, function, valid_from) VALUES
        ($1, $2, $3, 'head_coach', now() - interval '1 year'),
        ($1, $2, $4, 'member', now() - interval '1 year'),
        ($1, $5, $6, 'head_coach', now() - interval '1 year')`,
      [x.club, section, chief, board, x.group, trainer],
    );
    await t.query("admin", "UPDATE groups SET parent_group_id = $2 WHERE id = $1", [
      x.group,
      section,
    ]);
    const id = await activity(x, 5 * DAY);
    const rows = async (values: string, ...groups: string[]) => {
      await t.query("admin", "DELETE FROM activity_groups WHERE activity_id = $1", [id]);
      await t.query(
        "admin",
        `INSERT INTO activity_groups (club_id, activity_id, group_id, reach) VALUES ${values}`,
        [x.club, id, ...groups],
      );
    };
    const who = () =>
      t.db.withSystem("test", { clubId: x.club }, async (tx) => ({
        name: (await activityFacts(tx, x.club, id))?.group,
        participants: (await participants(tx, id)).sort(),
        answerers: (await answerers(tx, id)).sort(),
        leaders: (await leaders(tx, x.club, id)).sort(),
      }));
    await rows("($1, $2, $3, 'all')", section);
    expect(await who()).toEqual({
      name: "Fotboll",
      participants: [board, x.elsa].sort(),
      answerers: [board, x.elsa, chief, x.coach, trainer].sort(),
      // The team's coach only as the club's manager, its other one not at all.
      leaders: [chief, x.coach].sort(),
    });
    await rows("($1, $2, $3, 'lead'), ($1, $2, $4, 'chosen')", section, x.group);
    expect(await who()).toEqual({
      name: "Fotboll",
      participants: [x.elsa],
      answerers: [x.elsa, chief, x.coach, trainer].sort(),
      // The team's coach only as the club's manager, its other one not at all.
      leaders: [chief, x.coach].sort(),
    });
    await rows("($1, $2, $3, 'own')", section);
    expect(await who()).toMatchObject({ participants: [board], answerers: [board, chief].sort() });
  });

  it("callup.removed: those no longer called up, not the relative", async () => {
    const x = await team();
    const id = await activity(x, 10 * DAY);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "activity.invitees.changed", {
        clubId: x.club,
        activityId: id,
        added: [],
        removed: [x.elsa],
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["callup.removed"]);
    expect(await types(x.gunilla)).toEqual([]);
    expect(await types(x.coach)).toEqual([]);
  });

  it("callup.revoked (P2.10): those told about the schedule, one notice for several sessions", async () => {
    const x = await team();
    const first = await activity(x, 3 * DAY);
    const second = await activity(x, 10 * DAY);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "activity.callup.revoked", {
        clubId: x.club,
        activityIds: [second, first],
        personIds: [x.elsa],
        seriesId: null,
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["callup.revoked"]);
    expect(await types(x.nils)).toEqual(["callup.revoked"]);
    expect(await types(x.gunilla)).toEqual([]);
    expect(await types(x.coach)).toEqual([]);
    // About the first session, with the count; never the reason (free text).
    const { rows } = await t.query<{ params: Record<string, unknown>; subject_id: string }>(
      "admin",
      "SELECT params, subject_id FROM notifications WHERE recipient_person_id = $1",
      [x.anna],
    );
    expect(rows[0]).toMatchObject({ subject_id: first, params: { count: 2 } });
    expect(Object.keys(rows[0]!.params)).not.toContain("reason");
  });

  it("event.published: the audience's guardians who may sign up; event.cancelled: only those registered", async () => {
    const x = await team();
    const published = await event(x);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.changed", {
        clubId: x.club,
        eventId: published,
        change: "published",
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["event.published"]);
    expect(await types(x.mikael)).toEqual(["event.published"]);
    // Nils (receive_messages, no sign_up) and Gunilla do not sign up anyone.
    expect(await types(x.nils)).toEqual([]);
    expect(await types(x.gunilla)).toEqual([]);

    const unregistered = await event(x, { status: "cancelled" });
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.changed", {
        clubId: x.club,
        eventId: unregistered,
        change: "cancelled",
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["event.published"]);
    const registered = await event(x, { status: "cancelled" });
    await registration(x, registered, "confirmed", x.anna);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.changed", {
        clubId: x.club,
        eventId: registered,
        change: "cancelled",
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["event.published", "event.cancelled"]);
    expect(await types(x.nils)).toEqual([]);
  });

  it("event.published for an event sent to some players: only they hear of it (P2.7e)", async () => {
    const x = await team();
    const id = await event(x);
    // Sent to Elsa's teammates but not Elsa: her guardians are not told.
    await t.query("admin", "UPDATE events SET invitees_only = true WHERE id = $1", [id]);
    await t.query(
      "admin",
      `INSERT INTO event_invitees (club_id, event_id, person_id, invited_by_person_id)
       VALUES ($1, $2, $3, $3)`,
      [x.club, id, x.coach],
    );
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.changed", { clubId: x.club, eventId: id, change: "published" }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual([]);
    expect(await types(x.mikael)).toEqual([]);
  });

  it("registrations: a new place or queue tells the other guardian, a removal everyone who may sign up", async () => {
    const x = await team();
    const e = await event(x);
    const confirmed = await registration(x, e, "confirmed", x.anna);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.registration.changed", {
        clubId: x.club,
        eventId: e,
        registrationId: confirmed,
        personId: x.elsa,
      }),
      [handler()],
    );
    expect(await types(x.mikael)).toEqual(["event.registration.confirmed"]);
    // Anna signed up herself.
    expect(await types(x.anna)).toEqual([]);

    const other = await event(x);
    const waiting = await registration(x, other, "waitlisted", x.mikael);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.registration.changed", {
        clubId: x.club,
        eventId: other,
        registrationId: waiting,
        personId: x.elsa,
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["event.registration.waitlisted"]);

    const third = await event(x);
    const removed = await registration(x, third, "removed", x.anna, true);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.registration.changed", {
        clubId: x.club,
        eventId: third,
        registrationId: removed,
        personId: x.elsa,
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual([
      "event.registration.waitlisted",
      "event.registration.removed",
    ]);
    expect(await types(x.nils)).toEqual([]);
    expect(await types(x.gunilla)).toEqual([]);
  });

  it("event.offer.confirmed: a place given from the queue, to the guardians with receive_messages", async () => {
    const x = await team();
    const e = await event(x);
    const reg = await registration(x, e, "confirmed", x.anna);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.offer.made", {
        clubId: x.club,
        eventId: e,
        registrationId: reg,
        personId: x.elsa,
        kind: "confirmed",
      }),
      [handler()],
    );
    for (const p of [x.anna, x.mikael, x.nils]) {
      expect(await types(p)).toEqual(["event.offer.confirmed"]);
    }
    expect(await types(x.gunilla)).toEqual([]);
  });

  it("event.signup.reminder: a day before sign-up closes, those who have not signed up", async () => {
    const x = await team();
    await event(x, { closesInMs: 12 * HOUR });
    const signedUp = await event(x, { closesInMs: 12 * HOUR });
    await registration(x, signedUp, "confirmed", x.anna);
    await event(x, { closesInMs: 5 * DAY });
    const remind = eventRemindersTask({ db: t.db, channels: { email: true, push: true } });
    await remind({}, helpers);
    await remind({}, helpers);
    expect(await types(x.anna)).toEqual(["event.signup.reminder"]);
    expect(await types(x.mikael)).toEqual(["event.signup.reminder"]);
    expect(await types(x.nils)).toEqual([]);
    expect(await types(x.gunilla)).toEqual([]);
  });

  it("duty.reminder and duty.swap (P2.6): those on the shift and the guardians who see their schedule", async () => {
    const x = await team();
    const shift = uuidv7();
    await t.query(
      "admin",
      `WITH dt AS (INSERT INTO duty_types (club_id, name) VALUES ($1, 'Kiosk') RETURNING id)
       INSERT INTO tasks (id, club_id, group_id, kind, title, starts_at, ends_at, duty_type_id)
       SELECT $2, $1, $3, 'duty_shift', 'Kiosk', now() + interval '12 hours',
         now() + interval '14 hours', id FROM dt`,
      [x.club, shift, x.group],
    );
    await t.query(
      "admin",
      `INSERT INTO task_assignments (club_id, task_id, person_id, counts_for_person_id)
       VALUES ($1, $2, $3, $3)`,
      [x.club, shift, x.elsa],
    );
    const remind = dutyRemindersTask({ db: t.db, channels: { email: true, push: true } });
    await remind({}, helpers);
    await remind({}, helpers);
    expect(await types(x.anna)).toEqual(["duty.reminder"]);
    expect(await types(x.mikael)).toEqual(["duty.reminder"]);
    expect(await types(x.nils)).toEqual(["duty.reminder"]);
    expect(await types(x.gunilla)).toEqual([]);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "duty.changed", {
        clubId: x.club,
        kind: "swap_requested",
        shiftId: shift,
        personIds: [x.coach],
      }),
      [handler()],
    );
    expect(await types(x.coach)).toEqual(["duty.swap"]);
  });

  it("sizes.check (P2.11): in the check months, the guardians who act for a child, a teen with a login themselves, once a half-year", async () => {
    const x = await team();
    await t.query("admin", "UPDATE people SET birth_date = '2017-05-01' WHERE id = $1", [x.elsa]);
    await t.query("admin", "UPDATE people SET birth_date = '2011-01-10' WHERE id = $1", [x.nils]);
    await t.query(
      "admin",
      `INSERT INTO club_memberships (club_id, person_id, status) VALUES ($1, $2, 'active'), ($1, $3, 'active')`,
      [x.club, x.elsa, x.nils],
    );
    const at = (iso: string) =>
      sizeChecksTask({ db: t.db, channels: { email: true, push: true }, now: () => new Date(iso) });
    // Not a check month: nothing.
    await at("2026-09-03T10:00:00Z")({}, helpers);
    expect(await types(x.anna)).toEqual([]);
    await at("2026-08-03T10:00:00Z")({}, helpers);
    await at("2026-08-10T10:00:00Z")({}, helpers);
    expect(await types(x.anna)).toEqual(["sizes.check"]);
    expect(await types(x.mikael)).toEqual(["sizes.check"]);
    // The relative and the contact person do not act for Elsa.
    expect(await types(x.gunilla)).toEqual([]);
    // Nils (15, with a login) is asked himself.
    expect(await types(x.nils)).toEqual(["sizes.check"]);
  });

  it("club_creation.decided: the person who asked, nobody else", async () => {
    const x = await team();
    const id = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO club_creation_requests (id, requested_by_person_id, status, name, slug, country)
       VALUES ($1, $2, 'rejected', 'Ny klubb', $3, 'SE')`,
      [id, x.anna, `ny-${id.slice(-8)}`],
    );
    await outbox.dispatch(
      t.db,
      await publish(x.club, "club_creation_request.decided", { requestId: id }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["club_creation.decided"]);
    expect(await types(x.mikael)).toEqual([]);
    expect(await types(x.coach)).toEqual([]);
  });

  it("family.adult_ended: the former guardian, without naming the young person", async () => {
    const x = await team();
    const { rows } = await t.query<{ id: string }>(
      "admin",
      `UPDATE guardianships SET status = 'ended', valid_to = now() WHERE guardian_person_id = $1 AND ward_person_id = $2
       RETURNING id`,
      [x.mikael, x.elsa],
    );
    await outbox.dispatch(
      t.db,
      await publish(x.club, "guardianship.adult.ended", {
        guardianshipId: rows[0]!.id,
        wardPersonId: x.elsa,
      }),
      [handler()],
    );
    const notices = await noticesOf(x.mikael);
    expect(notices.map((n) => [n.type, n.about_person_ids])).toEqual([["family.adult_ended", []]]);
    expect(await types(x.anna)).toEqual([]);
  });
});

describe("privacy notices (P1.8a)", () => {
  it("membership.left reaches the club managers and registrars, about the person", async () => {
    const ids = await team();
    const event = await publish(ids.club, "membership.left", {
      clubId: ids.club,
      personId: ids.elsa,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await noticesOf(ids.coach)).toMatchObject([
      { type: "membership.left", about_person_ids: [ids.elsa] },
    ]);
    expect(await noticesOf(ids.anna)).toEqual([]);
  });

  it("grant.deadline reaches those who lock the club's grant reports, nobody else (P2.7 C)", async () => {
    const ids = await team();
    // Anna is the club's registrar (club.grants.report); the coach manages the club.
    await t.query(
      "admin",
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'registrar')",
      [ids.club, ids.anna],
    );
    const event = await publish(ids.club, "grant.deadline.near", {
      clubId: ids.club,
      pluginId: "se.rf.lok",
      scheme: "lok",
      period: "2026-1",
      deadline: "2026-08-25",
      days: 14,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await types(ids.anna)).toEqual(["grant.deadline"]);
    expect(await types(ids.coach)).toEqual([]);
    expect(await types(ids.mikael)).toEqual([]);
  });

  it("a check that ends soon reaches the person; the weekly follow-up those who follow up (P2.8)", async () => {
    const ids = await team();
    await t.query(
      "admin",
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'registrar')",
      [ids.club, ids.anna],
    );
    const expiring = await publish(ids.club, "background_check.expiring", {
      clubId: ids.club,
      personId: ids.coach,
      expiresOn: "2026-12-31",
      days: 60,
    });
    await outbox.dispatch(t.db, expiring, [handler()]);
    expect(await types(ids.coach)).toEqual(["background_check.expiring"]);
    expect(await types(ids.anna)).toEqual([]);
    const followUp = await publish(ids.club, "background_check.follow_up", {
      clubId: ids.club,
      missing: 1,
      expiring: 1,
      week: "2026-W48",
    });
    await outbox.dispatch(t.db, followUp, [handler()]);
    expect(await types(ids.anna)).toEqual(["background_check.follow_up"]);
    expect(await types(ids.mikael)).toEqual([]);
  });

  it("chat reports reach the safeguarding officers only; a mute reaches the person (P2.1 B)", async () => {
    const ids = await team();
    await t.query(
      "admin",
      `INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'safeguarding_officer')`,
      [ids.club, ids.anna],
    );
    const chat = uuidv7();
    const report = uuidv7();
    const mute = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO chats (id, club_id, kind, name, visibility, has_children)
       VALUES ($2, $1, 'channel', 'F2016', 'open', true)`,
      [ids.club, chat],
    );
    await t.query(
      "admin",
      `INSERT INTO chat_reports (id, club_id, chat_id, reporter_person_id, reason)
       VALUES ($3, $1, $2, $4, 'bullying')`,
      [ids.club, chat, report, ids.elsa],
    );
    await t.query(
      "admin",
      `INSERT INTO chat_mutes (id, club_id, person_id, muted_by_person_id, until)
       VALUES ($3, $1, $2, $4, now() + interval '2 hours')`,
      [ids.club, ids.coach, mute, ids.anna],
    );
    const reported = await publish(ids.club, "chat.report.created", {
      clubId: ids.club,
      reportId: report,
    });
    await outbox.dispatch(t.db, reported, [handler()]);
    expect(await noticesOf(ids.anna)).toMatchObject([
      { type: "chat.report.received", subject_id: report, about_person_ids: [] },
    ]);
    // The club manager is no safeguarding officer.
    expect(await noticesOf(ids.coach)).toEqual([]);
    const muted = await publish(ids.club, "chat.member.muted", {
      clubId: ids.club,
      muteId: mute,
      personId: ids.coach,
    });
    await outbox.dispatch(t.db, muted, [handler()]);
    expect(await noticesOf(ids.coach)).toMatchObject([{ type: "chat.member.muted" }]);
  });

  it("chat.message: once per chat until read, to members whose push is on, never the sender (P2.1 C)", async () => {
    const ids = await team();
    const chat = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO chats (id, club_id, kind, name, visibility, has_children)
       VALUES ($2, $1, 'channel', 'F2016', 'open', true)`,
      [ids.club, chat],
    );
    await t.query(
      "admin",
      `INSERT INTO chat_members (club_id, chat_id, person_id, reason, push) VALUES
         ($1, $2, $3, 'group', 'all'), ($1, $2, $4, 'group', 'all'), ($1, $2, $5, 'group', 'off')`,
      [ids.club, chat, ids.coach, ids.anna, ids.mikael],
    );
    const send = async (body: string) => {
      const { rows } = await t.query<{ id: string }>(
        "admin",
        `INSERT INTO chat_messages (club_id, chat_id, sender_person_id, body)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [ids.club, chat, ids.coach, body],
      );
      const event = await publish(ids.club, "chat.message.created", {
        clubId: ids.club,
        chatId: chat,
        messageId: rows[0]!.id,
      });
      await outbox.dispatch(t.db, event, [handler()]);
      return rows[0]!.id;
    };
    await send("Träning 17");
    const second = await send("Ta med vatten");
    expect(await noticesOf(ids.anna)).toMatchObject([{ type: "chat.message", subject_id: chat }]);
    expect(await noticesOf(ids.coach)).toEqual([]);
    expect(await noticesOf(ids.mikael)).toEqual([]);
    // Once Anna has read, the next message is news again.
    await t.query(
      "admin",
      "UPDATE chat_members SET last_read_message_id = $3 WHERE chat_id = $1 AND person_id = $2",
      [chat, ids.anna, second],
    );
    await send("Matchen flyttad");
    expect(await noticesOf(ids.anna)).toHaveLength(2);
  });

  it("chat.mention: whoever is named, once per chat until they have read it, unless off (P3.44)", async () => {
    const ids = await team();
    const chat = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO chats (id, club_id, kind, name, visibility, has_children)
       VALUES ($2, $1, 'channel', 'F2016', 'open', true)`,
      [ids.club, chat],
    );
    await t.query(
      "admin",
      `INSERT INTO chat_members (club_id, chat_id, person_id, reason, push) VALUES
         ($1, $2, $3, 'group', 'all'), ($1, $2, $4, 'group', 'all'),
         ($1, $2, $5, 'group', 'off'), ($1, $2, $6, 'group', 'mentions')`,
      [ids.club, chat, ids.coach, ids.anna, ids.mikael, ids.nils],
    );
    const name = async (message: string, person: string) => {
      const { rows } = await t.query<{ id: string }>(
        "admin",
        `INSERT INTO chat_message_mentions (club_id, message_id, person_id)
         VALUES ($1, $2, $3) RETURNING id`,
        [ids.club, message, person],
      );
      return rows[0]!.id;
    };
    const send = async (named: string[] = []) => {
      const { rows } = await t.query<{ id: string }>(
        "admin",
        `INSERT INTO chat_messages (club_id, chat_id, sender_person_id, body)
         VALUES ($1, $2, $3, 'Hemlig text') RETURNING id`,
        [ids.club, chat, ids.coach],
      );
      const messageId = rows[0]!.id;
      for (const person of named) await name(messageId, person);
      const event = await publish(ids.club, "chat.message.created", {
        clubId: ids.club,
        chatId: chat,
        messageId,
      });
      await outbox.dispatch(t.db, event, [handler()]);
      return messageId;
    };
    const types = async (person: string) => (await noticesOf(person)).map((n) => n.type).sort();
    const read = (person: string, message: string) =>
      t.query(
        "admin",
        "UPDATE chat_members SET last_read_message_id = $3 WHERE chat_id = $1 AND person_id = $2",
        [chat, person, message],
      );

    await send();
    expect(await types(ids.anna)).toEqual(["chat.message"]);
    expect(await types(ids.nils)).toEqual([]);
    // Named: told although an earlier notice is unread; the writer never, nor who is off.
    await send([ids.anna, ids.nils, ids.mikael, ids.coach]);
    expect(await types(ids.anna)).toEqual(["chat.mention", "chat.message"]);
    expect(await types(ids.nils)).toEqual(["chat.mention"]);
    expect(await types(ids.mikael)).toEqual([]);
    expect(await types(ids.coach)).toEqual([]);
    expect(JSON.stringify(await noticesOf(ids.nils))).not.toMatch(/Hemlig/);
    // Again before they have read it: nothing more, of either kind.
    const last = await send([ids.nils]);
    expect(await types(ids.nils)).toEqual(["chat.mention"]);
    await read(ids.nils, last);
    await read(ids.anna, last);
    // One notice per message: named, so not the ordinary one too.
    await send([ids.anna, ids.nils]);
    expect(await types(ids.nils)).toEqual(["chat.mention", "chat.mention"]);
    expect(await types(ids.anna)).toEqual(["chat.mention", "chat.mention", "chat.message"]);

    // An edit names somebody new in a message they have read: once.
    const fourth = await send();
    await read(ids.nils, fourth);
    const named = {
      clubId: ids.club,
      chatId: chat,
      messageId: fourth,
      mentionIds: [await name(fourth, ids.nils)],
    };
    const edited = await publish(ids.club, "chat.message.named", named);
    await outbox.dispatch(t.db, edited, [handler()]);
    expect(await types(ids.nils)).toHaveLength(3);
    const again = await publish(ids.club, "chat.message.named", named);
    await outbox.dispatch(t.db, again, [handler()]);
    expect(await types(ids.nils)).toHaveLength(3);
  });

  it("document.added reaches the file's audience with guardians who receive messages, not the uploader (P2.2 B)", async () => {
    const ids = await team();
    const { rows: audience } = await t.query<{ id: string }>(
      "admin",
      "INSERT INTO audiences (club_id) VALUES ($1) RETURNING id",
      [ids.club],
    );
    await t.query(
      "admin",
      "INSERT INTO audience_entries (club_id, audience_id, kind, group_id) VALUES ($1, $2, 'group', $3)",
      [ids.club, audience[0]!.id, ids.group],
    );
    const { rows: folder } = await t.query<{ id: string }>(
      "admin",
      `INSERT INTO document_folders (club_id, group_id, name, audience_id)
       VALUES ($1, $2, 'Matchschema', $3) RETURNING id`,
      [ids.club, ids.group, audience[0]!.id],
    );
    const documentId = uuidv7();
    const versionId = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO documents (id, club_id, folder_id, group_id, name, created_by_person_id)
       VALUES ($1, $2, $3, $4, 'Vår.pdf', $5)`,
      [documentId, ids.club, folder[0]!.id, ids.group, ids.coach],
    );
    await t.query(
      "admin",
      `INSERT INTO document_versions (id, club_id, document_id, group_id, number, object_key, file_name,
         size, content_type, status, uploaded_by_person_id, notify)
       VALUES ($1, $2, $3, $4, 1, $6, 'Vår.pdf', 10, 'application/pdf', 'clean', $5, true)`,
      [versionId, ids.club, documentId, ids.group, ids.coach, `documents/x/${versionId}`],
    );
    await t.query(
      "admin",
      "UPDATE documents SET current_version_id = $2, published_at = now(), delete_after = current_date + 5 WHERE id = $1",
      [documentId, versionId],
    );
    const event = await publish(ids.club, "document.published", {
      clubId: ids.club,
      documentId,
      versionId,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    for (const person of [ids.anna, ids.mikael, ids.nils]) {
      expect(await noticesOf(person)).toMatchObject([
        { type: "document.added", subject_id: documentId },
      ]);
    }
    expect(await noticesOf(ids.gunilla)).toEqual([]);
    expect(await noticesOf(ids.coach)).toEqual([]);

    const soon = await publish(ids.club, "document.deletion_soon", {
      clubId: ids.club,
      documentId,
    });
    await outbox.dispatch(t.db, soon, [handler()]);
    expect(await noticesOf(ids.coach)).toMatchObject([
      { type: "document.deletion_soon", subject_id: documentId },
    ]);
  });

  it("assignment.ended reaches the club managers, not the person who stepped down", async () => {
    const ids = await team();
    const event = await publish(ids.club, "assignment.ended", {
      clubId: ids.club,
      personId: ids.anna,
      kind: "group_function",
      groupId: ids.group,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await noticesOf(ids.coach)).toMatchObject([{ type: "assignment.ended" }]);
    expect(await noticesOf(ids.anna)).toEqual([]);
  });

  it("payment.needs_attention reaches whoever manages the club's payments, once per payment or refund", async () => {
    const ids = await team();
    await t.query(
      "admin",
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'treasurer')",
      [ids.club, ids.gunilla],
    );
    const [paymentId, refundId] = [randomUUID(), randomUUID()];
    // Told about the payment, told again, and about a refund of it.
    for (const refund of [null, null, refundId]) {
      const event = await publish(ids.club, "payment.needs_attention", {
        clubId: ids.club,
        paymentId,
        refundId: refund,
      });
      await outbox.dispatch(t.db, event, [handler()]);
    }
    expect(await noticesOf(ids.gunilla)).toMatchObject([
      { type: "payment.needs_attention", subject_id: paymentId },
      { type: "payment.needs_attention", subject_id: paymentId },
    ]);
    // A club manager without that permission, and the members, are not told.
    for (const person of [ids.coach, ids.anna]) expect(await noticesOf(person)).toEqual([]);
  });

  it("a new privacy policy reaches the members and the full guardians of members", async () => {
    const ids = await team();
    await t.query(
      "admin",
      `INSERT INTO club_memberships (club_id, person_id, status) VALUES ($1, $2, 'active'), ($1, $3, 'active')`,
      [ids.club, ids.elsa, ids.coach],
    );
    const policyId = uuidv7();
    const event = await publish(ids.club, "club.privacy_policy.published", {
      clubId: ids.club,
      policyId,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    for (const person of [ids.coach, ids.anna, ids.mikael]) {
      expect(await noticesOf(person)).toMatchObject([{ type: "club.privacy_policy.updated" }]);
    }
    // A relative and a contact person are not told.
    expect(await noticesOf(ids.gunilla)).toEqual([]);
    expect(await noticesOf(ids.nils)).toEqual([]);
  });
});

describe("waiting-list notices (P1.10a)", () => {
  it("waitlist.entry.closed reaches whoever applied, about the applicant, with the reason", async () => {
    const ids = await team();
    // Anna applied for Elsa (no login of her own).
    const { rows } = await t.query<{ id: string }>(
      "admin",
      `INSERT INTO group_waitlist_entries
         (club_id, group_id, person_id, requested_by_person_id, status, closed_reason)
       VALUES ($1, $2, $3, $4, 'removed', 'group_archived') RETURNING id`,
      [ids.club, ids.group, ids.elsa, ids.anna],
    );
    const event = await publish(ids.club, "waitlist.entry.closed", {
      clubId: ids.club,
      entryId: rows[0]!.id,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await noticesOf(ids.anna)).toMatchObject([
      { type: "waitlist.entry.closed", about_person_ids: [ids.elsa] },
    ]);
    const { rows: params } = await t.query<{ params: Record<string, string> }>(
      "admin",
      "SELECT params FROM notifications WHERE recipient_person_id = $1",
      [ids.anna],
    );
    expect(params[0]!.params).toEqual({ group: "F2016", closedReason: "group_archived" });
    expect(await noticesOf(ids.mikael)).toEqual([]);
    expect(await noticesOf(ids.coach)).toEqual([]);
  });

  // P1.10b: recipients per type. Anna applied for Elsa; Mikael is the other
  // full guardian; Gunilla (relative) and Nils (contact person) are not told.
  async function entry(ids: Awaited<ReturnType<typeof team>>, status = "waiting") {
    const { rows } = await t.query<{ id: string }>(
      "admin",
      `INSERT INTO group_waitlist_entries
         (club_id, group_id, person_id, requested_by_person_id, status, offered_at, offer_expires_at)
       VALUES ($1, $2, $3, $4, $5,
         CASE WHEN $5 = 'offered' THEN now() END,
         CASE WHEN $5 IN ('offered', 'expired') THEN now() + interval '3 days' END)
       RETURNING id`,
      [ids.club, ids.group, ids.elsa, ids.anna, status],
    );
    return rows[0]!.id;
  }

  it("waitlist.entry.received reaches the owners of the group or its ancestors, not the managers then", async () => {
    const ids = await team();
    await t.query(
      "admin",
      `INSERT INTO group_owners (club_id, group_id, person_id) VALUES ($1, $2, $3)`,
      [ids.club, ids.group, ids.gunilla],
    );
    const entryId = await entry(ids);
    const event = await publish(ids.club, "waitlist.entry.created", { clubId: ids.club, entryId });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await noticesOf(ids.gunilla)).toMatchObject([
      { type: "waitlist.entry.received", about_person_ids: [ids.elsa], subject_id: ids.group },
    ]);
    expect(await noticesOf(ids.coach)).toEqual([]);
  });

  it.each([
    ["waitlist.entry.created", "waiting", false],
    ["waitlist.offer.expired", "expired", false],
    ["waitlist.admitted", "admitted", false],
    ["waitlist.offer.sent", "offered", true],
  ] as const)(
    "%s reaches the requester (and for offers the full guardians)",
    async (type, status, guardians) => {
      const ids = await team();
      const entryId = await entry(ids, status);
      const event = await publish(ids.club, type, { clubId: ids.club, entryId });
      await outbox.dispatch(t.db, event, [handler()]);
      expect(await noticesOf(ids.anna)).toMatchObject([{ type, about_person_ids: [ids.elsa] }]);
      expect(await noticesOf(ids.mikael)).toHaveLength(guardians ? 1 : 0);
      expect(await noticesOf(ids.gunilla)).toEqual([]);
      expect(await noticesOf(ids.nils)).toEqual([]);
      // P1.14: a new application reaches those who may admit (no owners: the club manager).
      expect((await noticesOf(ids.coach)).map((n) => n.type)).toEqual(
        type === "waitlist.entry.created" ? ["waitlist.entry.received"] : [],
      );
      if (type === "waitlist.offer.sent") {
        const { rows } = await t.query<{ params: Record<string, string> }>(
          "admin",
          "SELECT params FROM notifications WHERE recipient_person_id = $1",
          [ids.anna],
        );
        expect(rows[0]!.params).toMatchObject({ group: "F2016", timeZone: "Europe/Stockholm" });
        expect(rows[0]!.params.deadline).toBeTruthy();
      }
    },
  );
});

describe("announcements (P2.3)", () => {
  /** An announcement of team F2016 by its coach, sent (or scheduled), to the group. */
  async function announcement(
    x: Awaited<ReturnType<typeof team>>,
    options: { channels: string[]; important?: boolean; scheduledAt?: Date } = {
      channels: ["board", "push", "email"],
    },
  ): Promise<string> {
    const audience = uuidv7();
    const id = uuidv7();
    await t.query("admin", "INSERT INTO audiences (id, club_id) VALUES ($1, $2)", [
      audience,
      x.club,
    ]);
    await t.query(
      "admin",
      "INSERT INTO audience_entries (club_id, audience_id, kind, group_id) VALUES ($1, $2, 'group', $3)",
      [x.club, audience, x.group],
    );
    await t.query(
      "admin",
      `INSERT INTO announcements (id, club_id, group_id, audience_id, title, body, channels, important,
         scheduled_at, sent_at, created_by_person_id)
       VALUES ($1, $2, $3, $4, 'Planen är stängd 🎉', 'Ingen träning **tisdag**. ❄️', $5, $6, $7, $8, $9)`,
      [
        id,
        x.club,
        x.group,
        audience,
        `{${options.channels.join(",")}}`,
        options.important ?? false,
        options.scheduledAt ?? null,
        options.scheduledAt ? null : new Date(),
        x.coach,
      ],
    );
    return id;
  }
  const noon = () => {
    const at = new Date();
    at.setUTCHours(11, 0, 0, 0);
    return at;
  };

  it("reaches the group and the guardians who receive messages, never the writer; email has the text", async () => {
    const x = await team();
    const id = await announcement(x);
    const event = await publish(x.club, "announcement.sent", {
      clubId: x.club,
      announcementId: id,
    });
    await outbox.dispatch(t.db, event, [handler(noon())]);
    for (const p of [x.anna, x.mikael, x.nils]) {
      expect((await noticesOf(p)).map((n) => [n.type, n.subject_id])).toEqual([
        ["announcement.sent", id],
      ]);
    }
    expect(await noticesOf(x.gunilla)).toEqual([]);
    expect(await noticesOf(x.coach)).toEqual([]);
    // Anna has the app: push only (no_app); Mikael has none: email at once.
    expect(await deliveriesOf(x.anna)).toEqual([
      { channel: "push", status: "queued", digest: false },
    ]);
    expect(await deliveriesOf(x.mikael)).toEqual([
      { channel: "email", status: "queued", digest: false },
    ]);
    const { rows } = await t.query<{
      recipient_count: number;
      email_count: number;
      push_count: number;
    }>(
      "admin",
      "SELECT recipient_count, email_count, push_count FROM announcements WHERE id = $1",
      [id],
    );
    // Elsa, Anna, Mikael and Nils (the coach wrote it).
    expect(rows[0]).toEqual({ recipient_count: 4, email_count: 2, push_count: 1 });

    const { deps, mail, push } = delivery();
    // Delivered by the same clock the notices were created with.
    const later = new Date(Math.max(Date.now(), noon().getTime()) + 1000);
    await deliverEmails(deps, later);
    const toMikael = mail.sent.find((m) => m.to.includes(x.mikael.slice(-12)))!;
    expect(toMikael.subject).toBe("F2016: Planen är stängd 🎉");
    expect(toMikael.text).toContain("Announcement from F2016");
    expect(toMikael.text).toContain("Ingen träning **tisdag**. ❄️");
    expect(toMikael.headers?.["List-Unsubscribe"]).toBeDefined();
    // Push carries no text of the announcement.
    await deliverPush(deps, later);
    const pushed = JSON.stringify(push.sent);
    expect(pushed).toContain("F2016");
    expect(pushed).not.toContain("Planen");
  });

  it("has of a picture in the text what it shows, and never its address (P3.28)", async () => {
    const x = await team();
    const id = await announcement(x);
    const [described, bare] = [uuidv7(), uuidv7()];
    await t.query("admin", "UPDATE announcements SET body = $2 WHERE id = $1", [
      id,
      `Hit:\n\n![Kartan till hallen](picture:${described})\n\n![](picture:${bare})\n\nVälkomna!`,
    ]);
    const event = await publish(x.club, "announcement.sent", {
      clubId: x.club,
      announcementId: id,
    });
    await outbox.dispatch(t.db, event, [handler(noon())]);
    const { deps, mail, push } = delivery();
    const later = new Date(Math.max(Date.now(), noon().getTime()) + 1000);
    await deliverEmails(deps, later);
    await deliverPush(deps, later);
    const { text } = mail.sent.find((m) => m.to.includes(x.mikael.slice(-12)))!;
    expect(text).toContain(
      "Hit:\n\n[Picture: Kartan till hallen]\n\n[A picture, see the announcement]\n\nVälkomna!",
    );
    expect(text).toContain(`/announcements/${id}`);
    for (const sent of [text, JSON.stringify(push.sent)])
      expect(sent).not.toMatch(new RegExp(`picture:|${described}|${bare}`));
  });

  it("emails an important one whatever the category setting", async () => {
    const x = await team();
    await t.query(
      "admin",
      `UPDATE accounts SET notification_settings = '{"categories":{"announcements":{"email":"never"}}}'
       WHERE person_id = ANY($1)`,
      [[x.anna, x.mikael]],
    );
    const id = await announcement(x, { channels: ["board", "email"], important: true });
    const event = await publish(x.club, "announcement.sent", {
      clubId: x.club,
      announcementId: id,
    });
    await outbox.dispatch(t.db, event, [handler(noon())]);
    expect(await deliveriesOf(x.anna)).toEqual([
      { channel: "email", status: "queued", digest: false },
    ]);
    expect(await deliveriesOf(x.mikael)).toEqual([
      { channel: "email", status: "queued", digest: false },
    ]);
    expect((await noticesOf(x.anna))[0]?.type).toBe("announcement.important");
  });

  it("stops what is not delivered when withdrawn", async () => {
    const x = await team();
    const id = await announcement(x, { channels: ["email"] });
    const sent = await publish(x.club, "announcement.sent", { clubId: x.club, announcementId: id });
    await outbox.dispatch(t.db, sent, [handler(noon())]);
    await t.query("admin", "UPDATE announcements SET withdrawn_at = now() WHERE id = $1", [id]);
    const withdrawn = await publish(x.club, "announcement.withdrawn", {
      clubId: x.club,
      announcementId: id,
    });
    await outbox.dispatch(t.db, withdrawn, [handler(noon())]);
    expect(await deliveriesOf(x.mikael)).toEqual([
      { channel: "email", status: "skipped", digest: false },
    ]);
  });

  it("sends scheduled ones when their time has come", async () => {
    const x = await team();
    const due = await announcement(x, {
      channels: ["board"],
      scheduledAt: new Date(Date.now() - 60_000),
    });
    const later = await announcement(x, {
      channels: ["board"],
      scheduledAt: new Date(Date.now() + DAY),
    });
    expect(await runDueAnnouncements(t.db)).toBeGreaterThanOrEqual(1);
    const { rows } = await t.query<{ id: string; sent: boolean }>(
      "admin",
      "SELECT id, sent_at IS NOT NULL AS sent FROM announcements WHERE id = ANY($1) ORDER BY id",
      [[due, later]],
    );
    expect(new Map(rows.map((r) => [r.id, r.sent]))).toEqual(
      new Map([
        [due, true],
        [later, false],
      ]),
    );
    const { rows: events } = await t.query<{ type: string }>(
      "admin",
      "SELECT type FROM outbox.events WHERE payload->>'announcementId' = $1",
      [due],
    );
    expect(events.map((e) => e.type)).toEqual(["announcement.sent"]);
  });
});

describe("training programmes that a leader gives (P3.38 part B)", () => {
  const typesOf = async (person: string) => (await noticesOf(person)).map((e) => e.type);
  const admin = (text: string, values: unknown[]) => t.query("admin", text, values);
  async function send(type: Parameters<typeof publish>[1], payload: Record<string, string>) {
    await outbox.dispatch(t.db, await publish(payload.clubId!, type, payload), [handler()]);
  }
  /** Given by the coach to the team, or to Elsa alone. */
  async function given(age: number, toOne: boolean) {
    const x = await team();
    await admin(
      "UPDATE people SET birth_date = current_date - make_interval(years => $2, days => 30) WHERE id = $1",
      [x.elsa, age],
    );
    await admin(
      "INSERT INTO club_training_settings (club_id, person_programmes_on) VALUES ($1, true)",
      [x.club],
    );
    await admin(
      `INSERT INTO role_permissions (club_id, role_id, permission)
       SELECT club_id, role_id, 'group.person_programmes.write' FROM group_memberships
       WHERE group_id = $1 AND person_id = $2`,
      [x.group, x.coach],
    );
    const id = uuidv7();
    await admin(
      `INSERT INTO given_programmes (id, club_id, group_id, author_person_id, for_person_id,
         client_id, sealed, sealed_head, readable_until)
       VALUES ($1, $2, $3, $4, $5, $1, 'Hemligt', 'Hemligt',
         CASE WHEN $5::uuid IS NOT NULL THEN current_date + 300 END)`,
      [id, x.club, x.group, x.coach, toOne ? x.elsa : null],
    );
    return { ...x, id, payload: { clubId: x.club, givenProgrammeId: id } };
  }

  it.each([false, true])(
    "tells the person and a child's guardians that there is one, no more (one's own: %s)",
    async (toOne) => {
      const x = await given(15, toOne);
      await send("given_programme.given", x.payload);
      for (const p of [x.anna, x.mikael]) {
        expect(await noticesOf(p)).toMatchObject([
          { type: "given_programme.received", subject_id: x.id, about_person_ids: [x.elsa] },
        ]);
      }
      // Not a relative, a contact person or a leader.
      for (const p of [x.gunilla, x.nils, x.coach]) expect(await typesOf(p)).toEqual([]);
      const { rows } = await t.query<{ found: boolean }>(
        "admin",
        "SELECT bool_or(n::text LIKE '%Hemligt%' OR n.params <> '{}') AS found FROM notifications n WHERE n.subject_id = $1",
        [x.id],
      );
      expect(rows[0]!.found).toBe(false);
    },
  );

  it("tells of a change, but not somebody who put it aside; and no guardian at 18", async () => {
    const x = await given(18, false);
    await send("given_programme.changed", x.payload);
    expect(await typesOf(x.anna)).toEqual([]);
    const y = await given(12, false);
    await send("given_programme.changed", y.payload);
    expect(await typesOf(y.anna)).toEqual(["given_programme.changed"]);
    // Changed again the same day: once is enough. The next day it is told again.
    await send("given_programme.changed", y.payload);
    expect(await typesOf(y.anna)).toHaveLength(1);
    await admin(
      `UPDATE notifications SET dedupe_key = regexp_replace(dedupe_key, '[0-9-]{10}$', '2026-01-01')
       WHERE subject_id = $1`,
      [y.id],
    );
    await send("given_programme.changed", y.payload);
    expect(await typesOf(y.anna)).toHaveLength(2);
    await admin(
      `INSERT INTO given_programme_answers (given_programme_id, person_id, answer,
         answered_by_person_id, by_guardian) VALUES ($1, $2, 'put_aside', $3, true)`,
      [y.id, y.elsa, y.anna],
    );
    await send("given_programme.changed", y.payload);
    expect(await typesOf(y.anna)).toHaveLength(2);
  });

  it("says nothing when it is reported meanwhile; the officers hear, not the one it is about", async () => {
    const x = await given(12, true);
    for (const p of [x.coach, x.nils]) {
      await admin(
        `INSERT INTO club_role_assignments (club_id, person_id, role)
         VALUES ($1, $2, 'safeguarding_officer') ON CONFLICT DO NOTHING`,
        [x.club, p],
      );
    }
    const report = uuidv7();
    await admin(
      `INSERT INTO given_programme_reports (id, club_id, group_id, origin_id, to_one,
         reporter_person_id, reported_person_id, reason, written_at, sealed)
       VALUES ($1, $2, $3, $4, true, $5, $6, 'other', now(), 'Hemligt')`,
      [report, x.club, x.group, x.id, x.anna, x.coach],
    );
    await send("given_programme.given", x.payload);
    await send("given_programme.reported", { clubId: x.club, reportId: report });
    expect(await typesOf(x.anna)).toEqual([]);
    expect(await typesOf(x.nils)).toEqual(["given_programme.reported"]);
    expect(await typesOf(x.coach)).toEqual([]);
  });

  it("goes after its time, and what is reported waits", async () => {
    const [old, reported, young] = [
      await given(15, true),
      await given(15, true),
      await given(15, true),
    ];
    for (const { id } of [old, reported]) {
      await admin(
        "UPDATE given_programmes SET created_at = now() - interval '31 days' WHERE id = $1",
        [id],
      );
    }
    await admin(
      `INSERT INTO given_programme_reports (club_id, origin_id, to_one, reporter_person_id,
         reported_person_id, reason, written_at, sealed)
       VALUES ($1, $2, true, $3, $4, 'other', now(), 'x')`,
      [reported.club, reported.id, reported.anna, reported.coach],
    );
    expect(await cleanUpGivenProgrammes(t.db)).toEqual({ programmes: 1, reports: 0 });
    const { rows } = await t.query<{ id: string }>(
      "admin",
      "SELECT id FROM given_programmes WHERE id = ANY($1)",
      [[old.id, reported.id, young.id]],
    );
    expect(rows.map((r) => r.id).sort()).toEqual([reported.id, young.id].sort());
  });
});

describe("sharing workouts with a team's leaders (P3.25 part D)", () => {
  /** The club has it on; Elsa's share, chosen by Anna, with the coach known; a workout of hers. */
  async function sharing(age = 10) {
    const x = await team();
    const [share, workout] = [uuidv7(), uuidv7()];
    const admin = (text: string, values: unknown[]) => t.query("admin", text, values);
    await admin(
      "UPDATE people SET birth_date = current_date - make_interval(years => $2, days => 30) WHERE id = $1",
      [x.elsa, age],
    );
    await admin("INSERT INTO club_training_settings (club_id, sharing_on) VALUES ($1, true)", [
      x.club,
    ]);
    await admin(
      "INSERT INTO training_consents (person_id, text_version, consented_by_person_id) VALUES ($1, 4, $2)",
      [x.elsa, x.anna],
    );
    await admin(
      `INSERT INTO workout_shares (id, person_id, group_id, scope, kinds, text_version,
         chosen_by_person_id, by_guardian, known_leaders)
       VALUES ($1, $2, $3, 'all', '{basic}', 1, $4, $5, ARRAY[$6::uuid])`,
      [share, x.elsa, x.group, x.anna, age < 13, x.coach],
    );
    await admin(
      `INSERT INTO workouts (id, person_id, client_id, form, started_at, time_zone)
       VALUES ($1, $2, $1, 'run', now(), 'Europe/Stockholm')`,
      [workout, x.elsa],
    );
    const comment = async (author: string, writtenAs: string) => {
      const id = uuidv7();
      await admin(
        `INSERT INTO workout_comments (id, workout_id, person_id, group_id, author_person_id,
           written_as, by_adult, sealed) VALUES ($1, $2, $3, $4, $5, $6, true, 'Hemligt')`,
        [id, workout, x.elsa, x.group, author, writtenAs],
      );
      await send("workout_comment.written", { clubId: x.club, commentId: id });
      return id;
    };
    return { ...x, admin, share, workout, comment };
  }
  const typesOf = async (person: string) => (await noticesOf(person)).map((e) => e.type);
  async function send(type: Parameters<typeof publish>[1], payload: Record<string, string>) {
    await outbox.dispatch(t.db, await publish(payload.clubId!, type, payload), [handler()]);
  }
  /** The outbox events of a type that the club has. */
  const events = async (club: string, type: string) =>
    (
      await t.query<{ payload: Record<string, string> }>(
        "admin",
        "SELECT payload FROM outbox.events WHERE type = $2 AND payload->>'clubId' = $1",
        [club, type],
      )
    ).rows.map((r) => r.payload);

  it("says once that somebody new leads the team, to the person and a child's guardians", async () => {
    const x = await sharing();
    expect(await publishNewLeaders(t.db, x.club)).toBe(0);
    const added = uuidv7();
    await x.admin("INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Ny', 'Ledare')", [
      added,
    ]);
    await x.admin(
      `INSERT INTO group_memberships (club_id, group_id, person_id, function)
       VALUES ($1, $2, $3, 'assistant_coach')`,
      [x.club, x.group, added],
    );
    // A look at another club finds nothing.
    expect(await publishNewLeaders(t.db, uuidv7())).toBe(0);
    expect(await publishNewLeaders(t.db, x.club)).toBe(1);
    expect(await publishNewLeaders(t.db, null)).toBe(0);
    const [event] = await events(x.club, "workout_share.new_leader");
    expect(event).toEqual({ clubId: x.club, shareId: x.share });
    await send("workout_share.new_leader", event!);
    for (const p of [x.anna, x.mikael]) {
      expect(await noticesOf(p)).toMatchObject([
        { type: "workout_share.new_leader", about_person_ids: [x.elsa] },
      ]);
    }
    // Not to a relative, a contact person or the leaders.
    for (const p of [x.gunilla, x.nils, x.coach]) expect(await typesOf(p)).toEqual([]);
  });

  it("does not look for new leaders when the club has it off or the choice has ended", async () => {
    for (const end of [
      "UPDATE club_training_settings SET sharing_on = false WHERE club_id = $1",
      `UPDATE people SET birth_date = current_date - interval '14 years' WHERE id IN
         (SELECT person_id FROM group_memberships WHERE club_id = $1 AND function = 'member')`,
    ]) {
      const x = await sharing();
      await x.admin("UPDATE workout_shares SET known_leaders = '{}' WHERE id = $1", [x.share]);
      await x.admin(end, [x.club]);
      expect(await publishNewLeaders(t.db, x.club)).toBe(0);
    }
  });

  it("tells the person and the guardians of a leader's comment, and the leader of an answer", async () => {
    const x = await sharing();
    // Nobody has written there yet: an answer is told to no leader.
    await x.comment(x.anna, "guardian");
    expect(await typesOf(x.coach)).toEqual([]);
    expect(await typesOf(x.mikael)).toEqual(["workout_comment.received"]);
    expect(await typesOf(x.anna)).toEqual([]);

    await x.comment(x.coach, "leader");
    expect(await noticesOf(x.anna)).toMatchObject([
      { type: "workout_comment.received", subject_id: x.workout, about_person_ids: [x.elsa] },
    ]);
    for (const p of [x.gunilla, x.nils, x.coach]) expect(await typesOf(p)).toEqual([]);
    await x.comment(x.anna, "guardian");
    expect(await typesOf(x.coach)).toEqual(["workout_comment.answered"]);
    // No longer a leader there: not told.
    await x.admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [x.coach]);
    await x.comment(x.elsa, "person");
    expect(await typesOf(x.coach)).toEqual(["workout_comment.answered"]);

    const { rows } = await t.query<{ found: boolean }>(
      "admin",
      "SELECT bool_or(n::text LIKE '%Hemligt%') AS found FROM notifications n",
    );
    expect(rows[0]!.found).toBe(false);
  });

  it("tells no guardian of somebody who is 18", async () => {
    const x = await sharing(18);
    await x.comment(x.coach, "leader");
    expect(await typesOf(x.anna)).toEqual([]);
  });

  it("brings a report to the safeguarding officers, never to the one it is about", async () => {
    const x = await sharing();
    // The coach manages the club, and handles reports with the officer.
    for (const p of [x.coach, x.nils]) {
      await x.admin(
        `INSERT INTO club_role_assignments (club_id, person_id, role)
         VALUES ($1, $2, 'safeguarding_officer') ON CONFLICT DO NOTHING`,
        [x.club, p],
      );
    }
    const comment = await x.comment(x.coach, "leader");
    const report = uuidv7();
    await x.admin(
      `INSERT INTO workout_comment_reports (id, club_id, group_id, comment_id, reporter_person_id,
         reported_person_id, reason, written_at, sealed)
       VALUES ($1, $2, $3, $4, $5, $6, 'other', now(), 'Hemligt')`,
      [report, x.club, x.group, comment, x.anna, x.coach],
    );
    await send("workout_comment.reported", { clubId: x.club, reportId: report });
    expect(await typesOf(x.nils)).toEqual(["workout_comment.reported"]);
    expect(await typesOf(x.coach)).toEqual([]);
  });

  it("tells those a tip is for who use it, and cleans up after 12 months", async () => {
    const x = await sharing();
    const tip = async (daysAgo: number, everyone = true) => {
      const id = uuidv7();
      await x.admin(
        `INSERT INTO workout_tips (id, club_id, group_id, author_person_id, everyone, form, title,
           from_day, until_day)
         VALUES ($1, $2, $3, $4, $5, 'run', 'Tips', current_date - $6::int, current_date - $6::int)`,
        [id, x.club, x.group, x.coach, everyone, daysAgo],
      );
      return id;
    };
    const [shown, forNobody] = [await tip(0), await tip(0, false)];
    await send("training_tip.sent", { clubId: x.club, tipId: forNobody });
    expect(await typesOf(x.anna)).toEqual([]);
    await send("training_tip.sent", { clubId: x.club, tipId: shown });
    expect(await noticesOf(x.anna)).toMatchObject([
      { type: "training_tip.received", about_person_ids: [x.elsa] },
    ]);
    for (const p of [x.coach, x.gunilla, x.nils]) expect(await typesOf(p)).toEqual([]);

    const [old, recent] = [await tip(400), await tip(300)];
    const reportOf = async (closedDaysAgo: number | null) => {
      const id = uuidv7();
      await x.admin(
        `INSERT INTO workout_comment_reports (id, club_id, group_id, reporter_person_id,
           reported_person_id, reason, written_at, sealed, status, outcome, closed_at)
         VALUES ($1, $2, $3, $4, $5, 'other', now(), 'x', $6, $7,
           now() - make_interval(days => $8::int))`,
        [
          ...[id, x.club, x.group, x.anna, x.coach],
          ...(closedDaysAgo === null
            ? ["open", null, null]
            : ["closed", "no_action", closedDaysAgo]),
        ],
      );
      return id;
    };
    const [closed, kept, open] = [await reportOf(400), await reportOf(300), await reportOf(null)];
    expect(await cleanUpWorkoutSharing(t.db)).toBe(2);
    const { rows } = await t.query<{ id: string }>(
      "admin",
      `SELECT id FROM workout_tips WHERE club_id = $1
       UNION ALL SELECT id FROM workout_comment_reports WHERE club_id = $1`,
      [x.club],
    );
    const left = rows.map((r) => r.id);
    expect(left).toEqual(expect.arrayContaining([recent, shown, kept, open]));
    expect(left).not.toContain(old);
    expect(left).not.toContain(closed);
  });
});

describe("plans for one person's development (P3.41)", () => {
  const PLAN = "development_plan";
  /** Club and team use plans; Elsa has an open one that Anna said yes to, with the coach known. */
  async function planned(age = 10) {
    const x = await team();
    const plan = uuidv7();
    const admin = <R extends Record<string, unknown>>(text: string, values: unknown[]) =>
      t.query<R>("admin", text, values);
    const setAge = (years: number) =>
      admin(
        "UPDATE people SET birth_date = current_date - make_interval(years => $2, days => 30) WHERE id = $1",
        [x.elsa, years],
      );
    await setAge(age);
    await admin(
      "INSERT INTO accounts (person_id, email, email_verified_at, locale) VALUES ($1, $2, now(), 'sv')",
      [x.elsa, `p-${x.elsa.slice(-12)}@example.test`],
    );
    await admin(
      `INSERT INTO club_memberships (club_id, person_id, status, valid_from)
       VALUES ($1, $2, 'active', now() - interval '5 years')`,
      [x.club, x.elsa],
    );
    await admin(
      `INSERT INTO development_plan_switches (club_id, group_id, is_on)
       VALUES ($1, NULL, true), ($1, $2, true)`,
      [x.club, x.group],
    );
    await admin(
      `INSERT INTO development_plans (id, club_id, person_id, guardian_yes_at, guardian_yes_text,
         guardian_yes_by_person_id, person_yes_at, person_yes_text, opened_at)
       VALUES ($1, $2, $3, now(), 1, $4, CASE WHEN $5 THEN now() END, CASE WHEN $5 THEN 1 END, now())`,
      [plan, x.club, x.elsa, x.anna, age >= 13],
    );
    await admin(
      `INSERT INTO development_plan_groups (club_id, plan_id, person_id, group_id,
         chosen_by_person_id, known_leaders) VALUES ($1, $2, $3, $4, $5, ARRAY[$6::uuid])`,
      [x.club, plan, x.elsa, x.group, x.anna, x.coach],
    );
    const send = async (
      type:
        | "offered"
        | "waiting"
        | "written"
        | "message_written"
        | "adult"
        | "followup_day"
        | "new_leader"
        | "turned_off",
      payload: Record<string, string | null>,
    ) => {
      const all = { clubId: x.club, ...payload };
      await outbox.dispatch(t.db, await publish(x.club, `${PLAN}.${type}`, all), [handler()]);
    };
    const typesOf = async (person: string) =>
      (await noticesOf(person)).map((e) => e.type.replace(`${PLAN}.`, ""));
    const events = async (type: string) =>
      (
        await admin<{ payload: Record<string, string> }>(
          "SELECT payload FROM outbox.events WHERE type = $2 AND payload->>'clubId' = $1",
          [x.club, `${PLAN}.${type}`],
        )
      ).rows.map((r) => r.payload);
    return { ...x, plan, admin, setAge, send, typesOf, events };
  }

  it("tells everybody else who reads that something is new, once a day, without the words", async () => {
    const x = await planned();
    for (let n = 0; n < 2; n++) await x.send("written", { planId: x.plan, byPersonId: x.coach });
    for (const p of [x.anna, x.mikael]) {
      expect(await noticesOf(p)).toMatchObject([
        { type: "development_plan.news", subject_id: x.plan, about_person_ids: [x.elsa] },
      ]);
    }
    expect(await x.typesOf(x.elsa)).toEqual(["news"]);
    for (const p of [x.coach, x.gunilla, x.nils]) expect(await x.typesOf(p)).toEqual([]);
    await x.send("written", { planId: x.plan, byPersonId: x.anna });
    expect(await noticesOf(x.coach)).toMatchObject([
      { type: "development_plan.leader_news", about_person_ids: [] },
    ]);
    const { rows } = await x.admin<{ found: boolean }>(
      "SELECT bool_or(n::text LIKE '%Lindqvist%' OR params::text <> '{}') AS found FROM notifications n WHERE type LIKE 'development_plan.%' AND club_id = $1",
      [x.club],
    );
    expect(rows[0]!.found).toBe(false);
  });

  /** Something in the plan's conversation, by the coach; the words are not opened here. */
  async function talking(x: Awaited<ReturnType<typeof planned>>) {
    const chat = uuidv7();
    await x.admin(
      "INSERT INTO chats (id, club_id, kind, has_children) VALUES ($1, $2, 'development', true)",
      [chat, x.club],
    );
    await x.admin("UPDATE development_plans SET chat_id = $2 WHERE id = $1", [x.plan, chat]);
    const say = async (by = x.coach) => {
      const id = uuidv7();
      await x.admin(
        `INSERT INTO chat_messages (id, club_id, chat_id, sender_person_id, body, sealed)
         VALUES ($1, $2, $3, $4, '', 'sealed')`,
        [id, x.club, chat, by],
      );
      return id;
    };
    return { chat, say };
  }

  it("tells the others of a message with the same words, once until they have read further", async () => {
    const x = await planned();
    const { say } = await talking(x);
    const written = async (messageId: string, by = x.coach) =>
      x.send("message_written", { planId: x.plan, messageId, byPersonId: by });
    const first = await say();
    await written(first);
    await written(await say());
    for (const p of [x.anna, x.mikael]) {
      const { rows } = await t.query(
        "admin",
        "SELECT type, subject_type, subject_id FROM notifications WHERE recipient_person_id = $1",
        [p],
      );
      expect(rows).toEqual([
        {
          type: "development_plan.news",
          subject_type: "development_conversation",
          subject_id: x.plan,
        },
      ]);
    }
    for (const p of [x.coach, x.gunilla, x.nils]) expect(await x.typesOf(p)).toEqual([]);
    await x.admin(
      `INSERT INTO development_plan_reads (club_id, plan_id, person_id, last_read_message_id)
       VALUES ($1, $2, $3, $4)`,
      [x.club, x.plan, x.anna, first],
    );
    await written(await say());
    expect(await x.typesOf(x.anna)).toEqual(["news", "news"]);
    expect(await x.typesOf(x.mikael)).toEqual(["news"]);
    // Taken back before anybody was told: nobody is.
    const gone = await say(x.anna);
    await x.admin(
      "UPDATE chat_messages SET hidden_at = now(), hidden_by_person_id = $2, hidden_reason = 'sender' WHERE id = $1",
      [gone, x.anna],
    );
    await written(gone, x.anna);
    expect(await x.typesOf(x.coach)).toEqual([]);
    await written(await say(x.anna), x.anna);
    expect(await x.typesOf(x.coach)).toEqual(["leader_news"]);
  });

  it("never tells the one a report is about, though they are a safeguarding officer", async () => {
    const x = await planned();
    const { chat, say } = await talking(x);
    for (const p of [x.coach, x.nils]) {
      await x.admin(
        `INSERT INTO club_role_assignments (club_id, person_id, role)
         VALUES ($1, $2, 'safeguarding_officer') ON CONFLICT DO NOTHING`,
        [x.club, p],
      );
    }
    const report = uuidv7();
    await x.admin(
      `INSERT INTO chat_reports (id, club_id, chat_id, message_id, reporter_person_id,
         reported_person_id, reason) VALUES ($1, $2, $3, $4, $5, $6, 'unsafe_contact')`,
      [report, x.club, chat, await say(), x.elsa, x.coach],
    );
    const payload = { clubId: x.club, reportId: report };
    await outbox.dispatch(t.db, await publish(x.club, "chat.report.created", payload), [handler()]);
    expect(await x.typesOf(x.nils)).toEqual(["chat.report.received"]);
    expect(await x.typesOf(x.coach)).toEqual([]);
  });

  it("tells whoever turns 18 once that the guardians read it no longer", async () => {
    const x = await planned(17);
    await x.admin(
      "UPDATE development_plans SET created_at = now() - interval '1 year' WHERE id = $1",
      [x.plan],
    );
    expect(await tellTheAdults(t.db)).toBe(0);
    await x.setAge(18);
    expect(await tellTheAdults(t.db)).toBe(1);
    expect(await tellTheAdults(t.db)).toBe(0);
    expect(await x.events("adult")).toEqual([{ clubId: x.club, planId: x.plan }]);
    await x.send("adult", { planId: x.plan });
    expect(await x.typesOf(x.elsa)).toEqual(["adult"]);
    for (const p of [x.anna, x.mikael, x.coach]) expect(await x.typesOf(p)).toEqual([]);
  });

  describe("the day for the next follow-up (part C)", () => {
    const choose = (x: Awaited<ReturnType<typeof planned>>, days: number) =>
      x.admin(
        `UPDATE development_plans SET next_chosen_on = d - 9, next_on = d FROM
           (SELECT (now() AT TIME ZONE 'Europe/Stockholm')::date + $2::int AS d) t WHERE id = $1`,
        [x.plan, days],
      );
    /** The daily job, and what it has published for this club. */
    const daily = async (x: Awaited<ReturnType<typeof planned>>, tell = true) => {
      await x.admin("DELETE FROM outbox.events WHERE type = $2 AND payload->>'clubId' = $1", [
        x.club,
        `${PLAN}.followup_day`,
      ]);
      await publishFollowupDays(t.db, tell);
      const due = await x.events("followup_day");
      for (const { planId, day } of due)
        await x.send("followup_day", { planId: planId!, day: day! });
      return due.length;
    };

    it("is told once to both sides on that day, in fixed words about nothing in the plan", async () => {
      const x = await planned();
      await choose(x, 1);
      expect(await daily(x)).toBe(0);
      await choose(x, 0);
      expect(await daily(x)).toBe(1);
      expect(await daily(x)).toBe(1);
      for (const p of [x.anna, x.mikael]) {
        expect(await noticesOf(p)).toMatchObject([
          { type: "development_plan.followup", subject_id: x.plan, about_person_ids: [x.elsa] },
        ]);
      }
      expect(await x.typesOf(x.elsa)).toEqual(["followup"]);
      expect(await noticesOf(x.coach)).toMatchObject([
        { type: "development_plan.leader_followup", about_person_ids: [] },
      ]);
      for (const p of [x.gunilla, x.nils]) expect(await x.typesOf(p)).toEqual([]);
      const { rows } = await x.admin<{ found: boolean }>(
        `SELECT bool_or(n::text LIKE '%Lindqvist%' OR params::text <> '{}') AS found
         FROM notifications n WHERE type LIKE 'development_plan.%' AND club_id = $1`,
        [x.club],
      );
      expect(rows[0]!.found).toBe(false);
    });

    it("is not told of when it was moved, or the follow-up done, before the notice", async () => {
      const x = await planned();
      await choose(x, 0);
      await publishFollowupDays(t.db, true);
      const [due] = await x.events("followup_day");
      await choose(x, 5);
      await x.send("followup_day", { planId: x.plan, day: due!.day! });
      await x.admin(
        "UPDATE development_plans SET next_on = NULL, next_chosen_on = NULL WHERE id = $1",
        [x.plan],
      );
      await x.send("followup_day", { planId: x.plan, day: due!.day! });
      expect(await daily(x)).toBe(0);
      for (const p of [x.elsa, x.anna, x.mikael, x.coach]) expect(await x.typesOf(p)).toEqual([]);
    });

    it("reaches nobody who does not read the plan now", async () => {
      // From 18 the guardians do not, and a leader who has stopped does not.
      const grown = await planned(18);
      await choose(grown, 0);
      await grown.admin(
        "UPDATE group_memberships SET valid_to = now() WHERE person_id = $1 AND group_id = $2",
        [grown.coach, grown.group],
      );
      expect(await daily(grown)).toBe(1);
      expect(await grown.typesOf(grown.elsa)).toEqual(["followup"]);
      for (const p of [grown.anna, grown.mikael, grown.coach])
        expect(await grown.typesOf(p)).toEqual([]);

      // Turned off by the team, by the club, or waiting for a yes: nobody.
      const x = await planned();
      await choose(x, 0);
      for (const [off, on] of [
        [
          "UPDATE development_plan_switches SET is_on = false, off_since = now() WHERE club_id = $1 AND group_id IS NOT NULL",
          "UPDATE development_plan_switches SET is_on = true, off_since = NULL WHERE club_id = $1",
        ],
        [
          "UPDATE development_plan_switches SET is_on = false, off_since = now() WHERE club_id = $1 AND group_id IS NULL",
          "UPDATE development_plan_switches SET is_on = true, off_since = NULL WHERE club_id = $1",
        ],
        [
          "UPDATE development_plans SET status = 'ended', ended_at = now() WHERE club_id = $1",
          "UPDATE development_plans SET status = 'open', ended_at = NULL WHERE club_id = $1",
        ],
      ]) {
        await x.admin(off!, [x.club]);
        expect(await daily(x)).toBe(0);
        await x.admin(on!, [x.club]);
      }
      await x.setAge(14);
      expect(await daily(x)).toBe(0);
      await x.setAge(10);
      // And where the installation has plans off.
      expect(await daily(x, false)).toBe(0);
      for (const p of [x.elsa, x.anna, x.coach]) expect(await x.typesOf(p)).toEqual([]);
      expect(await daily(x)).toBe(1);
    });
  });

  it("asks those whose yes is missing, and nobody else", async () => {
    const x = await planned();
    await x.setAge(13);
    expect(await askTheThirteen(t.db)).toBe(1);
    expect(await askTheThirteen(t.db)).toBe(0);
    expect(await x.events("waiting")).toEqual([{ clubId: x.club, planId: x.plan }]);
    await x.send("waiting", { planId: x.plan });
    expect(await x.typesOf(x.elsa)).toEqual(["waiting"]);
    for (const p of [x.anna, x.mikael, x.coach]) expect(await x.typesOf(p)).toEqual([]);
    // The leaders wait: what is written now is not told to them.
    await x.send("written", { planId: x.plan, byPersonId: x.elsa });
    expect(await x.typesOf(x.coach)).toEqual([]);
  });

  it("brings an offer to a child's guardians, and to somebody from 13 as well", async () => {
    for (const [age, own] of [
      [10, []],
      [15, ["offered"]],
      [18, ["offered"]],
    ] as [number, string[]][]) {
      const x = await planned(age);
      const [offer, declined] = [uuidv7(), uuidv7()];
      for (const [id, by, at] of [
        [offer, x.coach, null],
        [declined, x.nils, new Date()],
      ]) {
        await x.admin(
          `INSERT INTO development_plan_offers (id, club_id, group_id, person_id,
             offered_by_person_id, declined_at) VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, x.club, x.group, x.elsa, by, at],
        );
      }
      await x.send("offered", { offerId: declined });
      await x.send("offered", { offerId: offer });
      expect(await x.typesOf(x.elsa)).toEqual(own);
      for (const p of [x.anna, x.mikael]) {
        expect(await x.typesOf(p)).toEqual(age < 18 ? ["offered"] : []);
      }
      for (const p of [x.gunilla, x.nils, x.coach]) expect(await x.typesOf(p)).toEqual([]);
    }
  });

  it("goes to the guardians, or to the person who has none, when the birth date is missing", async () => {
    for (const alone of [false, true]) {
      const x = await planned();
      await x.admin("UPDATE people SET birth_date = NULL WHERE id = $1", [x.elsa]);
      if (alone) {
        await x.admin(
          "UPDATE guardianships SET status = 'ended', valid_to = now() WHERE ward_person_id = $1",
          [x.elsa],
        );
      }
      const offer = uuidv7();
      await x.admin(
        `INSERT INTO development_plan_offers (id, club_id, group_id, person_id, offered_by_person_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [offer, x.club, x.group, x.elsa, x.coach],
      );
      await x.send("offered", { offerId: offer });
      // Nobody can say yes yet, and no leader is told of what they do not read.
      await x.send("waiting", { planId: x.plan });
      await x.send("written", { planId: x.plan, byPersonId: x.elsa });
      expect(await x.typesOf(x.elsa)).toEqual(alone ? ["offered"] : []);
      for (const p of [x.anna, x.mikael]) {
        expect(await x.typesOf(p)).toEqual(alone ? [] : ["offered", "news"]);
      }
      expect(await askTheThirteen(t.db)).toBe(0);
      for (const p of [x.coach, x.gunilla, x.nils]) expect(await x.typesOf(p)).toEqual([]);
    }
  });

  it("says once that somebody new reads it", async () => {
    const x = await planned();
    expect(await publishNewPlanLeaders(t.db, x.club)).toBe(0);
    const added = uuidv7();
    await x.admin("INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Ny', 'Ledare')", [
      added,
    ]);
    await x.admin(
      `INSERT INTO group_memberships (club_id, group_id, person_id, function)
       VALUES ($1, $2, $3, 'assistant_coach')`,
      [x.club, x.group, added],
    );
    expect(await publishNewPlanLeaders(t.db, uuidv7())).toBe(0);
    expect(await publishNewPlanLeaders(t.db, x.club)).toBe(1);
    expect(await publishNewPlanLeaders(t.db, null)).toBe(0);
    await x.send("new_leader", { planId: x.plan });
    for (const p of [x.elsa, x.anna, x.mikael]) expect(await x.typesOf(p)).toEqual(["new_leader"]);
    for (const p of [x.coach, added]) expect(await x.typesOf(p)).toEqual([]);
  });

  it("says that it is turned off, when it still is, to those who can download it", async () => {
    const x = await planned();
    await x.send("turned_off", { groupId: x.group });
    expect(await x.typesOf(x.anna)).toEqual([]);
    await x.admin(
      "UPDATE development_plan_switches SET is_on = false, off_since = now() WHERE group_id = $1",
      [x.group],
    );
    await x.send("turned_off", { groupId: x.group });
    for (const p of [x.elsa, x.anna, x.mikael]) expect(await x.typesOf(p)).toEqual(["turned_off"]);
    expect(await x.typesOf(x.coach)).toEqual([]);
  });

  it("deletes what the retention periods end, and nothing before", async () => {
    const there = async (x: Awaited<ReturnType<typeof planned>>) =>
      (await x.admin("SELECT 1 FROM development_plans WHERE id = $1", [x.plan])).rows.length === 1;
    // A change that starts the clock, and how many days it takes.
    const cases: [string, string, number][] = [
      ["ended", "UPDATE development_plans SET status = 'ended', ended_at = $2 WHERE id = $1", 30],
      [
        "never open",
        "UPDATE development_plans SET opened_at = NULL, created_at = $2 WHERE id = $1",
        30,
      ],
      [
        "the club's switch",
        `UPDATE development_plan_switches SET is_on = false, off_since = $2 WHERE group_id IS NULL
           AND club_id = (SELECT club_id FROM development_plans WHERE id = $1)`,
        90,
      ],
      [
        "the team's switch",
        `UPDATE development_plan_switches SET is_on = false, off_since = $2 WHERE group_id IN
           (SELECT group_id FROM development_plan_groups WHERE plan_id = $1)`,
        90,
      ],
      [
        "left the club",
        `WITH p AS (UPDATE development_plans SET created_at = now() - interval '4 years'
             WHERE id = $1 RETURNING person_id),
           m AS (UPDATE club_memberships SET status = 'left', valid_to = $2 WHERE person_id IN (SELECT person_id FROM p))
         UPDATE group_memberships SET valid_from = now() - interval '4 years', valid_to = $2 WHERE person_id IN (SELECT person_id FROM p)`,
        366,
      ],
    ];
    for (const [name, change, days] of cases) {
      const x = await planned();
      const before = (n: number) => new Date(Date.now() - n * 86_400_000);
      await x.admin(change, [x.plan, before(days - 2)]);
      await cleanUpDevelopmentPlans(t.db);
      expect(await there(x), `${name}, before`).toBe(true);
      await x.admin(change, [x.plan, before(days + 2)]);
      await cleanUpDevelopmentPlans(t.db);
      expect(await there(x), `${name}, after`).toBe(false);
    }
    // Nothing written is older than three years, an offer than 30 days, a draft than 14.
    const x = await planned();
    const rows: [string, string, string][] = [
      ["3 years 1 day", "2 years 11 months", "followups"],
      ["3 years 1 day", "2 years 11 months", "goals"],
      ["31 days", "29 days", "plan_offers"],
      ["15 days", "13 days", "drafts"],
    ];
    for (const [old, recent, table] of rows) {
      for (const [n, ago] of [old, recent].entries()) {
        const by = n === 0 ? x.coach : x.nils;
        const at = `now() - '${ago}'::interval`;
        const [columns, values] = {
          followups: [
            "author_person_id, written_as, day, sealed, created_at",
            `'${by}', 'leader', current_date, '${ago}', ${at}`,
          ],
          goals: [
            "proposed_by_person_id, proposed_as, status, sealed, written_at",
            `'${by}', 'leader', 'proposed', '${ago}', ${at}`,
          ],
          plan_offers: [
            "group_id, person_id, offered_by_person_id, created_at",
            `'${x.group}', '${x.elsa}', '${by}', ${at}`,
          ],
          drafts: ["author_person_id, sealed, created_at", `'${by}', '${ago}', ${at}`],
        }[table]!;
        const plan = table === "plan_offers" ? ["", ""] : ["plan_id, ", `'${x.plan}', `];
        await x.admin(
          `INSERT INTO development_${table} (club_id, ${plan[0]}${columns}) VALUES ($1, ${plan[1]}${values})`,
          [x.club],
        );
      }
      await cleanUpDevelopmentPlans(t.db);
      const { rows: left } = await x.admin(
        `SELECT 1 FROM development_${table} WHERE club_id = $1`,
        [x.club],
      );
      expect(left, table).toHaveLength(1);
    }
  });
});

describe("film for the team's own learning (P4.1)", () => {
  /** F2016 films with a reason why; Liv plays there too and has an account; a training that was. */
  async function filmed() {
    const x = await team();
    const [liv, film] = [uuidv7(), uuidv7()];
    await t.query(
      "admin",
      "INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Liv', 'Lund')",
      [liv],
    );
    await t.query(
      "admin",
      "INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())",
      [liv, `p-${liv.slice(-12)}@example.test`],
    );
    await t.query(
      "admin",
      `INSERT INTO group_memberships (club_id, group_id, person_id, function, valid_from)
       VALUES ($1, $2, $3, 'member', now() - interval '1 year')`,
      [x.club, x.group, liv],
    );
    await t.query(
      "admin",
      `INSERT INTO video_settings (club_id, group_id, learning_on, under_age_reason)
       VALUES ($1, NULL, true, NULL), ($1, $2, true, 'Vi har pratat om det')`,
      [x.club, x.group],
    );
    const training = await activity(x, -2 * HOUR);
    await t.query(
      "admin",
      `INSERT INTO films (id, club_id, activity_id, made_by_person_id, content_type, size, seconds,
         state, codec, keep_until)
       VALUES ($1, $2, $3, $4, 'video/mp4', 100, 5, 'ready', 'h264', current_date + 90)`,
      [film, x.club, training, x.nils],
    );
    return { ...x, liv, film, training };
  }
  const typesOf = async (person: string) => (await noticesOf(person)).map((n) => n.type);
  async function send(type: Parameters<typeof publish>[1], payload: { clubId: string }) {
    await outbox.dispatch(t.db, await publish(payload.clubId, type, payload), [handler()]);
  }

  it("tells the team of a new film, and of one that waits only the leaders", async () => {
    const x = await filmed();
    await send("film.ready", { clubId: x.club, filmId: x.film } as never);
    expect(await typesOf(x.coach)).toEqual(["film.new"]);
    expect(await typesOf(x.liv)).toEqual(["film.new"]);
    // Not whoever made it, nor the children's guardians: they do not see it.
    for (const p of [x.nils, x.anna, x.mikael, x.gunilla]) expect(await typesOf(p)).toEqual([]);
    expect((await noticesOf(x.liv))[0]).toMatchObject({
      about_person_ids: [],
      subject_id: x.training,
    });

    // A no and a protected identity: the same notices, about nobody.
    for (const refuse of [
      "INSERT INTO film_objections (club_id, person_id) SELECT club_id, person_id FROM group_memberships WHERE person_id = $1",
      "UPDATE people SET protected_identity = true WHERE id = $1",
    ]) {
      const y = await filmed();
      await t.query("admin", refuse, [y.elsa]);
      await send("film.ready", { clubId: y.club, filmId: y.film } as never);
      expect((await noticesOf(y.coach)).map((n) => [n.type, n.about_person_ids])).toEqual([
        ["film.new", []],
      ]);
      expect(await typesOf(y.liv)).toEqual([]);
    }
  });

  it("tells nobody of a yes that does not hold: the page says that no yes has come", async () => {
    const [x, y] = [await filmed(), await filmed()];
    const agreement = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO film_agreements (id, club_id, activity_id, other_club_id, other_group_id,
         keep_days, answer, answered_at)
       VALUES ($1, $2, $3, $4, $5, 90, 'yes', now())`,
      [agreement, x.club, x.training, y.club, y.group],
    );
    const answered = () =>
      send("film.agreement.answered", { clubId: x.club, agreementId: agreement } as never);
    await t.query("admin", "UPDATE people SET protected_identity = true WHERE id = $1", [y.liv]);
    await answered();
    expect(await typesOf(x.coach)).toEqual([]);
    // A no is said, whoever refuses; so is a yes that holds.
    await t.query("admin", "UPDATE film_agreements SET answer = 'no' WHERE id = $1", [agreement]);
    await answered();
    expect(await typesOf(x.coach)).toEqual(["film.answered"]);
    await t.query("admin", "UPDATE film_agreements SET answer = 'yes' WHERE id = $1", [agreement]);
    await t.query("admin", "UPDATE people SET protected_identity = false WHERE id = $1", [y.liv]);
    await answered();
    expect(await typesOf(x.coach)).toEqual(["film.answered", "film.answered"]);
  });

  it("keeps a film from those who took part while a request to take it away waits", async () => {
    const x = await filmed();
    await t.query(
      "admin",
      "INSERT INTO film_removal_requests (club_id, kind, activity_id) VALUES ($1, 'removal', $2)",
      [x.club, x.training],
    );
    await send("film.ready", { clubId: x.club, filmId: x.film } as never);
    expect(await typesOf(x.coach)).toEqual(["film.new"]);
    expect(await typesOf(x.liv)).toEqual([]);
  });

  it("tells members and the children's guardians when a group begins to film", async () => {
    const x = await filmed();
    await send("film.turned_on", { clubId: x.club, groupId: x.group } as never);
    expect(await typesOf(x.liv)).toEqual(["film.turned_on"]);
    expect((await noticesOf(x.anna)).map((n) => [n.type, n.about_person_ids])).toEqual([
      ["film.turned_on", [x.elsa]],
    ]);
    expect(await typesOf(x.gunilla)).toEqual([]);
  });

  it("brings questions and answers to the leaders, and requests to those who handle them", async () => {
    const [x, y] = [await filmed(), await filmed()];
    const [agreement, request] = [uuidv7(), uuidv7()];
    await t.query(
      "admin",
      `INSERT INTO film_agreements (id, club_id, activity_id, other_club_id, other_group_id, keep_days)
       VALUES ($1, $2, $3, $4, $5, 90)`,
      [agreement, x.club, x.training, y.club, y.group],
    );
    const asked = { clubId: y.club, groupId: y.group, agreementId: agreement };
    await send("film.agreement.asked", asked);
    await t.query(
      "admin",
      "UPDATE film_agreements SET answer = 'yes', answered_at = now() WHERE id = $1",
      [agreement],
    );
    await send("film.agreement.answered", { clubId: x.club, agreementId: agreement } as never);
    await t.query(
      "admin",
      "INSERT INTO film_removal_requests (id, club_id, kind, about_sealed) VALUES ($1, $2, 'removal', 'x')",
      [request, x.club],
    );
    await send("film.requested", { clubId: x.club, requestId: request } as never);
    expect(await typesOf(y.coach)).toEqual(["film.question"]);
    expect(await typesOf(x.coach)).toEqual(["film.answered", "film.request"]);
    for (const p of [x.liv, x.anna, y.liv]) expect(await typesOf(p)).toEqual([]);
  });
});

describe("whom the club asks a group's leaders about (P3.40)", () => {
  const typesOf = async (person: string) => (await noticesOf(person)).map((n) => n.type);
  const send = async (type: Parameters<typeof publish>[1], payload: { clubId: string }) => {
    await outbox.dispatch(t.db, await publish(payload.clubId, type, payload), [handler()]);
  };
  it("tells them once an hour, never who or why, and never about their own child", async () => {
    const x = await team();
    // The coach is also a guardian of one of the two, so another leader is needed.
    const [run, plan] = [uuidv7(), uuidv7()];
    await t.query(
      "admin",
      `INSERT INTO fee_invoice_runs (id, club_id, name, plan_ids, on_date, grouping, issue_date,
         currency, status, invoice_count, total_minor)
       VALUES ($1, $2, 'Avgifter', $3, now(), 'per_payer', now(), 'SEK', 'previewed', 2, 0)`,
      [run, x.club, [plan]],
    );
    await t.query(
      "admin",
      `INSERT INTO guardianships (guardian_person_id, ward_person_id, kind, rights)
       VALUES ($1, $2, 'parent', '{act_on_behalf}')`,
      [x.coach, x.nils],
    );
    const question = async (person: string) => {
      const { rows } = await t.query<{ id: string }>(
        "admin",
        `WITH p AS (INSERT INTO fee_run_people (club_id, run_id, person_id, below_limit)
           VALUES ($1, $2, $3, true) RETURNING id)
         INSERT INTO fee_run_people_groups (club_id, run_person_id, group_id, asked_at)
         SELECT $1, id, $4, date_trunc('hour', now()) FROM p RETURNING id`,
        [x.club, run, person, x.group],
      );
      return { clubId: x.club, groupId: x.group, questionId: rows[0]!.id };
    };
    await send("member.question.asked", await question(x.nils));
    expect(await typesOf(x.coach)).toEqual([]);
    await send("member.question.asked", await question(x.elsa));
    await send("member.question.asked", await question(x.anna));
    const notices = await noticesOf(x.coach);
    expect(notices.map((n) => [n.type, n.about_person_ids])).toEqual([["member.question", []]]);
    expect(JSON.stringify(notices)).not.toMatch(new RegExp(`${x.elsa}|${x.anna}|avgift`, "i"));
    for (const p of [x.anna, x.gunilla]) expect(await typesOf(p)).toEqual([]);
  });
});

describe("a team's matches from a calendar link (P3.43)", () => {
  const send = async (
    type: Parameters<typeof publish>[1],
    payload: { clubId: string; [key: string]: unknown },
  ) => {
    const event = await publish(payload.clubId, type, payload);
    await outbox.dispatch(t.db, event, [handler()]);
    await outbox.dispatch(t.db, event, [handler()]);
  };
  const link = async (x: Awaited<ReturnType<typeof team>>) => {
    const { rows } = await t.query<{ id: string }>(
      "admin",
      `WITH s AS (INSERT INTO match_calendar_sources (address_sealed, address_hash)
         VALUES ('sealed', $1) RETURNING id)
       INSERT INTO group_match_calendars (club_id, group_id, source_id, host, team_name,
         created_by_person_id)
       SELECT $2, $3, id, 'matcher.example.org', 'Notis IF', $4 FROM s RETURNING id`,
      [randomHash(), x.club, x.group, x.coach],
    );
    return rows[0]!.id;
  };
  const randomHash = () => (uuidv7() + uuidv7()).replaceAll("-", "");
  const params = async (person: string) =>
    (
      await t.query<{ type: string; params: object }>(
        "admin",
        "SELECT type, params FROM notifications WHERE recipient_person_id = $1 ORDER BY id",
        [person],
      )
    ).rows;

  it("tells the leaders once a check, about what they do not hear of as a parent or a player", async () => {
    const x = await team();
    // Anna leads the team too, and has Elsa in it: she hears of the near match as her parent.
    await t.query(
      "admin",
      `INSERT INTO group_memberships (club_id, group_id, person_id, function, valid_from)
       VALUES ($1, $2, $3, 'assistant_coach', now() - interval '1 year')`,
      [x.club, x.group, x.anna],
    );
    const calendarId = await link(x);
    const near = await activity(x, 3 * DAY);
    const far = await activity(x, 60 * DAY);
    const changed = { clubId: x.club, calendarId, byPersonId: null };
    await send("match_calendar.changed", { ...changed, addedIds: [], changedIds: [near] });
    const of = (count: number) => ({
      type: "match_calendar.changed",
      params: { from: "matcher.example.org", group: "F2016", count },
    });
    expect(await params(x.coach)).toEqual([of(1)]);
    expect(await params(x.anna)).toEqual([]);
    await send("match_calendar.changed", { ...changed, addedIds: [far], changedIds: [near] });
    expect(await params(x.coach)).toEqual([of(1), of(2)]);
    expect(await params(x.anna)).toEqual([of(1)]);
    for (const p of [x.mikael, x.gunilla, x.nils]) expect(await params(p)).toEqual([]);
  });

  it("asks and warns the leaders, never the one who did it or anybody after the link is gone", async () => {
    const x = await team();
    const calendarId = await link(x);
    const entryIds = [uuidv7()];
    await send("match_calendar.asked", {
      clubId: x.club,
      calendarId,
      entryIds,
      byPersonId: x.coach,
    });
    expect(await params(x.coach)).toEqual([]);
    await send("match_calendar.asked", { clubId: x.club, calendarId, entryIds, byPersonId: null });
    await send("match_calendar.failing", { clubId: x.club, calendarId });
    expect((await params(x.coach)).map((n) => n.type)).toEqual([
      "match_calendar.asked",
      "match_calendar.failing",
    ]);
    expect(await params(x.anna)).toEqual([]);
    await t.query("admin", "DELETE FROM group_match_calendars WHERE id = $1", [calendarId]);
    await send("match_calendar.failing", { clubId: x.club, calendarId });
    expect(await params(x.coach)).toHaveLength(2);
  });
});
