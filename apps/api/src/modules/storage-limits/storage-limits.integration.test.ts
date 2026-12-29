// SPDX-License-Identifier: AGPL-3.0-only
// The limits for training programmes' pictures and films (P3.38): only an
// operator with `maintenance` and a second factor reads or changes them, and
// every change is recorded. What an upload does with them is tested in
// my-training/training-programmes.integration.test.ts.
import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { StorageUse } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

const STANDARD = { trainingFilmMb: 25, trainingPersonMb: 250, trainingTotalGb: 50 };

let t: TestDatabase;
let app: TestApp;
let operator: BuiltPerson;
/** Every capability but `maintenance`. */
let other: BuiltPerson;

beforeAll(async () => {
  t = await createTestDatabase();
  const s = createCoreServices(t.db);
  operator = await buildPerson(s);
  await addOperator(t, operator.id, { label: "Drift", capabilities: ["maintenance"] });
  other = await buildPerson(s);
  await addOperator(t, other.id, {
    label: "Annan",
    capabilities: ["support", "clubs", "messages", "billing", "operators"],
  });
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

async function api(
  method: "GET" | "PUT",
  body?: Record<string, unknown>,
  { person = operator, mfa = true } = {},
) {
  const res = await app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: "/api/v1/ops/storage",
      headers: { authorization: `Bearer ${await devToken(person.id, { mfa })}` },
      ...(body ? { payload: body } : {}),
    });
  return { status: res.statusCode, json: res.json<StorageUse>() };
}
const recorded = async () => {
  const { rows } = await t.query<{ fields: string[] }>(
    "admin",
    `SELECT changed_fields AS fields FROM audit.events
     WHERE action = 'storage.settings.changed' ORDER BY id`,
  );
  const { rows: actions } = await t.query<{ n: number }>(
    "admin",
    "SELECT count(*)::int AS n FROM ops.operator_actions WHERE action = 'storage.settings.changed'",
  );
  expect(actions[0]!.n).toBe(rows.length);
  return rows.map((r) => r.fields);
};

describe("the limits for training programmes' files", () => {
  it("are nobody's without `maintenance` or a second factor", async () => {
    for (const options of [{ person: other }, { mfa: false }]) {
      expect((await api("GET", undefined, options)).status).toBe(403);
      expect((await api("PUT", STANDARD, options)).status).toBe(403);
    }
    const seen = await t.db.withActor(
      { personId: other.id, actorKind: "operator" },
      async (tx) =>
        (
          await tx.execute(sql`
            WITH u AS (UPDATE ops.storage_settings SET training_total_gb = 1 RETURNING 1)
            SELECT 1 FROM u UNION ALL SELECT 1 FROM ops.storage_settings
            UNION ALL SELECT 1 FROM ops.storage_status`)
        ).rows,
    );
    expect(seen).toEqual([]);
  });

  it("are shown with what is used, and changed also below that", async () => {
    expect(await api("GET")).toEqual({
      status: 200,
      json: { ...STANDARD, usedBytes: 0, countedAt: null },
    });
    await t.query(
      "admin",
      "UPDATE ops.storage_status SET training_bytes = 3e9, counted_at = '2026-12-29T03:00:00Z'",
    );
    const changed = { trainingFilmMb: 20, trainingPersonMb: 250, trainingTotalGb: 1 };
    const now = {
      status: 200,
      json: { ...changed, usedBytes: 3e9, countedAt: "2026-12-29T03:00:00.000Z" },
    };
    expect(await api("PUT", changed)).toEqual(now);
    expect(await recorded()).toEqual([["trainingFilmMb", "trainingTotalGb"]]);
    // The same again is no change.
    expect(await api("PUT", changed)).toEqual(now);
    expect(await recorded()).toHaveLength(1);
  });

  it("have bounds, and a film fits in a person's room", async () => {
    for (const wrong of [
      { trainingFilmMb: 9 },
      { trainingTotalGb: 0 },
      { trainingFilmMb: 200, trainingPersonMb: 199 },
    ]) {
      expect((await api("PUT", { ...STANDARD, ...wrong })).status).toBe(400);
    }
  });
});
