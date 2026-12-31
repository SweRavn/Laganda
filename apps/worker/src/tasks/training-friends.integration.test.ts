// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E): who is told of what, in fixed words
// without a name, and what the daily clean-up takes away.
import { outbox } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { cleanUpTrainingFriends } from "./training-friends.ts";

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.drop();
});

const admin = async <T extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<T>("admin", text, values)).rows;

/** Somebody this old who uses "Min träning" and has agreed to friends. */
async function person(age = 30): Promise<string> {
  const id = uuidv7();
  await admin(
    `INSERT INTO people (id, given_name, family_name, birth_date)
     VALUES ($1, 'Kim', 'Berg', current_date - make_interval(years => $2, days => 30))`,
    [id, age],
  );
  await admin("INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())", [
    id,
    `p-${id.slice(-12)}@example.test`,
  ]);
  await admin(
    "INSERT INTO training_consents (person_id, text_version, consented_by_person_id) VALUES ($1, 4, $1)",
    [id],
  );
  await admin("INSERT INTO training_friend_shares (person_id, text_version) VALUES ($1, 1)", [id]);
  return id;
}
async function friendship(one: string, other: string, more: Record<string, unknown> = {}) {
  const id = uuidv7();
  const row = {
    id,
    asked_by_person_id: one,
    asked_person_id: other,
    status: "friends",
    young: false,
    friends_since: new Date(),
    ...more,
  };
  const names = Object.keys(row);
  await admin(
    `INSERT INTO training_friendships (${names.join(", ")})
     VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
  );
  return id;
}
async function workout(owner: string): Promise<string> {
  const id = uuidv7();
  await admin(
    `INSERT INTO workouts (id, person_id, client_id, form, started_at, time_zone)
     VALUES ($1, $2, $1, 'run', now(), 'Europe/Stockholm')`,
    [id, owner],
  );
  return id;
}
async function comment(workoutId: string, owner: string, friendshipId: string, byOwner: boolean) {
  const id = uuidv7();
  await admin(
    `INSERT INTO workout_friend_comments (id, workout_id, person_id, friendship_id, by_owner, sealed)
     VALUES ($1, $2, $3, $4, $5, 'Hemligt')`,
    [id, workoutId, owner, friendshipId, byOwner],
  );
  return id;
}

async function send(
  type: Parameters<typeof outbox.publish>[1],
  payload: Record<string, string | null>,
) {
  const event = await t.db.withSystem("test", {}, (tx) =>
    outbox.publish(tx, type, payload as Parameters<typeof outbox.publish>[2]),
  );
  const handler = notificationsHandler({
    channels: { email: true, push: true },
    mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
  });
  await outbox.dispatch(t.db, event, [handler]);
}
const told = (id: string) =>
  admin(
    `SELECT type, club_id, subject_type, subject_id, about_person_ids, params FROM notifications
     WHERE recipient_person_id = $1 ORDER BY id`,
    [id],
  );
const notice = (type: string, subject_type: string, subject_id: string | null = null) => ({
  type,
  club_id: null,
  subject_type,
  subject_id,
  about_person_ids: [],
  params: {},
});

describe("the notices", () => {
  it("of a question go to whoever is asked, of a yes or a used code to the other one", async () => {
    const [anna, bo] = [await person(), await person()];
    const id = await friendship(anna, bo, { status: "asked", friends_since: null });
    await send("training_friend.asked", { friendshipId: id });
    expect(await told(bo)).toEqual([notice("training_friend.asked", "training_friends")]);
    expect(await told(anna)).toEqual([]);
    await admin("UPDATE training_friendships SET status = 'friends', friends_since = now()");
    await send("training_friend.accepted", { friendshipId: id });
    // The same as a used code: `asked_by` is whoever showed it.
    await send("training_friend.code_used", { friendshipId: id });
    expect(await told(anna)).toEqual([
      notice("training_friend.accepted", "training_friends"),
      notice("training_friend.code_used", "training_friends"),
    ]);
    expect(await told(bo)).toHaveLength(1);
  });

  it("of a question that has been answered or taken back go to nobody", async () => {
    const [anna, bo] = [await person(), await person()];
    const id = await friendship(anna, bo, {
      status: "asked",
      friends_since: null,
      refused_at: new Date(),
    });
    await send("training_friend.asked", { friendshipId: id });
    await send("training_friend.asked", { friendshipId: uuidv7() });
    expect(await told(bo)).toEqual([]);
  });

  it("of a comment go to the other of the two, and to no other friend", async () => {
    const [anna, bo, cia] = [await person(), await person(), await person()];
    const id = await friendship(anna, bo);
    await friendship(cia, anna);
    const w = await workout(anna);
    await send("friend_comment.written", { commentId: await comment(w, anna, id, false) });
    expect(await told(anna)).toEqual([notice("friend_comment.received", "workout", w)]);
    await send("friend_comment.written", { commentId: await comment(w, anna, id, true) });
    const [mine] = await told(bo);
    expect(mine).toMatchObject({ type: "friend_comment.received", subject_type: "friend_workout" });
    // By the ID friends know, which does not say when it was written down.
    expect(mine!.subject_id).not.toBe(w);
    const reported = await comment(w, anna, id, true);
    await admin("UPDATE workout_friend_comments SET hidden_at = now() WHERE id = $1", [reported]);
    await send("friend_comment.written", { commentId: reported });
    // No longer friends.
    await admin("UPDATE people SET birth_date = current_date - 3650 WHERE id = $1", [anna]);
    await send("friend_comment.written", { commentId: await comment(w, anna, id, true) });
    expect(await told(bo)).toHaveLength(1);
    expect(await told(cia)).toEqual([]);
  });

  it("of a report between adults go to those who moderate, never to the one it is about", async () => {
    const [anna, bo, moderator, other] = [
      await person(),
      await person(),
      await person(),
      await person(),
    ];
    for (const id of [bo, moderator]) await addOperator(t, id);
    await addOperator(t, other, { capabilities: ["billing"] });
    const [report] = await admin<{ id: string }>(
      `INSERT INTO workout_friend_comment_reports (reporter_person_id, reported_person_id, reason,
         written_at, sealed) VALUES ($1, $2, 'other', now(), 'Hemligt') RETURNING id`,
      [anna, bo],
    );
    await send("friend_comment.reported", { reportId: report!.id, clubId: null });
    expect(await told(moderator)).toEqual([
      notice("ops.friend_comment.reported", "ops_friend_comments", report!.id),
    ]);
    for (const id of [anna, bo, other]) expect(await told(id)).toEqual([]);
  });
});

describe("training:clean_up_friends", () => {
  it("takes what is too old, and leaves the rest", async () => {
    await admin("DELETE FROM training_friendships");
    const people: string[] = [];
    for (let i = 0; i < 6; i++) people.push(await person());
    const [a, b, c, d, e, f] = people as [string, string, string, string, string, string];
    const child = await person(15);
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
    const asked = (days: number) => ({ status: "asked", friends_since: null, asked_at: ago(days) });
    await friendship(a, b, asked(15));
    const open = await friendship(a, c, asked(13));
    const friends = await friendship(a, d);
    // Made between two under 18, of whom one has become an adult.
    await friendship(a, child, { young: true });
    // Two under 18 without a team in common: rests, and is deleted after 30 days.
    const mate = await person(14);
    const rests = await friendship(child, mate, { young: true });
    await friendship(mate, await person(16), { young: true, rests_since: ago(31) });
    await admin(
      `INSERT INTO training_friend_codes (person_id, code_hash, expires_at)
       VALUES ($1, 'old', now() - interval '1 minute'), ($2, 'new', now() + interval '1 hour')`,
      [e, f],
    );
    await admin(
      `INSERT INTO training_friend_refusals (person_id, asker_person_id, until)
       VALUES ($1, $2, now() - interval '1 minute'), ($2, $1, now() + interval '1 hour')`,
      [e, f],
    );
    await cleanUpTrainingFriends(t.db);
    const left = await admin<{ id: string; resting: boolean }>(
      "SELECT id, rests_since IS NOT NULL AS resting FROM training_friendships ORDER BY id",
    );
    expect(left).toEqual([
      { id: open, resting: false },
      { id: friends, resting: false },
      { id: rests, resting: true },
    ]);
    expect(await admin("SELECT code_hash FROM training_friend_codes")).toEqual([
      { code_hash: "new" },
    ]);
    expect(
      await admin("SELECT person_id FROM training_friend_refusals WHERE until < now()"),
    ).toEqual([]);
    expect(
      await admin("SELECT 1 FROM training_friend_refusals WHERE person_id = $1", [f]),
    ).toHaveLength(1);
    expect(await cleanUpTrainingFriends(t.db)).toBe(0);
  });
});
