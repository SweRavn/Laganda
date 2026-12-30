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
import { cleanUpForums, deleteForumPictureObjects, processForumPicture } from "./forum.ts";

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
    expect(await cleanUpForums(t.db)).toBe(0);
  });
});

describe("notices", () => {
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
