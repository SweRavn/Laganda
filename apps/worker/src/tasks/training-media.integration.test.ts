// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes' pictures and films (P3.38) against the local object
// storage and the ffmpeg of this machine: what a phone writes into them is
// gone, a film's sound too unless it was chosen; a film larger than its share
// is made smaller, the right way up; what is no film, too long or infected is never shown. One
// whose row goes leaves nothing in the storage, whenever it goes.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  STORAGE_LIMITS,
  TRAINING_MEDIA_LIMITS,
  trainingMediaFilmKey,
  trainingMediaPictureKey,
  trainingMediaStillKey,
  trainingMediaUploadKey,
  uuidv7,
} from "@laganda/shared";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MEDIA_PROGRAMS, MediaProgramError } from "../films/media.ts";
import { notificationsHandler } from "../notifications/handler.ts";
import {
  cleanupTrainingMedia,
  countTrainingStorage,
  deleteTrainingMediaObjects,
  processTrainingMedia,
  trainingMediaHandler,
} from "./training-media.ts";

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

const work = mkdtempSync(join(tmpdir(), "training-media-test-"));
const PLACE = "+59.3293+018.0686/";

interface FilmOptions {
  size?: string;
  seconds?: number;
  rate?: number;
  /** Degrees written into the file, as a phone held upright does. */
  turned?: number;
  args?: string[];
}
/** A film as a phone makes one: place, phone and time in it, and sound. */
function phoneFilm({ size = "320x240", seconds = 2, rate = 10, turned, args = [] }: FilmOptions) {
  const [flat, path] = [join(work, "flat.mp4"), join(work, "turned.mp4")];
  execFileSync("ffmpeg", [
    ...["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc=size=${size}:rate=${rate}:d=${seconds}`],
    ...["-f", "lavfi", "-i", `sine=d=${Math.min(seconds, 10)}`, "-c:v", "libx264"],
    ...["-pix_fmt", "yuv420p", "-c:a", "aac", "-metadata", `location=${PLACE}`],
    ...["-metadata", "com.apple.quicktime.make=PhoneMaker", "-metadata", "title=Hemma hos oss"],
    ...["-metadata", "creation_time=2026-05-01T10:00:00Z", "-movflags", "+use_metadata_tags"],
    ...[...args, flat],
  ]);
  if (turned === undefined) return readFileSync(flat);
  execFileSync("ffmpeg", [
    ...["-v", "error", "-y", "-display_rotation", String(turned), "-i", flat, "-map", "0"],
    ...["-c", "copy", path],
  ]);
  return readFileSync(path);
}
function probe(data: Buffer) {
  const path = join(work, "probe.mp4");
  writeFileSync(path, data);
  return JSON.parse(
    execFileSync("ffprobe", [
      ...["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
    ]).toString(),
  ) as {
    format: { tags: Record<string, string> };
    streams: {
      codec_type: string;
      codec_name: string;
      width?: number;
      height?: number;
      avg_frame_rate: string;
      side_data_list?: { rotation?: number }[];
    }[];
  };
}

let t: TestDatabase;
const [person, programme] = [uuidv7(), uuidv7()];
const deps = () => ({ db: t.db, storage, scanner, workDir: work });
const admin = async <T extends Record<string, unknown>>(
  statement: string,
  params: unknown[] = [],
) => (await t.query<T>("admin", statement, params)).rows;

async function media(
  data: Buffer | null,
  o: {
    kind?: "picture" | "film";
    type?: string;
    sound?: boolean;
    state?: string;
    size?: number;
    /** Days since it was made and last changed. */
    age?: number;
    saved?: boolean;
  } = {},
): Promise<string> {
  const id = uuidv7();
  const kind = o.kind ?? "film";
  // Without the trigger that would say that it changed just now.
  const session = await t.connect("admin");
  try {
    await session.query("SET session_replication_role = replica");
    await session.query(
      `INSERT INTO training_media (id, person_id, programme_id, kind, state, shows, content_type,
         size, has_sound, width, height, seconds, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'self', $6, $7, $8, 10, 10, 2,
         now() - make_interval(days => $9), now() - make_interval(days => $9))`,
      [
        ...[id, person, o.saved ? programme : null, kind, o.state ?? "processing"],
        ...[o.type ?? (kind === "film" ? "video/mp4" : "image/png")],
        ...[o.size ?? data?.length ?? 100, o.sound ?? false, o.age ?? 0],
      ],
    );
  } finally {
    await session.end();
  }
  if (data) await storage.putObject(trainingMediaUploadKey(id), data, "video/mp4");
  return id;
}
const read = (key: string) => storage.getObject(key, { maxBytes: 60_000_000 });
const rowOf = async (id: string) =>
  (
    await admin<Record<string, unknown>>(
      `SELECT state, width, height, seconds, has_sound, size::int AS size
       FROM training_media WHERE id = $1`,
      [id],
    )
  )[0] ?? null;
const keysOf = (id: string) => [
  trainingMediaPictureKey(id, "small"),
  trainingMediaPictureKey(id, "large"),
  trainingMediaFilmKey(id),
  trainingMediaStillKey(id),
  trainingMediaUploadKey(id),
];
const storedOf = async (id: string) => {
  const found: string[] = [];
  for (const key of keysOf(id)) if (await read(key)) found.push(key);
  return found;
};
const jobs = (id: string) =>
  admin<{ task: string; queue: string | null }>(
    `SELECT t.identifier AS task, q.queue_name AS queue FROM graphile_worker._private_jobs j
     JOIN graphile_worker._private_tasks t ON t.id = j.task_id
     LEFT JOIN graphile_worker._private_job_queues q ON q.id = j.job_queue_id
     WHERE j.payload::text LIKE '%' || $1 || '%'`,
    [id],
  );
const handle = (type: string, mediaId: string) =>
  t.db.withSystem("test", {}, (tx) =>
    trainingMediaHandler().handle({ type, payload: { mediaId } } as never, tx),
  );

beforeAll(async () => {
  t = await createTestDatabase();
  await admin(
    "INSERT INTO people (id, given_name, family_name, birth_date) VALUES ($1, 'Eva', 'Egen', '1990-01-01')",
    [person],
  );
  await admin(
    "INSERT INTO training_programmes (id, person_id, client_id, sealed) VALUES ($1, $2, uuidv7(), 'x')",
    [programme, person],
  );
});
afterAll(async () => {
  rmSync(work, { recursive: true, force: true });
  await t?.drop();
});

describe("a picture", () => {
  const photo = () =>
    sharp({ create: { width: 2000, height: 1000, channels: 3, background: "#3366aa" } })
      .withExif({ IFD0: { Make: "PhoneMaker" } })
      .jpeg()
      .toBuffer();

  it("becomes two images without what the phone wrote, and the upload goes", async () => {
    const data = await photo();
    expect(data.includes("PhoneMaker")).toBe(true);
    const id = await media(data, { kind: "picture", type: "image/jpeg" });
    expect(await processTrainingMedia(deps(), id)).toBe("ready");
    const [small, large] = [
      (await read(trainingMediaPictureKey(id, "small")))!,
      (await read(trainingMediaPictureKey(id, "large")))!,
    ];
    expect(await sharp(small).metadata()).toMatchObject({ format: "webp", width: 480 });
    expect((await sharp(large).metadata()).exif).toBeUndefined();
    expect(await rowOf(id)).toEqual({
      ...{ state: "ready", width: 1600, height: 800, seconds: null, has_sound: false },
      size: small.length + large.length,
    });
    expect(await read(trainingMediaUploadKey(id))).toBeNull();
    // Again: nothing waits, and nothing is taken away.
    expect(await processTrainingMedia(deps(), id)).toBe("gone");
    expect(await storedOf(id)).toHaveLength(2);
  });

  it("is refused when it is infected, none, or stopped the worker three times", async () => {
    const good = await photo();
    const refused = [
      await media(Buffer.concat([good, Buffer.from("EICAR")]), {
        ...{ kind: "picture", type: "image/jpeg" },
      }),
      await media(Buffer.from("no picture"), { kind: "picture" }),
      await media(null, { kind: "picture" }),
    ];
    const killer = await media(good, { kind: "picture", type: "image/jpeg" });
    await admin("UPDATE training_media SET tries = 3 WHERE id = $1", [killer]);
    for (const id of [...refused, killer]) {
      expect(await processTrainingMedia(deps(), id)).toBe("refused");
      expect(await rowOf(id)).toMatchObject({ state: "refused" });
      expect(await storedOf(id)).toEqual([]);
    }
  });

  it("waits, untried, while the scanner does not answer", async () => {
    const id = await media(await photo(), { kind: "picture", type: "image/jpeg" });
    const silent = { scan: () => Promise.reject(new Error("no answer")) };
    for (let i = 0; i < 4; i++) {
      await expect(processTrainingMedia({ ...deps(), scanner: silent }, id)).rejects.toThrow();
    }
    expect(await processTrainingMedia(deps(), id)).toBe("ready");
  });
});

describe("a film", () => {
  it("loses place, phone, time and sound, and is kept as it was when it is small", async () => {
    const data = phoneFilm({});
    expect(data.includes(PLACE)).toBe(true);
    const id = await media(data);
    expect(await processTrainingMedia(deps(), id)).toBe("ready");
    const made = (await read(trainingMediaFilmKey(id)))!;
    for (const word of [PLACE, "PhoneMaker", "Hemma hos oss", "2026-05-01", "x264", "Lavf"]) {
      expect(made.includes(word), word).toBe(false);
    }
    expect(probe(made).streams.map((s) => s.codec_name)).toEqual(["h264"]);
    expect(await rowOf(id)).toEqual({
      ...{ state: "ready", width: 320, height: 240, seconds: 2, has_sound: false },
      size: made.length,
    });
    expect((await read(trainingMediaStillKey(id)))?.subarray(0, 2).toString("hex")).toBe("ffd8");
    expect(await read(trainingMediaUploadKey(id))).toBeNull();
    expect(readdirSync(work).filter((n) => n.startsWith("film-"))).toEqual([]);
  });

  it("keeps the sound when it was chosen, and says how it is shown when it is turned", async () => {
    const id = await media(phoneFilm({ turned: 90 }), { sound: true });
    expect(await processTrainingMedia(deps(), id)).toBe("ready");
    expect(await rowOf(id)).toMatchObject({ width: 240, height: 320, has_sound: true });
    const { streams } = probe((await read(trainingMediaFilmKey(id)))!);
    expect(streams.map((s) => s.codec_type).sort()).toEqual(["audio", "video"]);
    // Chosen, but the film has none.
    const silent = await media(phoneFilm({ args: ["-an"] }), { sound: true });
    expect(await processTrainingMedia(deps(), silent)).toBe("ready");
    expect(await rowOf(silent)).toMatchObject({ has_sound: false });
  });

  /** Much in every picture: far more than its share. */
  const noise = ["-vf", "noise=alls=60:allf=t", "-preset", "ultrafast", "-qp", "28"];
  /** What a film so long may take of the operators' limit. */
  const share = (seconds: number, mb: number = STORAGE_LIMITS.trainingFilmMb.standard) =>
    (mb * 1024 * 1024 * seconds) / TRAINING_MEDIA_LIMITS.filmSeconds;

  it("that is larger than its share is made smaller, upright and without the encoder's words", async () => {
    const id = await media(
      phoneFilm({ size: "1920x1080", rate: 60, seconds: 3, turned: -90, args: noise }),
      { sound: true },
    );
    expect(await processTrainingMedia(deps(), id)).toBe("ready");
    const made = (await read(trainingMediaFilmKey(id)))!;
    const { streams, format } = probe(made);
    const video = streams.find((s) => s.codec_type === "video")!;
    expect(video).toMatchObject({ codec_name: "h264", width: 720, height: 1280 });
    expect(video.side_data_list?.some((d) => d.rotation)).not.toBe(true);
    expect(streams.map((s) => s.codec_name).sort()).toEqual(["aac", "h264"]);
    const [pictures, second] = video.avg_frame_rate.split("/").map(Number) as [number, number];
    expect(pictures / second).toBeLessThanOrEqual(31);
    for (const word of [PLACE, "PhoneMaker", "x264", "Lavc", "Lavf"]) {
      expect(made.includes(word), word).toBe(false);
    }
    expect(Object.keys(format.tags).sort()).toEqual([
      ...["compatible_brands", "major_brand", "minor_version"],
    ]);
    expect(made.indexOf("moov")).toBeLessThan(made.indexOf("mdat"));
    expect(await rowOf(id)).toEqual({
      ...{ state: "ready", width: 720, height: 1280, seconds: 3, has_sound: true },
      size: made.length,
    });
    expect(made.length).toBeLessThanOrEqual(share(3));
    // Not smaller than it has to be.
    expect(made.length).toBeGreaterThan(share(3) / 2);
    const still = await sharp((await read(trainingMediaStillKey(id)))!).metadata();
    expect(still.height).toBeGreaterThan(still.width);
    // A real film is made twice, on one core.
  }, 120_000);

  it("that fits its share is left as it was, however many lines it has", async () => {
    const data = phoneFilm({ size: "1920x1080", seconds: 3 });
    expect(data.length).toBeLessThan(share(3));
    const id = await media(data);
    expect(await processTrainingMedia(deps(), id)).toBe("ready");
    expect(await rowOf(id)).toMatchObject({ width: 1920, height: 1080 });
  });

  it("from an iPhone is made one that every browser plays", async () => {
    const args = ["-c:v", "libx265", "-x265-params", "log-level=none", "-tag:v", "hvc1"];
    const id = await media(phoneFilm({ args }), { sound: true });
    expect(await processTrainingMedia(deps(), id)).toBe("ready");
    const { streams } = probe((await read(trainingMediaFilmKey(id)))!);
    expect(streams.map((s) => s.codec_name).sort()).toEqual(["aac", "h264"]);
    expect(await rowOf(id)).toMatchObject({ width: 320, height: 240 });
  });

  it("follows the limit the operators have set, for a short film and a longer one", async () => {
    await admin("UPDATE ops.storage_settings SET training_film_mb = 10");
    try {
      for (const seconds of [1, 12]) {
        const args = [...noise, "-r", "30"];
        const id = await media(phoneFilm({ size: "640x360", rate: 30, seconds, args }), {
          sound: true,
        });
        expect(await processTrainingMedia(deps(), id)).toBe("ready");
        const { size, width } = (await rowOf(id)) as { size: number; width: number };
        // Never enlarged.
        expect(width).toBe(640);
        expect(size, `${seconds} s`).toBeLessThanOrEqual(share(seconds, 10));
      }
    } finally {
      await admin("UPDATE ops.storage_settings SET training_film_mb = 25");
    }
  });

  it("is refused when it is none, infected, too long or not whole", async () => {
    const good = phoneFilm({ seconds: 1 });
    const refused = [
      await media(Buffer.from("#EXTM3U\nfile:///etc/passwd\n")),
      await media(Buffer.concat([good, Buffer.from("EICAR")])),
      await media(phoneFilm({ seconds: 130, rate: 1 })),
      await media(good.subarray(0, 2000)),
      await media(good, { size: good.length + 1 }),
      await media(null),
    ];
    for (const id of refused) {
      expect(await processTrainingMedia(deps(), id)).toBe("refused");
      expect(await rowOf(id)).toMatchObject({ state: "refused" });
      expect(await storedOf(id)).toEqual([]);
    }
    const two = await media(phoneFilm({ seconds: 120, rate: 1 }));
    expect(await processTrainingMedia(deps(), two)).toBe("ready");
    expect(await rowOf(two)).toMatchObject({ seconds: 120 });
  });

  it("waits without ffmpeg, and is refused when it stops the program three times", async () => {
    const id = await media(phoneFilm({ seconds: 1 }));
    const missing = { ...MEDIA_PROGRAMS, ffmpeg: "/no/such/ffmpeg" };
    for (let i = 0; i < 4; i++) {
      await expect(processTrainingMedia({ ...deps(), programs: missing }, id)).rejects.toThrow(
        MediaProgramError,
      );
    }
    const falls = join(work, "falls.sh");
    writeFileSync(falls, "#!/bin/sh\nkill -9 $$\n", { mode: 0o755 });
    const programs = { ...MEDIA_PROGRAMS, ffprobe: falls };
    for (let i = 0; i < 2; i++) {
      await expect(processTrainingMedia({ ...deps(), programs }, id)).rejects.toThrow("SIGKILL");
    }
    expect(await processTrainingMedia({ ...deps(), programs }, id)).toBe("refused");
    expect(await storedOf(id)).toEqual([]);
  });
});

describe("one that goes", () => {
  it("leaves nothing when it goes while it is looked at", async () => {
    const png = await sharp({
      create: { width: 20, height: 20, channels: 3, background: "#fff" },
    })
      .png()
      .toBuffer();
    for (const id of [
      await media(phoneFilm({ seconds: 1 })),
      await media(png, { kind: "picture" }),
    ]) {
      const slow = {
        scan: async () => {
          await admin("DELETE FROM training_media WHERE id = $1", [id]);
          return { result: "clean" as const };
        },
      };
      expect(await processTrainingMedia({ ...deps(), scanner: slow }, id)).toBe("gone");
      expect(await storedOf(id)).toEqual([]);
    }
  });

  it("is told by the trigger, and its files and upload are deleted", async () => {
    const id = await media(Buffer.from("x"), { state: "ready", saved: true });
    for (const key of keysOf(id)) await storage.putObject(key, Buffer.from("x"), "video/mp4");
    // Its row is there (again): the files are its own.
    await deleteTrainingMediaObjects(deps(), id);
    expect(await storedOf(id)).toHaveLength(5);
    await admin("DELETE FROM training_media WHERE id = $1", [id]);
    expect(
      await admin(
        "SELECT payload FROM outbox.events WHERE type = 'training.media.deleted' AND payload->>'mediaId' = $1",
        [id],
      ),
    ).toHaveLength(1);
    await handle("training.media.deleted", id);
    expect(await jobs(id)).toEqual([{ task: "training:delete_media", queue: null }]);
    await deleteTrainingMediaObjects(deps(), id);
    expect(await storedOf(id)).toEqual([]);
  });

  it("films wait in the films' line, pictures do not, and one that is gone does not wait", async () => {
    const [film, picture] = [await media(null), await media(null, { kind: "picture" })];
    const gone = uuidv7();
    for (const id of [film, picture, gone]) await handle("training.media.uploaded", id);
    expect(await jobs(film)).toEqual([{ task: "training:process_media", queue: "films" }]);
    expect(await jobs(picture)).toEqual([{ task: "training:process_media", queue: null }]);
    expect(await jobs(gone)).toEqual([]);
  });
});

describe("training:cleanup_media", () => {
  it("deletes what nobody saved, what never came and what was refused, and only that", async () => {
    await admin("DELETE FROM training_media");
    const kept = [
      await media(null, { state: "ready", age: 6 }),
      await media(null, { state: "ready", age: 400, saved: true }),
      await media(null, { state: "uploading" }),
      await media(null, { state: "refused", saved: true }),
    ];
    const gone = [
      await media(null, { state: "ready", age: 8 }),
      await media(null, { state: "processing", age: 8 }),
      await media(null, { state: "uploading", age: 2 }),
      await media(null, { state: "uploading", age: 2, saved: true }),
      await media(null, { state: "refused", age: 2, saved: true }),
    ];
    const stuck = await media(null, { state: "processing", age: 2, saved: true });
    await admin(
      `INSERT INTO privacy.training_media_ledger (media_id, deleted_at)
       VALUES (uuidv7(), now() - interval '14 months'), (uuidv7(), now() - interval '12 months')`,
    );
    // Others have one by a programme that was given, and a report keeps one (part B of P3.38).
    const [given, held] = [
      await media(null, { state: "ready", age: 400 }),
      await media(null, { state: "ready", age: 400 }),
    ];
    kept.push(given, held);
    const [club, group] = [uuidv7(), uuidv7()];
    // Without the trigger that asks for a club manager.
    const session = await t.connect("admin");
    try {
      await session.query("SET session_replication_role = replica");
      await session.query(
        `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
         VALUES ($1::uuid, 'Klubben', $1::uuid::text, 'SE', 'sv', 'Europe/Stockholm', 'SEK')`,
        [club],
      );
    } finally {
      await session.end();
    }
    await admin("INSERT INTO groups (id, club_id, name, kind) VALUES ($1, $2, 'F2015', 'team')", [
      group,
      club,
    ]);
    await admin(
      `WITH g AS (INSERT INTO given_programmes (club_id, group_id, author_person_id, client_id,
         sealed, sealed_head) VALUES ($1, $2, $3, uuidv7(), 'x', 'x') RETURNING id)
       INSERT INTO training_media_uses (media_id, given_programme_id) SELECT $4, id FROM g`,
      [club, group, person, given],
    );
    await admin(
      `INSERT INTO given_programme_reports (club_id, origin_id, to_one, reporter_person_id,
         reported_person_id, reason, written_at, sealed, media_ids)
       VALUES ($1, uuidv7(), false, $2, $2, 'other', now(), 'x', ARRAY[$3::uuid])`,
      [club, person, held],
    );
    expect(await cleanupTrainingMedia(t.db)).toEqual({ deleted: 5, requeued: 1, forgotten: 1 });
    for (const id of [...kept, stuck]) expect(await rowOf(id)).not.toBeNull();
    for (const id of gone) expect(await rowOf(id)).toBeNull();
    expect(await jobs(stuck)).toEqual([{ task: "training:process_media", queue: "films" }]);
    expect(await cleanupTrainingMedia(t.db)).toMatchObject({ deleted: 0, forgotten: 0 });
  });
});

describe("training:count_storage", () => {
  const MB = 1024 ** 2;
  const operator = uuidv7();
  const other = uuidv7();
  const handler = notificationsHandler({
    channels: { email: true, push: false },
    mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
  });
  /** Counts, delivers what it published twice, and answers with the notice. */
  const count = async () => {
    const { warned } = await countTrainingStorage(t.db);
    const events = await admin<{ payload: { warning: string }; idempotency_key: string }>(
      "DELETE FROM outbox.events WHERE type = 'ops.storage.low' RETURNING payload, idempotency_key",
    );
    expect(events.map((e) => e.payload.warning)).toEqual(warned ? [warned] : []);
    for (const { payload, idempotency_key: idempotencyKey } of [...events, ...events]) {
      const event = { id: uuidv7(), type: "ops.storage.low", payload, idempotencyKey };
      await t.db.withSystem("test", {}, (tx) => handler.handle(event as never, tx));
    }
    return warned;
  };
  const total = (gb: number) =>
    admin("UPDATE ops.storage_settings SET training_total_gb = $1", [gb]);

  beforeAll(async () => {
    await admin(
      `INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Olle', 'Test'), ($2, 'Stina', 'Test')`,
      [operator, other],
    );
    await admin(
      `INSERT INTO accounts (person_id, email, email_verified_at)
       VALUES ($1, 'olle@example.test', now()), ($2, 'stina@example.test', now())`,
      [operator, other],
    );
    await addOperator(t, operator, { label: "Drift", capabilities: ["maintenance"] });
    await addOperator(t, other, { label: "Annan", capabilities: ["billing"] });
  });

  it("counts what is kept, and what is on its way at no more than a film may take", async () => {
    await admin("DELETE FROM training_media");
    expect(await countTrainingStorage(t.db)).toEqual({ usedBytes: 0, warned: null });
    await media(null, { state: "ready", size: 1000 });
    await media(null, { state: "ready", size: 200, kind: "picture", saved: true });
    await media(null, { state: "refused", size: 5000 });
    await media(null, { state: "uploading", size: 300 * 1024 * 1024 });
    await media(null, { state: "processing", size: 30 });
    const usedBytes = 1230 + 25 * 1024 * 1024;
    expect(await countTrainingStorage(t.db)).toEqual({ usedBytes, warned: null });
    expect(
      await admin(
        "SELECT training_bytes::int AS used, counted_at > now() - interval '1 minute' AS now FROM ops.storage_status",
      ),
    ).toEqual([{ used: usedBytes, now: true }]);
    // The worker alone may ask.
    await expect(t.query("app", "SELECT app.training_storage_used()")).rejects.toThrow(
      "only for system jobs",
    );
  });

  it("tells those with `maintenance` once at each level, and again when it has been below", async () => {
    await admin("DELETE FROM training_media");
    // Ten of the largest a row can say: 3.9 GB.
    for (let i = 0; i < 10; i++) await media(null, { state: "ready", size: 400 * MB });
    await total(5);
    expect(await count()).toBeNull();
    await media(null, { state: "ready", size: 200 * MB });
    expect(await count()).toBe("near");
    expect(await count()).toBeNull();
    await total(4);
    expect(await count()).toBe("full");
    expect(await count()).toBeNull();
    // Room again, but not below the first level; then full once more.
    await total(5);
    expect(await count()).toBeNull();
    await total(4);
    expect(await count()).toBe("full");
    // Below both; then past both at once: one notice.
    await total(50);
    expect(await count()).toBeNull();
    await total(2);
    expect(await count()).toBe("full");
    await total(50);
    expect(await count()).toBeNull();
    await total(5);
    expect(await count()).toBe("near");
    const told = (percent: number, storageFull: boolean) => ({
      ...{ recipient_person_id: operator, club_id: null, subject_type: "ops_storage" },
      params: { percent, storageFull },
    });
    expect(
      await admin(
        `SELECT recipient_person_id, club_id, subject_type, params FROM notifications
         WHERE type = 'ops.storage.low' ORDER BY id`,
      ),
    ).toEqual([
      told(82, false),
      told(102, true),
      told(102, true),
      told(205, true),
      told(82, false),
    ]);
  });
});
