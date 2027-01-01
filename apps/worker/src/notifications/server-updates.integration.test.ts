// SPDX-License-Identifier: AGPL-3.0-only
// Updates of the server (P3.26 part E): one notice for each outcome, in the
// app and never by e-mail, to the operators who look after the server.
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { renderNotice } from "@laganda/server-kit/notifications";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, expect, it } from "vitest";

import { notificationsHandler } from "./handler.ts";

let t: TestDatabase;
const [maintainer, support, member] = [uuidv7(), uuidv7(), uuidv7()];

beforeAll(async () => {
  t = await createTestDatabase();
  for (const person of [maintainer, support, member]) {
    await t.query(
      "admin",
      "INSERT INTO people (id, given_name, family_name, birth_date) VALUES ($1, 'Test', 'Person', '1980-01-01')",
      [person],
    );
    await t.query(
      "admin",
      "INSERT INTO accounts (person_id, email, email_verified_at, locale) VALUES ($1, $2, now(), 'sv')",
      [person, `p-${person.slice(-12)}@example.test`],
    );
  }
  await addOperator(t, maintainer, { label: "Drift", capabilities: ["maintenance"] });
  await addOperator(t, support, { label: "Support", capabilities: ["support"] });
});
afterAll(() => t?.drop());

const handler = notificationsHandler({
  channels: { email: true, push: true },
  mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
});

async function told(server: "this" | "test", result: string, kind = "deploy") {
  const { rows: updates } = await t.query<{ id: string }>(
    "admin",
    `INSERT INTO ops.server_updates (server, kind, finished_at, version, result, detail)
     VALUES ($1, $3, now(), 'v1.2.0', $2, 'a line from the log') RETURNING id`,
    [server, result, kind],
  );
  const updateId = updates[0]!.id;
  const event = {
    id: uuidv7(),
    type: "platform.server.updated",
    payload: { updateId },
    idempotencyKey: updateId,
  };
  // Twice, as a redelivered event: one notice.
  for (let i = 0; i < 2; i += 1) {
    await t.db.withSystem("test", {}, (tx) => handler.handle(event as never, tx));
  }
  const { rows } = await t.query<{
    recipient_person_id: string;
    type: string;
    subject_type: string;
    params: Record<string, unknown>;
    emails: number;
  }>(
    "admin",
    `SELECT recipient_person_id, type, subject_type, params,
       (SELECT count(*)::int FROM notification_deliveries d WHERE d.notification_id = n.id) AS emails
     FROM notifications n WHERE subject_id = $1`,
    [updateId],
  );
  return rows.map(({ type, params, subject_type, ...row }) => ({
    to: row.recipient_person_id,
    emails: row.emails,
    ...renderNotice("sv", {
      type,
      params,
      subjectType: subject_type,
      subjectId: updateId,
      clubId: null,
      clubName: null,
    }),
  }));
}

it("tells whoever looks after the server, once and in the app", async () => {
  expect(await told("this", "ok")).toEqual([
    {
      to: maintainer,
      emails: 0,
      title: "Servern har uppdaterats",
      body: "Den kör nu v1.2.0.",
      link: "/ops/updates",
    },
  ]);
  expect(await told("test", "rolled_back")).toMatchObject([
    {
      emails: 0,
      title: "Testservern kunde inte uppdateras",
      body: "Uppdateringen till v1.2.0 gick inte. Den förra versionen är tillbaka.",
    },
  ]);
  expect(await told("this", "failed")).toMatchObject([
    {
      title: "Servern kunde inte uppdateras",
      body: expect.stringContaining("Titta till servern") as string,
    },
  ]);
});

it("tells of the rest of the server in the same way, and each in its own words", async () => {
  const titles = new Set<string>();
  for (const kind of ["refresh", "weekly_on", "weekly_off", "hold", "release", "os_install"]) {
    const [notice, ...others] = await told("this", "ok", kind);
    expect(others).toEqual([]);
    expect(notice).toMatchObject({ to: maintainer, emails: 0, link: "/ops/updates" });
    titles.add(notice!.title);
  }
  expect(titles.size).toBe(6);
  expect(await told("this", "ok", "restart")).toMatchObject([
    { title: "Servern har startats om", body: "Allt svarar som det ska." },
  ]);
  expect(await told("this", "rolled_back", "refresh")).toMatchObject([
    {
      title: "Tjänsternas säkerhetsuppdateringar gick inte",
      body: "En tjänst fungerade inte med sin uppdatering och kör som förut.",
    },
  ]);
  expect(await told("this", "failed", "restart")).toMatchObject([{ body: "Titta till servern." }]);
});
