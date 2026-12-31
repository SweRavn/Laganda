// SPDX-License-Identifier: AGPL-3.0-only
// The forum's jobs and notices (P3.42 part B, docs/dpia-forum.md section 6)
// against the database and the local object storage: pictures are written
// again and leave nothing behind, what is past its time goes and what is not
// stays, and a notice says that there is something, never what or by whom.

import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import { forumPictureObjectKey, forumPictureUploadKey, uuidv7 } from "@laganda/shared";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import {
  cleanUpForums,
  deleteForumPictureObjects,
  endForumMemberships,
  processForumPicture,
  raiseForumWaiting,
} from "./forum.ts";

loadEnvFiles();
const config = objectStorageConfig({
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILES ?? "laganda-files",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
});
if (!config) throw new Error("S3_* must be set (pnpm dev:services)");
const storage = new ObjectStorage(config);
const scanner: VirusScanner = {
  scan: (data) =>
    Promise.resolve(
      data.includes("EICAR")
        ? { result: "infected", signature: "Eicar-Test-Signature" }
        : { result: "clean" },
    ),
};

let t: TestDatabase;
let forumId: string;
const [asker, helper, moderator, other] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
const TEXT = "Hemligheten om kapten Krok";

async function admin<T extends Record<string, unknown>>(statement: string, params: unknown[] = []) {
  return (await t.query<T>("admin", statement, params)).rows;
}

beforeAll(async () => {
  t = await createTestDatabase();
  for (const person of [asker, helper, moderator, other]) {
    await admin(
      "INSERT INTO people (id, given_name, family_name, birth_date) VALUES ($1, 'Test', 'Person', '1980-01-01')",
      [person],
    );
    await admin(
      "INSERT INTO accounts (person_id, email, email_verified_at, locale) VALUES ($1, $2, now(), 'sv')",
      [person, `p-${person.slice(-12)}@example.test`],
    );
  }
  for (const person of [moderator, other]) {
    await addOperator(t, person, { label: "Forum", capabilities: ["forum"] });
  }
  const [forum] = await admin<{ id: string }>("UPDATE forums SET reach = 'everyone' RETURNING id");
  forumId = forum!.id;
});
afterAll(async () => {
  await t?.drop();
});

async function thread(author = asker): Promise<string> {
  const id = uuidv7();
  await admin("INSERT INTO forum_threads (id, forum_id, kind) VALUES ($1, $2, 'question')", [
    id,
    forumId,
  ]);
  await admin(
    `INSERT INTO forum_posts (id, forum_id, thread_id, author_person_id, title, body)
     VALUES ($1, $2, $1, $3, 'Fråga', $4)`,
    [id, forumId, author, TEXT],
  );
  return id;
}
async function answer(threadId: string, author = helper): Promise<string> {
  const [row] = await admin<{ id: string }>(
    `INSERT INTO forum_posts (forum_id, thread_id, author_person_id, body)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [forumId, threadId, author, TEXT],
  );
  return row!.id;
}
const left = async (table: string, id: string) =>
  (await admin(`SELECT id FROM ${table} WHERE id = $1`, [id])).length;

describe("pictures", () => {
  const exists = async (key: string) =>
    (await storage.getObject(key, { maxBytes: 1_000_000 })) !== null;
  async function uploaded(data: Buffer): Promise<string> {
    const [row] = await admin<{ id: string }>(
      `INSERT INTO forum_pictures (forum_id, uploaded_by_person_id, content_type, size, status)
       VALUES ($1, $2, 'image/png', $3, 'processing') RETURNING id`,
      [forumId, asker, data.length],
    );
    await storage.putObject(forumPictureUploadKey(row!.id), data, "image/png");
    return row!.id;
  }
  const run = (id: string) => processForumPicture({ db: t.db, storage, scanner }, id);
  const screen = () =>
    sharp({ create: { width: 1000, height: 400, channels: 3, background: "#3366aa" } })
      .png()
      .withExif({ IFD0: { Copyright: "Secret place" } })
      .toBuffer();

  it("are written again without metadata, and deleted with their post", async () => {
    const id = await uploaded(await screen());
    expect(await run(id)).toBe("ready");
    const [row] = await admin("SELECT status, width, height FROM forum_pictures WHERE id = $1", [
      id,
    ]);
    expect(row).toEqual({ status: "ready", width: 1000, height: 400 });
    const small = await storage.getObject(forumPictureObjectKey(id, "small"), { maxBytes: 1e6 });
    expect((await sharp(small!).metadata()).exif).toBeUndefined();
    expect(await exists(forumPictureUploadKey(id))).toBe(false);
    expect(await run(id)).toBe("skipped");
    await deleteForumPictureObjects(storage, id);
    expect(await exists(forumPictureObjectKey(id, "small"))).toBe(false);
    expect(await exists(forumPictureObjectKey(id, "large"))).toBe(false);
  });

  it("are refused when infected or something else", async () => {
    const infected = await uploaded(Buffer.concat([await screen(), Buffer.from("EICAR")]));
    expect(await run(infected)).toBe("infected");
    const film = await uploaded(Buffer.from("not a picture"));
    expect(await run(film)).toBe("failed");
    for (const id of [infected, film]) {
      expect(await exists(forumPictureUploadKey(id))).toBe(false);
      expect(await exists(forumPictureObjectKey(id, "small"))).toBe(false);
    }
  });
});

describe("forum:retention", () => {
  it("deletes what is past its time, in batches, and nothing else", async () => {
    const [old, helped, recent] = [await thread(), await thread(), await thread()];
    const reply = await answer(helped);
    await admin(
      "UPDATE forum_threads SET helped_post_id = $2, helped_at = now() - interval '4 years' WHERE id = $1",
      [helped, reply],
    );
    for (const id of [old, helped]) {
      await admin(
        "UPDATE forum_threads SET last_post_at = now() - interval '37 months' WHERE id = $1",
        [id],
      );
    }
    await admin(
      "UPDATE forum_threads SET last_post_at = now() - interval '35 months' WHERE id = $1",
      [recent],
    );
    const report = async (closed: string | null) =>
      (
        await admin<{ id: string }>(
          `INSERT INTO forum_reports (forum_id, post_id, about_person_id, ground, outcome, closed_at,
             closed_by_person_id)
           VALUES ($1, $2, $3, 'spam', CASE WHEN $4::text IS NOT NULL THEN 'kept' END,
             now() - $4::interval, CASE WHEN $4::text IS NOT NULL THEN $5::uuid END) RETURNING id`,
          [forumId, recent, asker, closed, moderator],
        )
      )[0]!.id;
    const reports = [await report("13 months"), await report("11 months"), await report(null)];
    const shutOut = async (made: string, until: string | null) =>
      (
        await admin<{ id: string }>(
          `INSERT INTO forum_decisions (forum_id, kind, person_id, ground, reason, made_by_person_id,
             created_at, until)
           VALUES ($1, 'shut_out', $2, 'hate', 'x', $3, now() - $4::interval, now() - $5::interval)
           RETURNING id`,
          [forumId, helper, moderator, made, until],
        )
      )[0]!.id;
    // Over 13 months ago; over last month; still in force.
    const decisions = [
      await shutOut("14 months", "13 months"),
      await shutOut("14 months", "1 month"),
      await shutOut("5 years", null),
    ];
    // Two messages in a chat (part C2): a year and a day old, and last month's.
    const chat = uuidv7();
    await admin(
      `INSERT INTO forums (id, kind, name, description, entry, opened_at, chat_on)
       VALUES ($1, 'subject', 'Chatten', 'Om den', 'approval', now(), true)`,
      [chat],
    );
    await admin(
      `INSERT INTO forum_threads (id, forum_id, kind, created_at, last_post_at)
       VALUES ($1, $1, 'chat', now() - interval '5 years', now() - interval '5 years')`,
      [chat],
    );
    const messages = await admin<{ id: string }>(
      `INSERT INTO forum_posts (forum_id, thread_id, author_person_id, body, created_at)
       VALUES ($1, $1, $2, 'x', now() - interval '12 months 1 day'),
         ($1, $1, $2, 'x', now() - interval '1 month') RETURNING id`,
      [chat, asker],
    );
    const [unused] = await admin<{ id: string }>(
      `INSERT INTO forum_pictures (forum_id, uploaded_by_person_id, content_type, size, created_at)
       VALUES ($1, $2, 'image/png', 5, now() - interval '2 days') RETURNING id`,
      [forumId, asker],
    );

    expect(await cleanUpForums(t.db, 1)).toBeGreaterThanOrEqual(4);
    expect(await left("forum_threads", old)).toBe(0);
    expect(await left("forum_posts", old)).toBe(0);
    // An answer that helped is kept until it is no longer right.
    expect(await left("forum_threads", helped)).toBe(1);
    expect(await left("forum_threads", recent)).toBe(1);
    expect(await Promise.all(reports.map((id) => left("forum_reports", id)))).toEqual([0, 1, 1]);
    expect(await Promise.all(decisions.map((id) => left("forum_decisions", id)))).toEqual([
      0, 1, 1,
    ]);
    expect(await left("forum_pictures", unused!.id)).toBe(0);
    expect(await left("forum_threads", chat)).toBe(1);
    expect(await Promise.all(messages.map((m) => left("forum_posts", m.id)))).toEqual([0, 1]);
    expect(await cleanUpForums(t.db)).toBe(0);
    await admin("DELETE FROM forums WHERE id = $1", [chat]);
  });
});

const handler = notificationsHandler({
  channels: { email: true, push: true },
  mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
});
async function told(type: string, payload: Record<string, string>, subjectId: string) {
  const event = { id: uuidv7(), type, payload, idempotencyKey: uuidv7() };
  // Twice, as a redelivered event: one notice.
  for (let i = 0; i < 2; i += 1) {
    await t.db.withSystem("test", {}, (tx) => handler.handle(event as never, tx));
  }
  return admin<{ to: string; type: string; params: unknown }>(
    `SELECT recipient_person_id AS to, type, params FROM notifications
     WHERE subject_id = $1 ORDER BY id`,
    [subjectId],
  );
}

describe("notices", () => {
  it("tell whoever asked that there is an answer, and nobody else", async () => {
    const id = await thread();
    expect(await told("forum.post.written", { postId: id }, id)).toEqual([]);
    expect(await told("forum.post.written", { postId: await answer(id, asker) }, id)).toEqual([]);
    expect(await told("forum.post.written", { postId: await answer(id) }, id)).toEqual([
      { to: asker, type: "forum.answered", params: {} },
    ]);
    // Not once they no longer read the forum: here in no club that tries it.
    await admin("UPDATE forums SET reach = 'clubs'");
    const away = await thread();
    expect(await told("forum.post.written", { postId: await answer(away) }, away)).toEqual([]);
    const club = uuidv7();
    const session = await t.connect("admin");
    try {
      await session.query("BEGIN");
      await session.query(
        `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
         VALUES ($1, 'Provarna IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
        [club, `provarna-${club.slice(-8)}`],
      );
      await session.query(
        "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
        [club, asker],
      );
      await session.query("INSERT INTO forum_clubs (forum_id, open_to_club_id) VALUES ($1, $2)", [
        forumId,
        club,
      ]);
      await session.query("COMMIT");
    } finally {
      await session.end();
    }
    expect(await told("forum.post.written", { postId: await answer(away) }, away)).toHaveLength(1);
    await admin("UPDATE forums SET reach = 'everyone'");
    const hidden = await thread();
    await admin("INSERT INTO forum_muted_authors (person_id, muted_person_id) VALUES ($1, $2)", [
      asker,
      helper,
    ]);
    expect(await told("forum.post.written", { postId: await answer(hidden) }, hidden)).toEqual([]);
  });

  it("tell the moderators, but not the one it is about or the one who decided", async () => {
    const about = await thread(moderator);
    const [report] = await admin<{ id: string }>(
      `INSERT INTO forum_reports (forum_id, post_id, about_person_id, ground)
       VALUES ($1, $2, $3, 'child') RETURNING id`,
      [forumId, about, moderator],
    );
    expect(await told("forum.report.written", { reportId: report!.id }, report!.id)).toEqual([
      { to: other, type: "ops.forum.waiting", params: {} },
    ]);
    const [decision] = await admin<{ id: string }>(
      `INSERT INTO forum_decisions (forum_id, kind, post_id, person_id, ground, reason,
         made_by_person_id, objection, objected_at)
       VALUES ($1, 'hidden', $2, $3, 'hate', 'x', $4, 'y', now()) RETURNING id`,
      [forumId, await thread(), asker, other],
    );
    const { id: decisionId } = decision!;
    expect(await told("forum.decision.made", { decisionId }, decisionId)).toEqual([
      { to: asker, type: "forum.decided", params: {} },
    ]);
    expect(await told("forum.decision.objected", { decisionId }, decisionId)).toEqual([
      { to: asker, type: "forum.decided", params: {} },
      { to: moderator, type: "ops.forum.waiting", params: {} },
    ]);
    expect(await told("forum.decision.answered", { decisionId }, decisionId)).toHaveLength(3);
  });
});

describe("forums on other subjects (part C1)", () => {
  const [first, second, member, leader] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
  const [home, invited] = [uuidv7(), uuidv7()];
  let forum: string;

  /** A club with a manager, and members. */
  async function club(id: string, manager: string, members: string[]): Promise<void> {
    const session = await t.connect("admin");
    try {
      await session.query("BEGIN");
      await session.query(
        `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
         VALUES ($1, 'Forum IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
        [id, `forum-${id.slice(-8)}`],
      );
      await session.query(
        "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
        [id, manager],
      );
      for (const person of members) {
        await session.query(
          "INSERT INTO club_memberships (club_id, person_id, status) VALUES ($1, $2, 'active')",
          [id, person],
        );
      }
      await session.query("COMMIT");
    } finally {
      await session.end();
    }
  }
  const row = async (statement: string, params: unknown[]) =>
    (await admin<{ id: string }>(`${statement} RETURNING id`, params))[0]!.id;
  const post = async (author: string) => {
    const id = uuidv7();
    await admin("INSERT INTO forum_threads (id, forum_id, kind) VALUES ($1, $2, 'conversation')", [
      ...[id, forum],
    ]);
    return row(
      `INSERT INTO forum_posts (id, forum_id, thread_id, author_person_id, title, body)
       VALUES ($1, $2, $1, $3, 'Samtal', $4)`,
      [id, forum, author, TEXT],
    );
  };
  /** Past app.route_forum_report: whom it is for is said here. */
  const report = async (about: string, ground = "spam") =>
    row(
      `INSERT INTO forum_reports (forum_id, post_id, about_person_id, reporter_person_id, ground)
       VALUES ($1, $2, $3, $4, $5)`,
      [forum, await post(about), about, asker, ground],
    );

  beforeAll(async () => {
    for (const person of [first, second, member, leader]) {
      await admin(
        "INSERT INTO people (id, given_name, family_name, birth_date) VALUES ($1, 'Test', 'Person', '1980-01-01')",
        [person],
      );
      await admin(
        "INSERT INTO accounts (person_id, email, email_verified_at, locale) VALUES ($1, $2, now(), 'sv')",
        [person, `p-${person.slice(-12)}@example.test`],
      );
    }
    await club(home, first, [second, member]);
    await club(invited, leader, [asker]);
    await admin("UPDATE forums SET subjects_on = true WHERE kind = 'product'");
    forum = await row(
      `INSERT INTO forums (kind, name, description, entry, opened_at)
       VALUES ('subject', 'Kapten Kroks forum', 'Om krokar', 'invitation', now())`,
      [],
    );
    for (const [person, moderates] of [
      [first, true],
      [second, true],
      [member, false],
    ]) {
      await admin(
        "INSERT INTO forum_members (forum_id, person_id, from_club_id, moderator) VALUES ($1, $2, $3, $4)",
        [forum, person, home, moderates],
      );
    }
    await admin("DELETE FROM notifications");
  });

  const to = async (type: string, payload: Record<string, string>, subjectId = forum) => {
    const rows = await told(type, payload, subjectId);
    await admin("DELETE FROM notifications");
    for (const { params } of rows) expect(params).toEqual({});
    return rows.map((r) => [r.to, r.type]).sort();
  };
  const all = (type: string, ...people: string[]) => people.map((p) => [p, type]).sort();

  it("a report and a request tell its moderators; one about a child the operators too", async () => {
    expect(await to("forum.report.written", { reportId: await report(member) })).toEqual(
      all("forum.waiting", first, second),
    );
    const child = await report(member, "child");
    expect(await to("forum.report.written", { reportId: child })).toEqual(
      all("forum.child_report", first, second),
    );
    const again = await report(member, "child");
    expect(await to("forum.report.written", { reportId: again }, again)).toEqual(
      all("ops.forum.waiting", moderator, other),
    );
    // Never the one it is about: the other moderator, and the operators.
    expect(await to("forum.report.written", { reportId: await report(first) })).toEqual(
      all("forum.waiting", second),
    );
    const requestId = await row(
      "INSERT INTO forum_requests (forum_id, person_id, from_club_id) VALUES ($1, $2, $3)",
      [forum, asker, invited],
    );
    expect(await to("forum.request.written", { requestId })).toEqual(
      all("forum.waiting", first, second),
    );
  });

  it("whoever is asked to moderate or let in is told, and in an invited club its leaders", async () => {
    const namingId = await row(
      "INSERT INTO forum_namings (forum_id, person_id, from_club_id) VALUES ($1, $2, $3)",
      [forum, member, home],
    );
    expect(await to("forum.moderator.asked", { namingId })).toEqual(
      all("forum.moderator.asked", member),
    );
    const [joined] = await admin<{ id: string }>(
      "SELECT id FROM forum_members WHERE person_id = $1",
      [member],
    );
    expect(await to("forum.member.let_in", { memberId: joined!.id })).toEqual(
      all("forum.let_in", member),
    );
    const invitationId = await row(
      "INSERT INTO forum_invitations (forum_id, invited_club_id) VALUES ($1, $2)",
      [forum, invited],
    );
    expect(await to("forum.club.invited", { invitationId })).toEqual(all("forum.invited", leader));
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [leader]);
    expect(await to("forum.club.invited", { invitationId })).toEqual([]);
  });

  it("a message in the chat is told once until it is read, to those who want it (part C2)", async () => {
    await admin("UPDATE forums SET chat_on = true WHERE id = $1", [forum]);
    await admin("INSERT INTO forum_threads (id, forum_id, kind) VALUES ($1, $1, 'chat')", [forum]);
    for (const [person, notices] of [
      [first, true],
      [second, false],
      [member, true],
    ]) {
      await admin(
        "INSERT INTO forum_chat_members (forum_id, person_id, notices) VALUES ($1, $2, $3)",
        [forum, person, notices],
      );
    }
    const written = async (author: string) => ({
      postId: await row(
        "INSERT INTO forum_posts (forum_id, thread_id, author_person_id, body) VALUES ($1, $1, $2, $3)",
        [forum, author, TEXT],
      ),
    });
    const read = (person: string) =>
      admin("UPDATE forum_chat_members SET noticed = false WHERE person_id = $1", [person]);
    // Not to whoever wrote, nor to the one who has not asked for it.
    expect(await to("forum.chat.written", await written(member))).toEqual(
      all("forum.chat.written", first),
    );
    expect(await to("forum.chat.written", await written(member))).toEqual([]);
    await read(first);
    const muted = "INSERT INTO forum_muted_authors (person_id, muted_person_id) VALUES ($1, $2)";
    await admin(muted, [first, member]);
    expect(await to("forum.chat.written", await written(member))).toEqual([]);
    await admin("DELETE FROM forum_muted_authors");
    expect(await to("forum.chat.written", await written(second))).toEqual(
      all("forum.chat.written", first, member),
    );
    // Nor once one reads it no more, or the message is gone.
    await read(first);
    await read(member);
    await admin("DELETE FROM forum_chat_members WHERE person_id = $1", [first]);
    const gone = await written(second);
    await admin(
      `UPDATE forum_posts SET deleted_at = now(), body = NULL, author_person_id = NULL
       WHERE id = $1`,
      [gone.postId],
    );
    expect(await to("forum.chat.written", gone)).toEqual([]);
    expect(await to("forum.chat.written", await written(second))).toEqual(
      all("forum.chat.written", member),
    );
    await read(member);
    await admin("UPDATE forums SET chat_on = false WHERE id = $1", [forum]);
    expect(await to("forum.chat.written", await written(second))).toEqual([]);
  });

  it("an answer is told while whoever asked reads the forum", async () => {
    const id = await post(member);
    const reply = () =>
      row(
        "INSERT INTO forum_posts (forum_id, thread_id, author_person_id, body) VALUES ($1, $2, $3, $4)",
        [forum, id, first, TEXT],
      );
    expect(await to("forum.post.written", { postId: await reply() }, id)).toEqual(
      all("forum.answered", member),
    );
    await admin(
      "UPDATE club_memberships SET valid_to = now(), status = 'left' WHERE person_id = $1",
      [member],
    );
    expect(await to("forum.post.written", { postId: await reply() }, id)).toEqual([]);
  });

  it("forum:waiting brings what has waited three days to the operators, once", async () => {
    const recent = await report(second);
    await admin("UPDATE forum_reports SET to_operators = false WHERE forum_id = $1", [forum]);
    await admin(
      "UPDATE forum_reports SET created_at = now() - interval '73 hours' WHERE forum_id = $1 AND id <> $2",
      [forum, recent],
    );
    expect(await raiseForumWaiting(t.db)).toBe(1);
    expect(await raiseForumWaiting(t.db)).toBe(0);
    const waits = await admin(
      "SELECT id FROM forum_reports WHERE NOT to_operators AND forum_id = $1",
      [forum],
    );
    expect(waits).toEqual([{ id: recent }]);
    expect(await to("forum.waiting.raised", { forumId: forum })).toEqual(
      all("ops.forum.waiting", moderator, other),
    );
  });

  it("the one moderator left is asked to name another; with none, the operators are told", async () => {
    await admin("DELETE FROM forum_members WHERE person_id = $1", [second]);
    expect(await to("forum.moderator.left", { forumId: forum })).toEqual(
      all("forum.moderator.needed", first),
    );
    await admin("DELETE FROM forum_members WHERE person_id = $1", [first]);
    expect(await to("forum.moderator.left", { forumId: forum })).toEqual(
      all("ops.forum.waiting", moderator, other),
    );
  });

  it("forum:memberships ends the membership of whoever has left the club, batch by batch", async () => {
    for (const person of [second, first]) {
      await admin(
        "INSERT INTO forum_members (forum_id, person_id, from_club_id) VALUES ($1, $2, $3)",
        [forum, person, home],
      );
    }
    // `member` left the club above.
    expect(await endForumMemberships(t.db, 1)).toBe(1);
    const rows = await admin<{ person_id: string }>("SELECT person_id FROM forum_members");
    expect(rows.map((r) => r.person_id).sort()).toEqual([first, second].sort());
  });
});
