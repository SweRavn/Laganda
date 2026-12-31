// SPDX-License-Identifier: AGPL-3.0-only
// Reports that no safeguarding officer may handle (ADR 0047, amendment): those
// who appoint officers are told once, in the same words whatever the report is
// about and whoever they are; whoever is appointed is told of what waits, once.

import { outbox } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notificationsHandler } from "./handler.ts";

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.drop();
});

const admin = async <T extends object>(query: string, values: unknown[] = []) =>
  (await t.query<T>("admin", query, values)).rows;

const KINDS = [
  "chat",
  "plan",
  "film",
  "workout_comment",
  "friend_comment",
  "friend_programme",
  "given_programme",
] as const;
type Kind = (typeof KINDS)[number];
/** What an officer hears of each. */
const ORDINARY: Record<Kind, string> = {
  chat: "chat.report.received",
  plan: "chat.report.received",
  film: "film.request",
  workout_comment: "workout_comment.reported",
  friend_comment: "friend_comment.reported",
  friend_programme: "friend_programme.reported",
  given_programme: "given_programme.reported",
};
const NEEDED = "safeguarding.officer_needed";

/** A club with two managers, a member and two who may become officers. */
async function setUp(managers = 2) {
  const id = () => uuidv7();
  const [club, group, sara, oskar] = [id(), id(), id(), id()];
  const x = { club, group, sara, oskar, elsa: id(), karin: id(), nils: id() };
  for (const person of [x.sara, x.oskar, x.elsa, x.karin, x.nils]) {
    await admin(`INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Kim', 'Berg')`, [
      person,
    ]);
    await admin(
      `INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())`,
      [person, `p-${person.slice(-12)}@example.test`],
    );
  }
  // A club has a manager from the start.
  const one = await t.connect("admin");
  try {
    await one.query("BEGIN");
    await one.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Notis IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [x.club, `notis-${x.club.slice(-8)}`],
    );
    await one.query(
      `INSERT INTO club_role_assignments (club_id, person_id, role)
       VALUES ($1, $2, 'club_manager')`,
      [x.club, x.sara],
    );
    await one.query("COMMIT");
  } finally {
    await one.end();
  }
  await admin(`INSERT INTO groups (id, club_id, kind, name) VALUES ($1, $2, 'team', 'F2016')`, [
    x.group,
    x.club,
  ]);

  const send = async (type: Parameters<typeof outbox.publish>[1], payload: object) => {
    const event = await t.db.withSystem("test", { clubId: x.club }, (tx) =>
      outbox.publish(tx, type, { clubId: x.club, ...payload }),
    );
    const handler = notificationsHandler({
      channels: { email: true, push: true },
      mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
    });
    await outbox.dispatch(t.db, event, [handler]);
  };
  const appoint = (person: string, role = "safeguarding_officer") =>
    admin(`INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, $3)`, [
      x.club,
      person,
      role,
    ]);
  const dismiss = (person: string) =>
    admin(
      `UPDATE club_role_assignments SET valid_to = now()
       WHERE club_id = $1 AND person_id = $2 AND role = 'safeguarding_officer'`,
      [x.club, person],
    );
  const changed = (personId: string) => send("role.changed", { personId });
  if (managers > 1) await appoint(x.oskar, "club_manager");

  /** Elsa reports what somebody has written, and the event is handled. */
  const report = async (kind: Kind, about: string, tell = true) => {
    const reportId = uuidv7();
    if (kind === "chat" || kind === "plan") {
      const chat = uuidv7();
      if (kind === "chat") {
        await admin(
          `INSERT INTO chats (id, club_id, kind, name, visibility, has_children)
           VALUES ($1, $2, 'channel', 'F2016', 'open', true)`,
          [chat, x.club],
        );
      } else {
        await admin(`INSERT INTO chats (id, club_id, kind) VALUES ($1, $2, 'development')`, [
          chat,
          x.club,
        ]);
        await admin(
          `INSERT INTO development_plans (club_id, person_id, chat_id) VALUES ($1, $2, $3)`,
          [x.club, x.elsa, chat],
        );
      }
      await admin(
        `INSERT INTO chat_reports (id, club_id, chat_id, reporter_person_id, reported_person_id,
           reason) VALUES ($1, $2, $3, $4, $5, 'unsafe_contact')`,
        [reportId, x.club, chat, x.elsa, about],
      );
      if (tell) await send("chat.report.created", { reportId });
    } else if (kind === "film") {
      await admin(
        `INSERT INTO film_removal_requests (id, club_id, kind, asked_by_person_id, about_sealed)
         VALUES ($1, $2, 'report', $3, 'Hemligt')`,
        [reportId, x.club, x.elsa],
      );
      if (tell) await send("film.requested", { requestId: reportId });
    } else if (kind === "workout_comment") {
      await admin(
        `INSERT INTO workout_comment_reports (id, club_id, group_id, reporter_person_id,
           reported_person_id, reason, written_at, sealed)
         VALUES ($1, $2, $3, $4, $5, 'other', now(), 'Hemligt')`,
        [reportId, x.club, x.group, x.elsa, about],
      );
      if (tell) await send("workout_comment.reported", { reportId });
    } else if (kind === "friend_comment") {
      await admin(
        `INSERT INTO workout_friend_comment_reports (id, club_id, reporter_person_id,
           reported_person_id, reason, written_at, sealed)
         VALUES ($1, $2, $3, $4, 'other', now(), 'Hemligt')`,
        [reportId, x.club, x.elsa, about],
      );
      if (tell) await send("friend_comment.reported", { reportId });
    } else if (kind === "friend_programme") {
      await admin(
        `INSERT INTO friend_programme_reports (id, club_id, origin_id, origin_revision,
           reporter_person_id, reported_person_id, reason, written_at, sealed)
         VALUES ($1, $2, $1, 1, $3, $4, 'other', now(), 'Hemligt')`,
        [reportId, x.club, x.elsa, about],
      );
      if (tell) await send("friend_programme.reported", { reportId });
    } else {
      await admin(
        `INSERT INTO given_programme_reports (id, club_id, group_id, origin_id, to_one,
           reporter_person_id, reported_person_id, reason, written_at, sealed)
         VALUES ($1, $2, $3, $1, true, $4, $5, 'other', now(), 'Hemligt')`,
        [reportId, x.club, x.group, x.elsa, about],
      );
      if (tell) await send("given_programme.reported", { reportId });
    }
    return reportId;
  };
  return { ...x, send, appoint, dismiss, changed, report };
}

const noticesOf = (person: string) =>
  admin<{ type: string }>(
    `SELECT type, category, club_id, subject_type, subject_id, about_person_ids, params
     FROM notifications WHERE recipient_person_id = $1 ORDER BY id`,
    [person],
  );
const typesOf = async (person: string) => (await noticesOf(person)).map((n) => n.type);

describe("a report that no safeguarding officer may handle", () => {
  it.each(KINDS)(
    "%s, in a club without one: each manager is told once, of nothing",
    async (kind) => {
      const x = await setUp();
      // About a manager: the same words to them as to the other.
      const reportId = await x.report(kind, x.sara);
      const told = {
        type: NEEDED,
        category: "club_admin",
        club_id: x.club,
        subject_type: "club_roles",
        subject_id: x.club,
        about_person_ids: [],
        params: {},
      };
      for (const manager of [x.sara, x.oskar]) expect(await noticesOf(manager)).toEqual([told]);
      await x.changed(x.oskar);
      for (const manager of [x.sara, x.oskar]) expect(await noticesOf(manager)).toEqual([told]);
      for (const p of [x.elsa, x.karin, x.nils]) expect(await noticesOf(p)).toEqual([]);

      // Appointed: the ordinary notice, once; not to one appointed after them.
      await x.appoint(x.karin);
      await x.changed(x.karin);
      await x.changed(x.karin);
      expect(await noticesOf(x.karin)).toMatchObject([
        { type: ORDINARY[kind], subject_id: reportId, about_person_ids: [] },
      ]);
      await x.appoint(x.nils);
      await x.changed(x.nils);
      expect(await noticesOf(x.nils)).toEqual([]);
      for (const manager of [x.sara, x.oskar]) expect(await noticesOf(manager)).toEqual([told]);
    },
  );

  it.each(KINDS.filter((k) => k !== "film"))(
    "%s, about the only officer: they hear nothing, also when they are a manager",
    async (kind) => {
      const x = await setUp();
      await x.appoint(x.sara);
      const reportId = await x.report(kind, x.sara);
      await x.changed(x.sara);
      expect(await noticesOf(x.sara)).toEqual([]);
      expect(await typesOf(x.oskar)).toEqual([NEEDED]);
      await x.appoint(x.karin);
      await x.changed(x.karin);
      expect(await noticesOf(x.karin)).toMatchObject([
        { type: ORDINARY[kind], subject_id: reportId },
      ]);
      expect(await noticesOf(x.sara)).toEqual([]);
    },
  );

  it("says nothing to the managers when an officer may handle it", async () => {
    const x = await setUp();
    for (const p of [x.karin, x.nils]) await x.appoint(p);
    await x.report("chat", x.karin);
    expect(await typesOf(x.nils)).toEqual(["chat.report.received"]);
    for (const p of [x.karin, x.sara, x.oskar]) expect(await noticesOf(p)).toEqual([]);
  });

  it("tells nobody when the only officer it is about is the only manager, until there is another", async () => {
    const x = await setUp(1);
    await x.appoint(x.sara);
    await x.report("chat", x.sara);
    for (const p of [x.sara, x.oskar, x.karin]) expect(await noticesOf(p)).toEqual([]);
    await x.appoint(x.nils, "club_manager");
    await x.changed(x.nils);
    expect(await typesOf(x.nils)).toEqual([NEEDED]);
    expect(await noticesOf(x.sara)).toEqual([]);
  });

  it("asks the chair to have one appointed when no manager can be told", async () => {
    const x = await setUp(1);
    await x.appoint(x.sara);
    await x.appoint(x.karin, "chair");
    const reportId = await x.report("chat", x.sara);
    await x.changed(x.karin);
    expect(await noticesOf(x.karin)).toEqual([
      {
        type: "safeguarding.ask_for_officer",
        category: "club_admin",
        club_id: x.club,
        subject_type: "club_administrators",
        subject_id: x.club,
        about_person_ids: [],
        params: {},
      },
    ]);
    for (const p of [x.sara, x.oskar, x.elsa]) expect(await noticesOf(p)).toEqual([]);
    await x.appoint(x.nils);
    await x.changed(x.nils);
    expect(await noticesOf(x.nils)).toMatchObject([{ subject_id: reportId }]);
    expect(await noticesOf(x.karin)).toHaveLength(1);
  });

  it("leaves the chair out when a manager is told, and when they are an officer", async () => {
    const x = await setUp();
    await x.appoint(x.sara);
    await x.appoint(x.karin, "chair");
    await x.report("chat", x.sara);
    expect(await typesOf(x.oskar)).toEqual([NEEDED]);
    expect(await noticesOf(x.karin)).toEqual([]);

    const y = await setUp(1);
    await y.appoint(y.sara);
    await y.appoint(y.sara, "chair");
    await y.report("chat", y.sara);
    expect(await noticesOf(y.sara)).toEqual([]);
  });

  it("tells two who are appointed at once of each report that waits, and of no other", async () => {
    const x = await setUp();
    await x.report("chat", x.sara);
    await x.report("workout_comment", x.sara);
    const closed = await x.report("chat", x.sara);
    await admin(
      `UPDATE chat_reports SET status = 'closed', outcome = 'no_action', closed_at = now()
       WHERE id = $1`,
      [closed],
    );
    for (const p of [x.karin, x.nils]) await x.appoint(p);
    for (const p of [x.karin, x.nils]) await x.changed(p);
    for (const p of [x.karin, x.nils]) {
      expect((await typesOf(p)).sort()).toEqual([
        "chat.report.received",
        "workout_comment.reported",
      ]);
    }
  });

  it("counts a role that is given the permission, and an officer who leaves", async () => {
    const x = await setUp();
    await x.appoint(x.karin);
    await x.report("given_programme", x.sara);
    expect(await typesOf(x.karin)).toEqual(["given_programme.reported"]);
    expect(await noticesOf(x.oskar)).toEqual([]);
    await x.dismiss(x.karin);
    await x.changed(x.karin);
    expect(await typesOf(x.oskar)).toEqual([NEEDED]);

    await x.appoint(x.nils, "secretary");
    await x.changed(x.nils);
    expect(await noticesOf(x.nils)).toEqual([]);
    const [role] = await admin<{ role_id: string }>(
      `INSERT INTO role_permissions (club_id, role_id, permission)
       SELECT club_id, role_id, 'club.safeguarding.handle' FROM club_role_assignments
       WHERE club_id = $1 AND person_id = $2 RETURNING role_id`,
      [x.club, x.nils],
    );
    await x.send("role.updated", {
      roleId: role!.role_id,
      added: ["club.safeguarding.handle"],
      removed: [],
    });
    expect(await typesOf(x.nils)).toEqual(["given_programme.reported"]);
  });

  it("never reaches into another club", async () => {
    const [x, y] = [await setUp(), await setUp()];
    await x.report("chat", x.sara);
    await y.appoint(y.karin);
    await y.changed(y.karin);
    for (const p of [y.sara, y.oskar, y.karin]) expect(await noticesOf(p)).toEqual([]);
  });
});
