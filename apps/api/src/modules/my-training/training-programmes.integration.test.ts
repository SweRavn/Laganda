// SPDX-License-Identifier: AGPL-3.0-only
// One's own training programmes (P3.38 part A, ADR 0100) through the HTTP API
// and the local object storage. Every address is walked as another member, a
// leader, a club manager, an operator, a relative and the guardian of a child
// of 12, 13 and 17. A programme sent twice is one, two devices do not write
// over each other, and a picture or film is only ever in one programme of the
// same person. Taking it out, taking the consent back and erasure leave
// neither rows nor files; a merge and its undoing keep them together.

import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import {
  ON_BEHALF_OF_HEADER,
  TRAINING_CONSENT_TEXT_VERSION,
  TRAINING_MEDIA_LIMITS,
  TRAINING_MEDIA_SECONDS,
  TRAINING_PROGRAMME_LIMITS,
  type TrainingMedia,
  type TrainingMediaUpload,
  trainingMediaUploadKey,
  type TrainingProgramme,
  type TrainingProgrammes,
  uuidv7,
  type Workout,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { actor, buildClub, buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

loadEnvFiles();
const s3 = {
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILES ?? "laganda-files",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
};
const storageConfig = objectStorageConfig(s3);
if (!storageConfig) throw new Error("S3_* must be set (pnpm dev:services)");
const storage = new ObjectStorage(storageConfig);

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let env: Record<string, string>;

beforeAll(async () => {
  t = await createTestDatabase();
  const keys = { masterKeys: `test:${generateKeyBase64()}`, blindIndexKey: generateKeyBase64() };
  s = createCoreServices(t.db, {
    storage,
    encryption: new FieldEncryption(
      createKeyring({
        masterKeys: parseMasterKeys(keys.masterKeys),
        blindIndexKey: keys.blindIndexKey,
      }),
    ),
  });
  env = {
    ENCRYPTION_MASTER_KEYS: keys.masterKeys,
    BLIND_INDEX_KEY: keys.blindIndexKey,
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...(s3 as Record<string, string>),
    ...NO_RATE_LIMITS,
  };
  app = await createTestApp(env);
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "DELETE" | "PATCH" | "POST";

async function api(
  personId: string,
  method: Method,
  url: string,
  body?: unknown,
  options: { onBehalfOf?: string; on?: TestApp } = {},
) {
  return (options.on ?? app).app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        authorization: `Bearer ${await devToken(personId, { mfa: true })}`,
        ...(options.onBehalfOf ? { [ON_BEHALF_OF_HEADER]: options.onBehalfOf } : {}),
      },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
type Answer = Awaited<ReturnType<typeof api>>;
const detail = (res: Answer) => res.json<{ detail?: string }>().detail;
function ok<T>(res: Answer): T {
  expect(res.statusCode, res.body).toBe(200);
  return res.json<T>();
}

const SECRET = "Rehab för axeln";
const PROGRAMMES = "/me/training-programmes";

const exercise = (media: string[] = [], more: Record<string, unknown> = {}) => ({
  id: uuidv7(),
  name: "Axelrotation",
  text: "Långsamt, **utan** ryck.",
  sets: [{ reps: 12 }, { reps: 12 }],
  media: media.map((mediaId) => ({ mediaId, alt: "Så ser det ut" })),
  ...more,
});
const session = (media: string[] = [], more: Record<string, unknown> = {}) => ({
  id: uuidv7(),
  title: "Gym",
  form: "gym",
  exercises: [exercise(media)],
  ...more,
});
const content = (...sessions: object[]) => ({ title: SECRET, text: "Sex veckor.", sessions });

async function consent(by: string, personId?: string) {
  const res = await api(by, "PUT", "/me/training/consent", {
    textVersion: TRAINING_CONSENT_TEXT_VERSION,
    ...(personId ? { personId } : {}),
  });
  expect(res.statusCode, res.body).toBe(204);
}
async function someone(): Promise<BuiltPerson> {
  const person = await buildPerson(s);
  await consent(person.id);
  return person;
}
const add = async (by: string, sessions: object[] = [], more: Record<string, unknown> = {}) =>
  ok<TrainingProgramme>(
    await api(by, "POST", PROGRAMMES, {
      clientId: uuidv7(),
      content: content(...sessions),
      ...more,
    }),
  );
const save = (by: string, p: Pick<TrainingProgramme, "id" | "revision">, sessions: object[]) =>
  api(by, "PUT", `${PROGRAMMES}/${p.id}`, {
    revision: p.revision,
    content: content(...sessions),
  });
const list = async (by: string, personId?: string) =>
  ok<TrainingProgrammes>(
    await api(by, "GET", `${PROGRAMMES}${personId ? `?personId=${personId}` : ""}`),
  );

const picture = (more: Record<string, unknown> = {}) => ({
  id: uuidv7(),
  kind: "picture",
  contentType: "image/png",
  size: 5,
  shows: "self",
  ...more,
});
/** A row as the worker leaves it, without the way there. */
async function media(
  personId: string,
  more: { kind?: string; state?: string; size?: number; programmeId?: string } = {},
): Promise<string> {
  const { rows } = await t.query<{ id: string }>(
    "admin",
    `INSERT INTO training_media (id, person_id, kind, state, shows, content_type, size, width,
       height, seconds, programme_id)
     VALUES (uuidv7(), $1, $2, $3, 'nobody', 'image/webp', $4, 1600, 900,
       CASE $2 WHEN 'film' THEN 30 END, $5) RETURNING id`,
    [
      personId,
      more.kind ?? "picture",
      more.state ?? "ready",
      more.size ?? 1000,
      more.programmeId ?? null,
    ],
  );
  return rows[0]!.id;
}
const TABLES = ["training_programmes", "training_media", "workouts", "training_consents"] as const;
const count = async (table: (typeof TABLES)[number], personId: string) =>
  (
    await t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM ${table} WHERE person_id = $1`,
      [personId],
    )
  ).rows[0]!.n;
/** The files the worker is told to delete, or to look at. */
const events = async (type: "deleted" | "uploaded", mediaId: string) =>
  (
    await t.query<{ payload: unknown }>(
      "admin",
      "SELECT payload FROM outbox.events WHERE type = $1 AND payload->>'mediaId' = $2",
      [`training.media.${type}`, mediaId],
    )
  ).rows.map((r) => r.payload);

/** A birth date that makes the person this old today. */
const bornYearsAgo = (years: number) => {
  const d = new Date();
  const month = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  // 29 February in a year without it would roll over to 1 March: the 28th.
  if (d.getUTCMonth() !== month) d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
};

async function childOf(parent: BuiltPerson, years: number) {
  const { child } = await s.guardianships.addChild(actor(parent.id), {
    givenName: "Barn",
    familyName: parent.familyName,
    birthDate: bornYearsAgo(years),
  });
  return child;
}

describe("a programme", () => {
  it("needs the consent first", async () => {
    const me = await buildPerson(s);
    expect(await list(me.id)).toEqual({
      personId: me.id,
      canManage: false,
      canAddMedia: false,
      items: [],
      underReview: 0,
    });
    for (const [url, body] of [
      [PROGRAMMES, { clientId: uuidv7(), content: content() }],
      ["/me/training-media", picture()],
    ] as const) {
      expect(detail(await api(me.id, "POST", url, body)), url).toBe("training_consent_required");
    }
  });

  it("is added once per client ID, read, listed and deleted", async () => {
    const me = await someone();
    const sent = { clientId: uuidv7(), content: content(session(), session()) };
    const first = ok<TrainingProgramme>(await api(me.id, "POST", PROGRAMMES, sent));
    expect(first).toMatchObject({
      personId: me.id,
      clientId: sent.clientId,
      revision: 1,
      content: { title: SECRET },
      media: [],
      done: [],
      audience: "self",
      canManage: true,
      canAddMedia: true,
    });
    const again = await api(me.id, "POST", PROGRAMMES, { ...sent, content: content() });
    expect(ok(again)).toEqual(first);
    expect(await count("training_programmes", me.id)).toBe(1);
    expect(ok(await api(me.id, "GET", `${PROGRAMMES}/${first.id}`))).toEqual(first);
    expect(await list(me.id)).toEqual({
      personId: me.id,
      canManage: true,
      canAddMedia: true,
      items: [
        {
          id: first.id,
          title: SECRET,
          sessions: 2,
          lastDoneAt: null,
          updatedAt: first.updatedAt,
          canOpen: true,
          given: null,
          fromFriend: null,
        },
      ],
      underReview: 0,
    });
    expect((await api(me.id, "DELETE", `${PROGRAMMES}/${first.id}`)).statusCode).toBe(204);
    for (const method of ["GET", "DELETE"] as const) {
      expect((await api(me.id, method, `${PROGRAMMES}/${first.id}`)).statusCode).toBe(404);
    }
  });

  it("is not written over by another device; the same change sent again is no conflict", async () => {
    const me = await someone();
    const made = await add(me.id, [session()]);
    const mine = [session(), session()];
    const changed = ok<TrainingProgramme>(await save(me.id, made, mine));
    expect(changed).toMatchObject({ revision: 2, content: { sessions: [{}, {}] } });
    // The phone never got the answer.
    expect(ok(await save(me.id, made, mine))).toEqual(changed);
    const other = await save(me.id, made, [session()]);
    expect(other.statusCode).toBe(409);
    expect(detail(other)).toBe("training_programme_changed");
    expect(ok(await api(me.id, "GET", `${PROGRAMMES}/${made.id}`))).toEqual(changed);
    // Two at the same moment: one of them.
    const both = await Promise.all([
      save(me.id, changed, [session()]),
      save(me.id, changed, [session()]),
    ]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  });

  it("has a limit per person, also when they are added at the same moment", async () => {
    const me = await someone();
    await t.query(
      "admin",
      `INSERT INTO training_programmes (person_id, client_id, sealed)
       SELECT person_id, uuidv7(), sealed FROM training_programmes, generate_series(1, $2::int)
       WHERE id = $1`,
      [(await add(me.id)).id, TRAINING_PROGRAMME_LIMITS.perPerson - 2],
    );
    const both = await Promise.all(
      [1, 2].map(() => api(me.id, "POST", PROGRAMMES, { clientId: uuidv7(), content: content() })),
    );
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(detail(both.find((r) => r.statusCode === 409)!)).toBe("training_programmes_full");
    expect(await count("training_programmes", me.id)).toBe(TRAINING_PROGRAMME_LIMITS.perPerson);
  });

  it("is sealed, and nothing of it is in the history, the events or the audit log", async () => {
    const me = await someone();
    const id = await media(me.id);
    const made = await add(me.id, [session([id])]);
    ok(await save(me.id, made, []));
    await api(me.id, "DELETE", `${PROGRAMMES}/${made.id}`);
    await add(me.id, [session()]);
    const { rows } = await t.query<{ everything: string }>(
      "admin",
      `SELECT (SELECT string_agg(p::text, ' ') FROM training_programmes p WHERE person_id = $1)
         || (SELECT string_agg(h::text, ' ') FROM history.record_changes h
             WHERE table_name IN ('public.training_programmes', 'public.training_media')
               AND record_id = ANY ($2))
         || (SELECT string_agg(a::text, ' ') FROM audit.events a WHERE resource_id = $3)
         || (SELECT string_agg(e::text, ' ') FROM outbox.events e
             WHERE payload->>'mediaId' = $4) AS everything`,
      [me.id, [made.id, id], made.id, id],
    );
    expect(rows[0]!.everything).toBeTruthy();
    for (const secret of ["Rehab", "Axelrotation", "Sex veckor", "Så ser det ut", "image/webp"]) {
      expect(rows[0]!.everything).not.toContain(secret);
    }
    const { rows: audited } = await t.query<{ action: string }>(
      "admin",
      "SELECT action FROM audit.events WHERE resource_id = $1 ORDER BY id",
      [made.id],
    );
    expect(audited.map((a) => a.action)).toEqual([
      "training_programme.created",
      "training_programme.updated",
      "training_programme.deleted",
    ]);
  });
});

describe("pictures and films", () => {
  it("are sent to the storage, looked at, and shown when they are ready", async () => {
    const me = await someone();
    const bytes = Buffer.from("hello");
    const sent = picture();
    const first = ok<TrainingMediaUpload>(await api(me.id, "POST", "/me/training-media", sent));
    expect(first.media).toMatchObject({ id: sent.id, state: "uploading", size: 5, urls: null });
    // Said before it is there; and asked for again, the same one with a new address.
    const url = `/me/training-media/${sent.id}`;
    const early = await api(me.id, "POST", `${url}/sent`);
    expect(early.statusCode).toBe(409);
    expect(detail(early)).toBe("training_media_not_sent");
    const again = ok<TrainingMediaUpload>(
      await api(me.id, "POST", "/me/training-media", { ...sent, size: 9, shows: "adult" }),
    );
    expect(again.media).toEqual(first.media);
    expect(await count("training_media", me.id)).toBe(1);

    // A file of another size is refused by the storage, and would not be taken for this one.
    const put = (body: Buffer) =>
      fetch(again.upload!.url, {
        method: "PUT",
        headers: { "content-type": again.upload!.headers["content-type"]! },
        body: new Uint8Array(body),
      });
    expect((await put(Buffer.from("too long"))).status).toBe(403);
    await storage.putObject(trainingMediaUploadKey(sent.id), Buffer.from("too long"), "image/png");
    expect(detail(await api(me.id, "POST", `${url}/sent`))).toBe("training_media_not_sent");
    expect((await put(bytes)).status).toBe(200);

    for (let n = 0; n < 2; n += 1) {
      const processing = ok<TrainingMedia>(await api(me.id, "POST", `${url}/sent`));
      expect(processing).toMatchObject({ state: "processing", urls: null });
    }
    expect(await events("uploaded", sent.id)).toEqual([{ mediaId: sent.id }]);
    // It can be in a programme before it is ready; sent already, there is nowhere to send it.
    await add(me.id, [session([sent.id])]);
    const late = ok<TrainingMediaUpload>(await api(me.id, "POST", "/me/training-media", sent));
    expect(late).toMatchObject({ media: { state: "processing" }, upload: null });

    await t.query(
      "admin",
      "UPDATE training_media SET state = 'ready', width = 1600, height = 900 WHERE id = $1",
      [sent.id],
    );
    const ready = ok<TrainingMedia>(await api(me.id, "GET", url));
    expect(ready.urls).toMatchObject({ film: null });
    for (const address of [ready.urls!.small!, ready.urls!.large!]) {
      expect(new URL(address).searchParams.get("X-Amz-Expires")).toBe(`${TRAINING_MEDIA_SECONDS}`);
    }
    const film = ok<TrainingMedia>(
      await api(me.id, "GET", `/me/training-media/${await media(me.id, { kind: "film" })}`),
    );
    expect(film.urls).toMatchObject({ large: null });
    expect(film.urls!.film).toContain("film.mp4");
    expect(film.urls!.small).toContain("still.jpg");
    await storage.deleteObject(trainingMediaUploadKey(sent.id));
  });

  it("keep a film's wish for sound, and refuse what is not a picture or film", async () => {
    const me = await someone();
    const film = { kind: "film", contentType: "video/mp4", size: 1000, keepSound: true };
    const added = ok<TrainingMediaUpload>(
      await api(me.id, "POST", "/me/training-media", picture(film)),
    );
    expect(added.media.hasSound).toBe(true);
    for (const wrong of [
      { contentType: "image/svg+xml" },
      { contentType: "video/mp4" },
      { size: TRAINING_MEDIA_LIMITS.pictureBytes + 1 },
      { ...film, size: TRAINING_MEDIA_LIMITS.filmUploadBytes + 1 },
      { shows: "child" },
    ]) {
      const res = await api(me.id, "POST", "/me/training-media", picture(wrong));
      expect(res.statusCode, res.body).toBe(400);
    }
  });

  it("have a limit in bytes and in how many are on their way; a refused one takes nothing", async () => {
    const me = await someone();
    const MB = 1024 * 1024;
    // 250 MB, of which 25 for a film on its way however large the upload is.
    await media(me.id, { size: 190 * MB });
    await media(me.id, { size: 190 * MB, state: "refused" });
    const film = (size: number) =>
      picture({ kind: "film", contentType: "video/mp4", size, keepSound: false });
    const upload = TRAINING_MEDIA_LIMITS.filmUploadBytes;
    ok(await api(me.id, "POST", "/me/training-media", film(upload)));
    ok(await api(me.id, "POST", "/me/training-media", film(upload)));
    const full = await api(me.id, "POST", "/me/training-media", film(upload));
    expect(full.statusCode).toBe(409);
    expect(detail(full)).toBe("training_media_full");
    // The short one takes no more than it is, and a picture what is sent.
    ok(await api(me.id, "POST", "/me/training-media", film(6 * MB)));
    const more = () => api(me.id, "POST", "/me/training-media", picture({ size: 5 * MB }));
    expect((await more()).statusCode).toBe(409);
    // The operators give everybody more.
    await t.query("admin", "UPDATE ops.storage_settings SET training_person_mb = 300");
    try {
      ok(await more());
    } finally {
      await t.query("admin", "UPDATE ops.storage_settings SET training_person_mb = 250");
    }

    const other = await someone();
    for (let i = 1; i < TRAINING_MEDIA_LIMITS.waiting; i += 1) {
      await media(other.id, { state: i % 2 ? "uploading" : "processing" });
    }
    const both = await Promise.all(
      [1, 2].map(() => api(other.id, "POST", "/me/training-media", picture())),
    );
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  });

  it("are not taken when the server is full; one that is on its way still is", async () => {
    const me = await someone();
    const there = picture();
    ok(await api(me.id, "POST", "/me/training-media", there));
    const used = (bytes: number) =>
      t.query("admin", "UPDATE ops.storage_status SET training_bytes = $1", [bytes]);
    await used(50 * 1024 ** 3);
    try {
      const full = await api(me.id, "POST", "/me/training-media", picture());
      expect(full.statusCode).toBe(409);
      expect(detail(full)).toBe("training_storage_full");
      ok(await api(me.id, "POST", "/me/training-media", there));
      expect(await count("training_media", me.id)).toBe(1);
    } finally {
      await used(0);
    }
    ok(await api(me.id, "POST", "/me/training-media", picture()));
  });

  it("go with their files when they are taken out, and with the programme", async () => {
    const me = await someone();
    const [one, two, three, loose] = await Promise.all([1, 2, 3, 4].map(() => media(me.id)));
    const made = await add(me.id, [session([one!, two!])]);
    expect(made.media.map((m) => m.id).sort()).toEqual([one, two].sort());
    expect(made.media[0]!.urls).not.toBeNull();
    const changed = ok<TrainingProgramme>(await save(me.id, made, [session([two!, three!])]));
    expect(changed.media.map((m) => m.id).sort()).toEqual([two, three].sort());
    expect((await api(me.id, "GET", `/me/training-media/${one}`)).statusCode).toBe(404);
    expect(await events("deleted", one!)).toHaveLength(1);
    expect(await events("deleted", two!)).toHaveLength(0);
    await api(me.id, "DELETE", `${PROGRAMMES}/${made.id}`);
    for (const id of [two!, three!]) expect(await events("deleted", id)).toHaveLength(1);
    // One that was never saved is the worker's to remove.
    expect((await api(me.id, "GET", `/me/training-media/${loose}`)).statusCode).toBe(200);
  });

  it("are only in one programme, of the same person, and not too many in an exercise", async () => {
    const me = await someone();
    const mine = await media(me.id);
    const made = await add(me.id, [session([mine])]);
    const theirs = await media((await someone()).id);
    const several = (n: number, kind: string) =>
      Promise.all(Array.from({ length: n }, () => media(me.id, { kind })));
    const films = await several(4, "film");
    const pictures = await several(9, "picture");
    for (const wrong of [[mine], [theirs], [uuidv7()], films, pictures]) {
      const res = await api(me.id, "POST", PROGRAMMES, {
        clientId: uuidv7(),
        content: content(session(wrong)),
      });
      expect(res.statusCode, res.body).toBe(400);
      expect(detail(res)).toBe("training_media_unknown");
    }
    // A save that is refused changes nothing: neither the text nor what is in it.
    expect(detail(await save(me.id, made, [session([theirs])]))).toBe("training_media_unknown");
    expect(
      ok<TrainingProgramme>(await api(me.id, "GET", `${PROGRAMMES}/${made.id}`)),
    ).toMatchObject({ revision: 1, media: [{ id: mine }] });
    const most = [...films.slice(0, 3), ...pictures.slice(0, 8)];
    expect((await add(me.id, [session(most)])).media).toHaveLength(11);
    // Two programmes at the same moment: one gets it.
    const both = await Promise.all(
      [1, 2].map(() =>
        api(me.id, "POST", PROGRAMMES, {
          clientId: uuidv7(),
          content: content(session([films[3]!])),
        }),
      ),
    );
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 400]);
  });

  it("cannot be added without object storage; a programme can", async () => {
    const without = await createTestApp({ ...env, S3_ENDPOINT: "" });
    try {
      const me = await someone();
      const id = await media(me.id, { state: "uploading" });
      const on = { on: without };
      for (const [url, body] of [
        ["/me/training-media", picture()],
        [`/me/training-media/${id}/sent`, undefined],
      ] as const) {
        const res = await api(me.id, "POST", url, body, on);
        expect(detail(res), url).toBe("training_media_unavailable");
      }
      ok(await api(me.id, "POST", PROGRAMMES, { clientId: uuidv7(), content: content() }, on));
    } finally {
      await without.close();
    }
  });
});

describe("a workout done from a programme", () => {
  const workout = (programme: unknown, days = 1) => ({
    clientId: uuidv7(),
    form: "gym",
    startedAt: new Date(Date.now() - days * 86_400_000).toISOString(),
    timeZone: "Europe/Stockholm",
    programme,
  });
  const done = async (by: string, body: object) =>
    ok<Workout>(await api(by, "POST", "/me/workouts", body));

  it("says which session it was, and the programme when it was last done", async () => {
    const me = await someone();
    const [one, two] = [session(), session()];
    const { id } = await add(me.id, [one, two]);
    const ref = { programmeId: id, sessionId: one.id };
    await done(me.id, workout(ref, 9));
    const latest = await done(me.id, workout(ref, 2));
    expect(latest.programme).toEqual(ref);
    const read = ok<TrainingProgramme>(await api(me.id, "GET", `${PROGRAMMES}/${id}`));
    expect(read.done).toEqual([
      { sessionId: one.id, workoutId: latest.id, startedAt: latest.startedAt },
    ]);
    const newer = await done(me.id, workout({ programmeId: id, sessionId: two.id }));
    expect((await list(me.id)).items[0]!.lastDoneAt).toBe(newer.startedAt);

    // Changing the workout keeps it; deleting the programme keeps the workout.
    const { clientId: _, programme: __, ...fields } = workout(null, 3);
    const changed = ok<Workout>(await api(me.id, "PATCH", `/me/workouts/${latest.id}`, fields));
    expect(changed.programme).toEqual(ref);
    await api(me.id, "DELETE", `${PROGRAMMES}/${id}`);
    const kept = ok<Workout>(await api(me.id, "GET", `/me/workouts/${latest.id}`));
    expect(kept.programme).toBeNull();
  });

  it("is saved without one that is gone, somebody else's or has no such session", async () => {
    const [me, other] = [await someone(), await someone()];
    const own = session();
    const mine = await add(me.id, [own]);
    const theirs = await add(other.id, [own]);
    for (const programme of [
      { programmeId: uuidv7(), sessionId: own.id },
      { programmeId: theirs.id, sessionId: own.id },
      { programmeId: mine.id, sessionId: uuidv7() },
    ]) {
      expect((await done(me.id, workout(programme))).programme).toBeNull();
    }
  });

  it("does not tell the guardian of a teenager that it was from one", async () => {
    const parent = await buildPerson(s);
    const teen = await childOf(parent, 15);
    await consent(teen.id);
    const one = session();
    const { id } = await add(teen.id, [one]);
    const saved = await done(teen.id, workout({ programmeId: id, sessionId: one.id }));
    expect(saved.programme).not.toBeNull();
    const read = ok<Workout>(await api(parent.id, "GET", `/me/workouts/${saved.id}`));
    expect(read.programme).toBeNull();
    const all = await api(parent.id, "GET", `/me/workouts?personId=${teen.id}`);
    expect(all.body).not.toContain(id);
  });
});

/** Every address, for one person's programme and picture. */
const walk = (personId: string, programmeId: string, mediaId: string) =>
  [
    ["GET", `${PROGRAMMES}?personId=${personId}`],
    ["POST", PROGRAMMES, { clientId: uuidv7(), personId, content: content() }],
    ["GET", `${PROGRAMMES}/${programmeId}`],
    ["PUT", `${PROGRAMMES}/${programmeId}`, { revision: 1, content: content() }],
    ["DELETE", `${PROGRAMMES}/${programmeId}`],
    ["POST", "/me/training-media", picture({ personId })],
    ["GET", `/me/training-media/${mediaId}`],
    ["POST", `/me/training-media/${mediaId}/sent`],
  ] as [Method, string, unknown?][];
const statuses = async (by: string, addresses: ReturnType<typeof walk>, on?: TestApp) => {
  const found: number[] = [];
  for (const [method, url, body] of addresses) {
    const res = await api(by, method, url, body, on ? { on } : {});
    expect(res.body, url).not.toContain(SECRET);
    found.push(res.statusCode);
  }
  return found;
};

describe("who reaches them", () => {
  const NONE = Array.from({ length: 8 }, () => 404);

  it("nobody else, whatever they are at the club", async () => {
    const club = await buildClub(s);
    const group = await s.groups.createGroup(club.ctx, { name: "F2015", kind: "team" });
    const [me, parent, coach, member, relative, operator] = await Promise.all(
      Array.from({ length: 6 }, () => buildPerson(s)),
    );
    const teen = await childOf(parent!, 15);
    for (const id of [me!.id, teen.id, coach!.id, member!.id]) {
      await s.memberships.addMember(club.ctx, id);
      const as = id === coach!.id ? "head_coach" : "member";
      await s.memberships.addToGroup(club.ctx, group.id, id, as);
    }
    await s.guardianships.addGuardian(actor(parent!.id), {
      guardianPersonId: relative!.id,
      wardPersonId: teen.id,
      kind: "relative",
      rights: ["view_schedule", "see_medical"],
    });
    await addOperator(t, operator!.id);
    for (const { id } of [me!, teen]) {
      await consent(id);
      const picked = await media(id, { state: "uploading" });
      const made = await add(id, [session([picked])]);
      for (const other of [coach!, member!, relative!, operator!, club.manager]) {
        expect(await statuses(other.id, walk(id, made.id, picked))).toEqual(NONE);
        expect((await list(other.id)).items).toEqual([]);
      }
      expect(await count("training_programmes", id)).toBe(1);
      expect(await count("training_media", id)).toBe(1);
    }
    // Nor with the database's own tools of the application.
    for (const by of [club.ctx, actor(coach!.id, club.id)]) {
      const seen = await t.db.withTenant(by, async (tx) => {
        const { rows } = await tx.execute<{ n: number }>(
          `SELECT ((SELECT count(*) FROM public.training_programmes)
             + (SELECT count(*) FROM public.training_media))::int AS n`,
        );
        return rows[0]!.n;
      });
      expect(seen).toBe(0);
    }
  });

  it("under 13: the child and the guardians write it, a guardian adds the pictures", async () => {
    const parent = await buildPerson(s);
    const child = await childOf(parent, 12);
    await consent(parent.id, child.id);
    const upload = await api(
      parent.id,
      "POST",
      "/me/training-media",
      picture({ personId: child.id }),
    );
    const { id } = ok<TrainingMediaUpload>(upload).media;
    const made = await add(parent.id, [session([id])], { personId: child.id });
    expect(made).toMatchObject({
      personId: child.id,
      audience: "guardians",
      canManage: true,
      canAddMedia: true,
    });
    const read = ok<TrainingProgramme>(await api(child.id, "GET", `${PROGRAMMES}/${made.id}`));
    expect(read).toMatchObject({ canManage: true, canAddMedia: false, media: [{ id }] });
    expect(await list(child.id)).toMatchObject({ canManage: true, canAddMedia: false });
    ok(await save(child.id, read, [session([id]), session()]));
    const own = await api(child.id, "POST", "/me/training-media", picture());
    expect(detail(own)).toBe("training_media_age");
    expect((await api(child.id, "POST", `/me/training-media/${id}/sent`)).statusCode).toBe(403);
    // The same acting for the child as through the parameter.
    const acting = await api(parent.id, "GET", PROGRAMMES, undefined, { onBehalfOf: child.id });
    expect(ok<TrainingProgrammes>(acting).items).toMatchObject([{ id: made.id, title: SECRET }]);
  });

  it.each([13, 17])("at %i: a guardian sees that there is one, and no more", async (years) => {
    const parent = await buildPerson(s);
    const teen = await childOf(parent, years);
    await consent(teen.id);
    const id = await media(teen.id, { state: "uploading" });
    const made = await add(teen.id, [session([id])]);
    expect(made).toMatchObject({ audience: "guardians_limited", canAddMedia: true });
    expect(await list(parent.id, teen.id)).toEqual({
      personId: teen.id,
      canManage: false,
      canAddMedia: false,
      items: [
        {
          id: made.id,
          title: null,
          sessions: null,
          lastDoneAt: null,
          updatedAt: made.updatedAt,
          canOpen: false,
          given: null,
          fromFriend: null,
        },
      ],
      underReview: 0,
    });
    expect(await statuses(parent.id, walk(teen.id, made.id, id))).toEqual([
      200, 403, 404, 404, 404, 403, 404, 404,
    ]);
    expect(await count("training_programmes", teen.id)).toBe(1);
  });

  it("nobody while the tool is switched off", async () => {
    const off = await createTestApp({ ...env, FEATURE_MY_TRAINING: "false" });
    try {
      const me = await someone();
      const id = await media(me.id);
      const made = await add(me.id, [session([id])]);
      expect(await statuses(me.id, walk(me.id, made.id, id), off)).toEqual(NONE);
    } finally {
      await off.close();
    }
  });
});

describe("consent taken back, export, merging and erasure", () => {
  it("taking the consent back deletes all of it, with the files", async () => {
    const me = await someone();
    const [used, loose] = [await media(me.id), await media(me.id)];
    await add(me.id, [session([used])]);
    expect((await api(me.id, "DELETE", "/me/training/consent")).statusCode).toBe(204);
    for (const table of TABLES) expect(await count(table, me.id), table).toBe(0);
    for (const id of [used, loose]) expect(await events("deleted", id)).toHaveLength(1);
    expect((await list(me.id)).items).toEqual([]);
  });

  it("the file with one's data has them; a teenager's guardian gets that they exist", async () => {
    const parent = await buildPerson(s);
    const teen = await childOf(parent, 14);
    await consent(teen.id);
    const id = await media(teen.id);
    await add(teen.id, [session([id])]);
    const file = (requesterId: string) =>
      t.db.withActor(actor(requesterId), (tx) =>
        s.trainingProgrammes.exportInTx(tx, teen.id, requesterId),
      );
    expect(await file(teen.id)).toMatchObject({
      programmes: [{ content: { title: SECRET } }],
      media: [{ id, kind: "picture" }],
    });
    expect(await file(parent.id)).toMatchObject({ programmes: [{ content: null }], media: [] });
    expect(await file((await buildPerson(s)).id)).toBeNull();
  });

  it("a merge takes them along, and undoing it gives each their own", async () => {
    const club = await buildClub(s);
    const kept = await buildPerson(s, { birthDate: "1990-01-01" });
    const { givenName, familyName } = kept;
    const duplicate = await buildPerson(s, { givenName, familyName, birthDate: "1990-01-01" });
    for (const p of [kept, duplicate]) {
      await s.memberships.addMember(club.ctx, p.id);
      await consent(p.id);
    }
    const [theirPicture, theirLoose, myPicture] = [
      await media(duplicate.id),
      await media(duplicate.id),
      await media(kept.id),
    ];
    const one = session([theirPicture]);
    const theirs = await add(duplicate.id, [one]);
    const mine = await add(kept.id, [session([myPicture])]);
    await t.query("admin", "DELETE FROM accounts WHERE person_id = $1", [duplicate.id]);
    const merge = await s.merge.merge(club.ctx, kept.id, duplicate.id);
    expect((await list(kept.id)).items.map((p) => p.id).sort()).toEqual(
      [theirs.id, mine.id].sort(),
    );
    expect(await count("training_media", kept.id)).toBe(3);
    const opened = ok<TrainingProgramme>(await api(kept.id, "GET", `${PROGRAMMES}/${theirs.id}`));
    expect(opened).toMatchObject({ content: theirs.content, media: [{ id: theirPicture }] });

    // Used as one person's until it is undone: what is in a programme follows it.
    const added = await media(kept.id);
    ok(await save(kept.id, opened, [{ ...one, exercises: [exercise([theirPicture, added])] }]));
    ok(await save(kept.id, mine, [session([myPicture, theirLoose])]));
    const workout = ok<Workout>(
      await api(kept.id, "POST", "/me/workouts", {
        clientId: uuidv7(),
        form: "gym",
        startedAt: new Date(Date.now() - 3_600_000).toISOString(),
        timeZone: "Europe/Stockholm",
        programme: { programmeId: theirs.id, sessionId: one.id },
      }),
    );
    expect(workout.programme).not.toBeNull();
    await s.merge.undo(club.ctx, merge.id);
    const after = async (by: string, id: string) =>
      ok<TrainingProgramme>(await api(by, "GET", `${PROGRAMMES}/${id}`))
        .media.map((m) => m.id)
        .sort();
    expect(await after(duplicate.id, theirs.id)).toEqual([theirPicture, added].sort());
    expect(await after(kept.id, mine.id)).toEqual([myPicture, theirLoose].sort());
    expect((await api(kept.id, "GET", `${PROGRAMMES}/${theirs.id}`)).statusCode).toBe(404);
    expect(
      ok<Workout>(await api(kept.id, "GET", `/me/workouts/${workout.id}`)).programme,
    ).toBeNull();
  });

  it("erasing the person deletes everything, also in the history", async () => {
    const me = await someone();
    const [used, loose] = [await media(me.id), await media(me.id)];
    const { id } = await add(me.id, [session([used])]);
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [me.id]);
    for (const table of TABLES) expect(await count(table, me.id), table).toBe(0);
    for (const gone of [used, loose]) expect(await events("deleted", gone)).toHaveLength(1);
    const { rows } = await t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM history.record_changes
       WHERE table_name IN ('public.training_programmes', 'public.training_media')
         AND record_id = ANY ($1)`,
      [[id, used, loose]],
    );
    expect(rows[0]!.n).toBe(0);
  });
});
