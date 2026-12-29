// SPDX-License-Identifier: AGPL-3.0-only
// Which files a verified backup must hold (docs/operations/backup-restore.md).
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { checkRestoredDatabase, FILES_NOT_BACKED_UP, STORED_FILES } from "./backup.ts";
import { testEnv } from "./testing/env.ts";
import { createTestDatabase, type TestDatabase, type TestSession } from "./testing/index.ts";
import { withDatabase } from "./urls.ts";

let t: TestDatabase;
let session: TestSession;

beforeAll(async () => {
  t = await createTestDatabase();
  session = await t.connect("admin");
});
afterAll(async () => {
  await session?.end();
  await t?.drop();
});

describe("files the database points at", () => {
  it("knows every table with an object key", async () => {
    const { rows } = await session.query<{ column: string }>(
      `SELECT table_schema || '.' || table_name || ' ' || column_name AS column
       FROM information_schema.columns
       WHERE column_name LIKE '%object\\_key' AND table_schema NOT IN ('pg_catalog', 'information_schema')`,
    );
    const known = new Set(STORED_FILES.map((f) => `${f.table} ${f.key}`));
    const unknown = rows
      .map((r) => r.column)
      .filter((c) => !known.has(c) && !FILES_NOT_BACKED_UP.includes(c.split(" ")[0]!));
    expect(unknown).toEqual([]);
  });

  it("samples what is stored, not what is new, refused or deleted", async () => {
    // Without foreign keys and triggers: only the files matter here.
    await session.query("SET session_replication_role = replica");
    await session.query(
      `INSERT INTO document_versions
         (club_id, document_id, number, object_key, file_name, size, content_type, status, object_deleted_at, updated_at)
       SELECT uuidv7(), uuidv7(), 1, 'documents/' || name, 'a.pdf', 1, 'application/pdf', status,
         CASE WHEN deleted THEN now() END, now() - age
       FROM (VALUES ('old', 'clean', false, interval '1 day'),
         ('new', 'clean', false, interval '1 minute'),
         ('refused', 'infected', false, interval '1 day'),
         ('deleted', 'clean', true, interval '1 day')) v (name, status, deleted, age)`,
    );
    const { rows } = await session.query<{ id: string }>(
      `INSERT INTO person_pictures (person_id, status, content_type, size, uploaded_by_person_id, updated_at)
       VALUES (uuidv7(), 'ready', 'image/png', 1, uuidv7(), now() - interval '1 day') RETURNING id`,
    );
    const { rows: media } = await session.query<{ id: string; kind: string }>(
      `INSERT INTO training_media (id, person_id, kind, state, shows, content_type, size, width, height, seconds, updated_at)
       SELECT uuidv7(), uuidv7(), kind, state, 'nobody', 'x', 1, 1, 1, 1, now() - interval '1 day'
       FROM (VALUES ('picture', 'ready'), ('film', 'ready'), ('film', 'refused')) v (kind, state)
       RETURNING id, kind || ' ' || state AS kind`,
    );
    const mediaId = (kind: string) => media.find((m) => m.kind === kind)!.id;
    await session.query("SET session_replication_role = origin");
    const { objectKeys } = await checkRestoredDatabase(
      withDatabase(testEnv().adminUrl, new URL(t.url("owner")).pathname.slice(1)),
    );
    expect(objectKeys.sort()).toEqual(
      [
        ...["documents/old", `pictures/${rows[0]!.id}`],
        `training-media/${mediaId("picture ready")}`,
        `training-media/${mediaId("film ready")}/film.mp4`,
      ].sort(),
    );
  });
});
