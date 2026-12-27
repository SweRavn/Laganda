// SPDX-License-Identifier: AGPL-3.0-only
// Assessments and personal data breaches in the worker (P3.31 parts B to D,
// ADR 0091): the reminders of the 72 hours, who is told what (never the
// content), what is deleted, and the operators' message about a breach, which
// becomes a breach to assess at each club.

import { outbox } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { countPlatformMessage, sendPlatformMessage } from "./platform-messages.ts";
import { runPrivacyFollowUp } from "./privacy-follow-up.ts";

let t: TestDatabase;
const club = uuidv7();
const [manager, contact, treasurer] = [uuidv7(), uuidv7(), uuidv7()];

const admin = async <T extends Record<string, unknown>>(text: string, params: unknown[] = []) =>
  (await t.query<T>("admin", text, params)).rows;

beforeAll(async () => {
  t = await createTestDatabase();
  for (const id of [manager, contact, treasurer]) {
    await admin("INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Secret', 'Name')", [
      id,
    ]);
    await admin(
      "INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())",
      [id, `${id}@example.test`],
    );
  }
  // In one transaction: a club always has a manager.
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Incident IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [club, `incident-${club.slice(-8)}`],
    );
    await c.query(
      `INSERT INTO club_role_assignments (club_id, person_id, role) VALUES
         ($1, $2, 'club_manager'), ($1, $3, 'data_protection_contact'), ($1, $4, 'treasurer')`,
      [club, manager, contact, treasurer],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
}, 120_000);
afterAll(async () => {
  await t?.drop();
});
beforeEach(async () => {
  await admin("DELETE FROM privacy_breaches");
  await admin("DELETE FROM privacy_assessments");
  await admin("DELETE FROM notifications");
  await admin("UPDATE outbox.events SET status = 'done'");
});

const newBreach = async (due: string, values = "'open', NULL") =>
  (
    await admin<{ id: string }>(
      `INSERT INTO privacy_breaches (club_id, source, known_at, due_at, recorded_by_person_id,
         details_sealed, risk, authority_status, state, closed_at)
       SELECT $1, 'club', now(), now() + $2::interval, $3, 'sealed',
         CASE WHEN v.state = 'closed' THEN 'none' ELSE 'unknown' END,
         CASE WHEN v.state = 'closed' THEN 'not_needed' ELSE 'undecided' END, v.state, v.closed_at::timestamptz
       FROM (SELECT ${values}) AS v (state, closed_at) RETURNING id`,
      [club, due, contact],
    )
  )[0]!.id;

const notices = notificationsHandler({
  channels: { push: false, email: false },
  mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
});
async function dispatch() {
  const events = await admin<{ id: string }>(
    "SELECT id FROM outbox.events WHERE status <> 'done' ORDER BY created_at, id",
  );
  for (const { id } of events) await outbox.dispatch(t.db, id, [notices]);
}
const publish = (type: never, payload: Record<string, string>) =>
  t.db.withSystem("test", { clubId: club }, (tx) => outbox.publish(tx, type, payload as never));
const told = async () =>
  (
    await admin<{ who: string; type: string }>(
      "SELECT recipient_person_id AS who, type FROM notifications ORDER BY type",
    )
  )
    .map((n) => `${n.type}:${n.who}`)
    .toSorted();

describe("the 72 hours", () => {
  it("reminds once a day before, and after them until something is decided", async () => {
    await newBreach("60 hours");
    await newBreach("20 hours");
    const late = await newBreach("-1 hour");
    expect(await runPrivacyFollowUp(t.db)).toMatchObject({ reminded: 1, late: 1 });
    expect(await runPrivacyFollowUp(t.db)).toMatchObject({ reminded: 0, late: 0 });
    await dispatch();
    expect(await told()).toEqual(
      [
        `privacy_breach.due_soon:${contact}`,
        `privacy_breach.due_soon:${manager}`,
        `privacy_breach.overdue:${contact}`,
        `privacy_breach.overdue:${manager}`,
      ].toSorted(),
    );
    const again = "UPDATE privacy_breaches SET late_told_at = now() - interval '4 days'";
    await admin(`${again} WHERE id = $1`, [late]);
    expect(await runPrivacyFollowUp(t.db)).toMatchObject({ late: 1 });
    await admin(
      `UPDATE privacy_breaches SET late_told_at = now() - interval '4 days',
         authority_status = 'not_needed' WHERE id = $1`,
      [late],
    );
    expect(await runPrivacyFollowUp(t.db)).toMatchObject({ late: 0 });
  });

  it("a new one is told to the others who handle it, with IDs only", async () => {
    const breachId = await newBreach("72 hours");
    await publish("privacy_breach.recorded" as never, { clubId: club, breachId });
    await dispatch();
    expect(await told()).toEqual([`privacy_breach.recorded:${manager}`]);
    const rows = await admin("SELECT to_jsonb(n)::text AS row FROM notifications n");
    expect(JSON.stringify(rows)).not.toMatch(/Secret|example\.test|sealed/);
  });

  it("is deleted five years after it was closed", async () => {
    await newBreach("-1 hour", "'closed', now() - interval '61 months'");
    const kept = await newBreach("-1 hour", "'closed', now() - interval '59 months'");
    expect(await runPrivacyFollowUp(t.db)).toMatchObject({ deletedBreaches: 1 });
    expect(await admin("SELECT id FROM privacy_breaches")).toEqual([{ id: kept }]);
  });
});

describe("assessments", () => {
  const decided = (version: number, months: number) =>
    admin(
      `INSERT INTO privacy_assessments (club_id, function_key, version, state, decision,
         decision_reason, decided_at)
       VALUES ($1, 'public_page', $2, 'decided', 'on', 'x', now() - make_interval(months => $3))`,
      [club, version, months],
    );

  it("a club that had functions on is asked once, whatever their number", async () => {
    await admin(
      `INSERT INTO privacy_assessments (club_id, function_key, version, state)
       VALUES ($1, 'public_page', 1, 'asked'), ($1, 'public_squads', 1, 'asked')`,
      [club],
    );
    expect(await runPrivacyFollowUp(t.db)).toMatchObject({ asked: 1 });
    expect(await runPrivacyFollowUp(t.db)).toMatchObject({ asked: 0 });
    await dispatch();
    expect(await told()).toEqual(
      [manager, contact, treasurer].map((id) => `privacy_assessment.asked:${id}`).toSorted(),
    );
  });

  it("each step tells whoever is next, never whoever did it", async () => {
    const [row] = await admin<{ id: string }>(
      `INSERT INTO privacy_assessments (club_id, function_key, version, state, purpose, audience,
         risks, written_by_person_id, written_at, advice, advised_by_person_id, advised_at)
       VALUES ($1, 'public_page', 1, 'waiting', 'a', 'b', 'c', $2, now(), 'go_ahead', $3, now())
       RETURNING id`,
      [club, manager, contact],
    );
    const payload = { clubId: club, assessmentId: row!.id };
    await publish("privacy_assessment.written" as never, payload);
    await publish("privacy_assessment.advised" as never, payload);
    await dispatch();
    expect(await told()).toEqual(
      [
        `privacy_assessment.written:${contact}`,
        `privacy_assessment.advised:${manager}`,
        `privacy_assessment.advised:${treasurer}`,
      ].toSorted(),
    );
  });

  it("goes five years after a newer decision replaced it; the latest stays", async () => {
    await decided(1, 100);
    await decided(2, 61);
    await decided(3, 10);
    expect(await runPrivacyFollowUp(t.db)).toMatchObject({ deletedAssessments: 1 });
    expect(await admin("SELECT version FROM privacy_assessments ORDER BY version")).toEqual([
      { version: 2 },
      { version: 3 },
    ]);
  });

  it("newer is by the decision: one that waited while a later one skipped it stays", async () => {
    await decided(1, 61);
    await decided(2, 70);
    expect(await runPrivacyFollowUp(t.db)).toMatchObject({ deletedAssessments: 1 });
    expect(await admin("SELECT version FROM privacy_assessments")).toEqual([{ version: 1 }]);
  });
});

describe("a breach the operators tell about (part D)", () => {
  it("reaches the managers and the contact, and is a breach to assess at the club, once", async () => {
    const [message] = await admin<{ id: string }>(
      `INSERT INTO platform_messages (kind, audience, all_clubs, texts, created_by_person_id,
         breach_data_kinds, breach_happened_at)
       VALUES ('security', 'managers', false, $2, $1, '{names_contact}', now() - interval '1 day')
       RETURNING id`,
      [manager, JSON.stringify({ sv: { title: "Titel", body: "Text" } })],
    );
    const id = message!.id;
    await admin("INSERT INTO platform_message_clubs (message_id, club_id) VALUES ($1, $2)", [
      id,
      club,
    ]);
    await countPlatformMessage(t.db, id);
    const [counted] = await admin("SELECT audience_people FROM platform_messages WHERE id = $1", [
      id,
    ]);
    expect(counted).toEqual({ audience_people: 2 });
    await admin(
      `UPDATE platform_messages SET status = 'sending', sent_at = now(), sent_by_person_id = $2
       WHERE id = $1`,
      [id, manager],
    );
    const channels = { push: false, email: false };
    expect(await sendPlatformMessage(t.db, id, channels)).toBe(1);
    expect(await sendPlatformMessage(t.db, id, channels)).toBe(0);
    expect(await told()).toEqual(
      [manager, contact].map((who) => `platform.message.security:${who}`).toSorted(),
    );
    const rows = await admin(
      `SELECT source, state, risk, data_kinds, operator_texts->'sv'->>'title' AS title,
         extract(epoch FROM due_at - known_at)::int / 3600 AS hours FROM privacy_breaches`,
    );
    expect(rows).toEqual([
      {
        source: "operator",
        state: "open",
        risk: "unknown",
        data_kinds: ["names_contact"],
        title: "Titel",
        hours: 72,
      },
    ]);
    // The message goes after two years; the club's record stays.
    await admin("DELETE FROM platform_messages WHERE id = $1", [id]);
    expect(await admin("SELECT platform_message_id AS message FROM privacy_breaches")).toEqual([
      { message: null },
    ]);
  });
});
