// SPDX-License-Identifier: AGPL-3.0-only
// A group's own files (P3.29 part A, ADR 0094) through the API: a file goes
// straight to the group, in a folder made for the first one; who reads and
// who puts files there; and that the storage limit and the scan are the same
// as for every other file.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import type { GroupFiles, UploadStarted } from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import { buildClub, buildFamily, buildPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

loadEnvFiles();
const S3 = {
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  // Uploads and downloads go straight to the local storage in tests.
  S3_PUBLIC_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILES ?? "laganda-files",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
};
const storageConfig = objectStorageConfig(S3);
if (!storageConfig) throw new Error("S3_* must be set (pnpm dev:services)");
const storage = new ObjectStorage(storageConfig);

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db, { storage });
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    DOCUMENTS_CLUB_LIMIT_MB: "1",
    ...S3,
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Who = { id: string };
async function call(person: Who, method: "GET" | "POST", url: string, body?: unknown) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(person.id)}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
const admin = async <T extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<T>("admin", text, values)).rows;

async function setting() {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["documents"]);
  const team = await s.groups.createGroup(club.ctx, { name: "F9", kind: "team" });
  const other = await s.groups.createGroup(club.ctx, { name: "P9", kind: "team" });
  const join = async (groupId: string, fn: "member" | "head_coach") => {
    const person = await buildPerson(s);
    await s.memberships.addMember(club.ctx, person.id);
    await s.memberships.addToGroup(club.ctx, groupId, person.id, fn);
    return person;
  };
  const coach = await join(team.id, "head_coach");
  const player = await join(team.id, "member");
  const outside = await join(other.id, "head_coach");
  const family = await buildFamily(s, { club, childBirthDate: "2017-04-01" });
  await s.memberships.addToGroup(club.ctx, team.id, family.child.id, "member");
  return { club, team, coach, player, outside, family };
}
type Setting = Awaited<ReturnType<typeof setting>>;

const DATA = Buffer.from("%PDF-1.4\npacking list\n%%EOF\n");
const start = (x: Setting, who: Who, fileName = "Packlista.pdf", size = DATA.length) =>
  call(who, "POST", `/groups/${x.team.id}/files`, { fileName, size });
async function add(x: Setting, fileName: string): Promise<UploadStarted> {
  const res = await start(x, x.coach, fileName);
  expect(res.statusCode, res.body).toBe(201);
  const started = res.json<UploadStarted>();
  const put = await fetch(started.uploadUrl, {
    method: "PUT",
    headers: started.headers,
    body: new Uint8Array(DATA),
  });
  expect(put.status).toBe(200);
  const done = await call(
    x.coach,
    "POST",
    `/clubs/${x.club.id}/documents/${started.documentId}/versions/${started.versionId}/uploaded`,
  );
  expect(done.statusCode).toBe(204);
  return started;
}
const clean = async ({ documentId, versionId }: UploadStarted) => {
  await admin("UPDATE document_versions SET status = 'clean', scanned_at = now() WHERE id = $1", [
    versionId,
  ]);
  await admin("UPDATE documents SET current_version_id = $2 WHERE id = $1", [
    documentId,
    versionId,
  ]);
};
async function files(x: Setting, who: Who): Promise<GroupFiles> {
  const res = await call(who, "GET", `/groups/${x.team.id}/files`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<GroupFiles>();
}
const folders = (x: Setting) =>
  admin<{ id: string; name: string }>(
    "SELECT id, name FROM document_folders WHERE group_id = $1 AND deleted_at IS NULL ORDER BY id",
    [x.team.id],
  );

describe("a group's files", () => {
  it("need no folder first, and are read by the group and the guardians after the scan", async () => {
    const x = await setting();
    expect(await files(x, x.player)).toMatchObject({
      folder: null,
      documents: [],
      canManage: false,
    });
    const started = await add(x, "Packlista.pdf");
    expect((await files(x, x.coach)).documents).toHaveLength(1);
    expect((await files(x, x.player)).documents).toEqual([]);
    await clean(started);
    for (const who of [x.player, x.family.guardian]) {
      expect((await files(x, who)).documents.map((d) => d.name)).toEqual(["Packlista.pdf"]);
    }
    // One folder, which the page does not show as a folder.
    await add(x, "Schema.pdf");
    expect(await folders(x)).toMatchObject([{ name: "Filer" }]);
    expect((await files(x, x.coach)).folders).toEqual([]);
  });

  it("are put there by its leaders only, and read by nobody outside", async () => {
    const x = await setting();
    await clean(await add(x, "Packlista.pdf"));
    expect((await start(x, x.player)).statusCode).toBe(403);
    expect((await start(x, x.outside)).statusCode).toBe(403);
    expect((await start(x, x.family.guardian)).statusCode).toBe(403);
    const outside = await call(x.outside, "GET", `/groups/${x.team.id}/files`);
    expect(outside.body).not.toContain("Packlista");
    const otherClub = (await buildClub(s)).manager;
    expect((await call(otherClub, "GET", `/groups/${x.team.id}/files`)).statusCode).toBe(404);
    expect((await start(x, otherClub)).statusCode).toBe(404);
    // Who has left reads them no longer.
    await admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [
      x.player.id,
    ]);
    const left = await call(x.player, "GET", `/groups/${x.team.id}/files`);
    expect(left.body).not.toContain("Packlista");
  });

  it("two first files at the same time make one folder", async () => {
    const x = await setting();
    const both = await Promise.all([start(x, x.coach, "A.pdf"), start(x, x.coach, "B.pdf")]);
    expect(both.map((r) => r.statusCode)).toEqual([201, 201]);
    expect(await folders(x)).toHaveLength(1);
  });

  it("leave the group's other folders as they are", async () => {
    const x = await setting();
    const made = await call(x.coach, "POST", `/clubs/${x.club.id}/groups/${x.team.id}/folders`, {
      name: "Matchschema",
    });
    expect(made.statusCode, made.body).toBe(201);
    await add(x, "Packlista.pdf");
    expect((await folders(x)).map((f) => f.name)).toEqual(["Matchschema", "Filer"]);
    const shown = await files(x, x.coach);
    expect(shown.folder?.name).toBe("Filer");
    expect(shown.folders.map((f) => f.name)).toEqual(["Matchschema"]);
  });

  it("never land in a folder that is for others too, or for fewer", async () => {
    const x = await setting();
    const made = await call(x.coach, "POST", `/clubs/${x.club.id}/groups/${x.team.id}/folders`, {
      ...{ name: "Filer", audience: [{ kind: "group", groupId: x.team.id }, { kind: "club" }] },
    });
    if (made.statusCode !== 201) {
      // Whoever may not choose that audience: the same folder, made here.
      const plain = await call(x.coach, "POST", `/clubs/${x.club.id}/groups/${x.team.id}/folders`, {
        name: "Filer",
      });
      expect(plain.statusCode, plain.body).toBe(201);
      await admin(
        `INSERT INTO audience_entries (club_id, audience_id, kind)
         SELECT f.club_id, f.audience_id, 'club' FROM document_folders f WHERE f.id = $1`,
        [plain.json<{ id: string }>().id],
      );
    }
    await add(x, "Packlista.pdf");
    expect((await folders(x)).map((f) => f.name)).toEqual(["Filer", "Filer 2"]);
    const shown = await files(x, x.coach);
    expect(shown.folder?.name).toBe("Filer 2");
    expect(shown.folders.map((f) => f.name)).toEqual(["Filer"]);
  });

  it("obey the club's storage and the file types", async () => {
    const x = await setting();
    const full = await start(x, x.coach, "Stor.pdf", 1024 * 1024 + 1);
    expect(full.statusCode).toBeGreaterThanOrEqual(400);
    expect(full.body).toContain("storage");
    expect((await start(x, x.coach, "virus.exe")).statusCode).toBe(415);
    expect(await folders(x)).toEqual([]);
  });
});
