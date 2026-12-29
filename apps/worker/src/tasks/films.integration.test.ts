// SPDX-License-Identifier: AGPL-3.0-only
// The jobs of films (P4.1) against the local object storage and the ffmpeg of
// this machine: what a phone writes into a film is gone from it, sound too
// unless it is to be kept; what is no film, too long, infected or of another
// kind is never shown, and neither is anything when ffmpeg is missing. A film
// whose row goes leaves nothing in the storage.

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import { DOMAIN_EVENTS, filmObjectKey, filmStillKey, filmUploadKey, uuidv7 } from "@laganda/shared";
import type { JobHelpers } from "graphile-worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MEDIA_PROGRAMS, MediaProgramError } from "../films/media.ts";
import { sweepWorkDir } from "../films/work.ts";
import {
  deleteFilmObjectsTask,
  filmsDaily,
  filmsHandler,
  processFilm,
  readFilmMetrics,
} from "./films.ts";

loadEnvFiles();
const config = objectStorageConfig({
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILMS ?? "laganda-films",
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

const work = mkdtempSync(join(tmpdir(), "films-test-"));
const PLACE = "+59.3293+018.0686/";
/** A film as a phone makes one: place, phone and time in it, and sound. A long one is made fast. */
function phoneFilm(name: string, args: string[] = [], seconds = 2, codec = ["-c:v", "libx264"]) {
  const path = join(work, name);
  execFileSync("ffmpeg", [
    ...[
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc=size=320x240:rate=${seconds > 60 ? 1 : 10}:d=${seconds}`,
    ],
    ...["-f", "lavfi", "-i", `sine=d=${Math.min(seconds, 10)}`, ...codec, "-pix_fmt", "yuv420p"],
    ...["-c:a", "aac", "-metadata", `location=${PLACE}`, "-metadata", `location-eng=${PLACE}`],
    ...["-metadata", "com.apple.quicktime.make=PhoneMaker", "-metadata", "title=Hemma hos oss"],
    ...["-metadata", "creation_time=2026-05-01T10:00:00Z", "-movflags", "+use_metadata_tags"],
    ...[...args, path],
  ]);
  return readFileSync(path);
}
const probe = (data: Buffer) => {
  const path = join(work, "probe.mp4");
  writeFileSync(path, data);
  return JSON.parse(
    execFileSync("ffprobe", [
      ...["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
    ]).toString(),
  ) as {
    format: { duration: string; tags: Record<string, string> };
    streams: { codec_type: string; codec_name: string; side_data_list?: { rotation?: number }[] }[];
  };
};

let t: TestDatabase;
const [club, person, group, match] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
const deps = () => ({ db: t.db, storage, scanner, workDir: work });
const admin = async <T extends Record<string, unknown>>(
  statement: string,
  params: unknown[] = [],
) => (await t.query<T>("admin", statement, params)).rows;

async function film(
  data: Buffer | null,
  o: { sound?: boolean; state?: string; keep?: number; daysAgo?: number; size?: number } = {},
): Promise<string> {
  const id = uuidv7();
  await admin(
    `INSERT INTO films (id, club_id, activity_id, made_by_person_id, content_type, size, seconds,
       has_sound, state, codec, keep_until, created_at, updated_at, taken_down_at)
     VALUES ($1, $2, $3, $4, 'video/mp4', $5, 2, $6, $7,
       CASE WHEN $7 = 'ready' THEN 'h264' END,
       (now() AT TIME ZONE 'Europe/Stockholm')::date + $8::int,
       now() - make_interval(days => $9), now() - make_interval(days => $9),
       CASE WHEN $7 = 'taken_down' THEN now() - interval '2 days' END)`,
    [
      ...[id, club, match, person, o.size ?? data?.length ?? 100, o.sound ?? false],
      ...[o.state ?? "processing", o.keep ?? 90, o.daysAgo ?? 0],
    ],
  );
  if (data) await storage.putObject(filmUploadKey(id), data, "video/mp4");
  return id;
}
const read = (key: string) => storage.getObject(key, { maxBytes: 20_000_000 });
const stateOf = async (id: string) =>
  (await admin<{ state: string }>("SELECT state FROM films WHERE id = $1", [id]))[0]?.state ?? null;
const events = (type: string, id: string) =>
  admin<{ payload: Record<string, string> }>(
    "SELECT payload FROM outbox.events WHERE type = $1 AND payload->>'filmId' = $2",
    [type, id],
  );

beforeAll(async () => {
  t = await createTestDatabase();
  await admin(
    "INSERT INTO people (id, given_name, family_name, birth_date) VALUES ($1, 'Film', 'Person', '1990-01-01')",
    [person],
  );
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Film IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [club, `film-${club.slice(-8)}`],
    );
    await c.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [club, person],
    );
    await c.query("INSERT INTO club_profiles (club_id, person_id) VALUES ($1, $2)", [club, person]);
    await c.query("INSERT INTO groups (id, club_id, name, kind) VALUES ($1, $2, 'P12', 'team')", [
      ...[group, club],
    ]);
    await c.query(
      `INSERT INTO activities (id, club_id, kind, title, starts_at, ends_at, created_by_person_id)
       VALUES ($1, $2, 'match', 'Match', now() - interval '100 days', now() - interval '99 days', $3)`,
      [match, club, person],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
});
afterAll(async () => {
  rmSync(work, { recursive: true, force: true });
  await t?.drop();
});

describe("films:process", () => {
  it("takes away place, phone, time and sound, and keeps the picture as it was", async () => {
    const data = phoneFilm("phone.mp4");
    // The test's film does hold what is to go.
    expect(data.includes("+59.3293")).toBe(true);
    expect(probe(data).streams).toHaveLength(2);
    const id = await film(data);
    expect(await processFilm(deps(), club, id)).toBe("ready");
    const made = (await read(filmObjectKey(id)))!;
    for (const word of ["+59.3293", "PhoneMaker", "Hemma hos oss", "2026-05-01", "x264", "Lavf"]) {
      expect(made.includes(word), word).toBe(false);
    }
    const { streams, format } = probe(made);
    expect(streams.map((s) => s.codec_name)).toEqual(["h264"]);
    expect(Object.keys(format.tags).sort()).toEqual([
      ...["compatible_brands", "major_brand", "minor_version"],
    ]);
    // The index comes first, so that it plays before all of it is fetched.
    expect(made.indexOf("moov")).toBeLessThan(made.indexOf("mdat"));
    // The original is gone; the still is there; those concerned are told once.
    expect(await read(filmUploadKey(id))).toBeNull();
    expect((await read(filmStillKey(id)))?.subarray(0, 2).toString("hex")).toBe("ffd8");
    expect(await events("film.ready", id)).toHaveLength(1);
    expect(await admin("SELECT codec, seconds, has_sound FROM films WHERE id = $1", [id])).toEqual([
      { codec: "h264", seconds: 2, has_sound: false },
    ]);
    expect(await processFilm(deps(), club, id)).toBe("gone");
    // Nothing of it stays on the disk.
    expect(readdirSync(work).filter((n) => n.startsWith("film-"))).toEqual([]);
    await deleteFilmObjectsTask(storage)({ filmId: id }, {} as JobHelpers);
    expect(await read(filmObjectKey(id))).toBeNull();
    expect(await read(filmStillKey(id))).toBeNull();
  });

  it("keeps the sound when whoever filmed chose it, and which way up it is", async () => {
    const turned = join(work, "turned.mov");
    phoneFilm("upright.mp4");
    execFileSync("ffmpeg", [
      ...["-v", "error", "-y", "-display_rotation", "90", "-i", join(work, "upright.mp4")],
      ...["-c", "copy", turned],
    ]);
    const id = await film(readFileSync(turned), { sound: true });
    expect(await processFilm(deps(), club, id)).toBe("ready");
    const { streams } = probe((await read(filmObjectKey(id)))!);
    expect(streams.map((s) => s.codec_type).sort()).toEqual(["audio", "video"]);
    const video = streams.find((s) => s.codec_type === "video")!;
    expect(Math.abs(video.side_data_list?.find((d) => d.rotation)?.rotation ?? 0)).toBe(90);
  });

  it("takes HEVC as phones make it, under the name every player knows", async () => {
    const data = phoneFilm("hevc.mp4", [], 1, [
      "-c:v",
      "libx265",
      "-x265-params",
      "log-level=none",
    ]);
    const id = await film(data);
    expect(await processFilm(deps(), club, id)).toBe("ready");
    const made = (await read(filmObjectKey(id)))!;
    expect(made.includes("hvc1")).toBe(true);
    expect(made.includes("x265")).toBe(false);
    expect((await admin("SELECT codec FROM films WHERE id = $1", [id]))[0]).toEqual({
      codec: "hevc",
    });
  });

  it("refuses what is no film, infected, too long, of another kind, or not whole", async () => {
    const good = phoneFilm("good.mp4", [], 1);
    const refused = [
      await film(Buffer.from("#EXTM3U\nfile:///etc/passwd\n")),
      await film(Buffer.concat([good, Buffer.from("EICAR")])),
      await film(phoneFilm("long.mp4", [], 620)),
      await film(phoneFilm("old.mp4", [], 1, ["-c:v", "mpeg4"])),
      await film(good.subarray(0, 2000)),
      await film(good, { size: good.length + 1 }),
      await film(null),
    ];
    for (const id of refused) {
      expect(await processFilm(deps(), club, id)).toBe("refused");
      expect(await stateOf(id)).toBe("refused");
      expect(await read(filmObjectKey(id))).toBeNull();
      expect(await read(filmUploadKey(id))).toBeNull();
      expect(await events("film.ready", id)).toEqual([]);
    }
  });

  it("shows nothing without ffmpeg, and does it when ffmpeg is back", async () => {
    const id = await film(phoneFilm("later.mp4", [], 1));
    for (const missing of ["ffprobe", "ffmpeg", "prlimit", "ffprobe"] as const) {
      const programs = { ...MEDIA_PROGRAMS, [missing]: `/no/such/${missing}` };
      await expect(processFilm({ ...deps(), programs }, club, id)).rejects.toThrow(
        MediaProgramError,
      );
      expect(await stateOf(id)).toBe("processing");
      expect(await read(filmObjectKey(id))).toBeNull();
    }
    expect(await processFilm(deps(), club, id)).toBe("ready");
  });

  it("refuses a small file that says it holds millions of pictures, before a program reads it", async () => {
    const data = phoneFilm("bomb.mp4", [], 1);
    // The picture's list of samples: 40 million, of one byte each.
    const at = data.indexOf("stsz", data.indexOf("vide"));
    data.writeUInt32BE(1, at + 8);
    data.writeUInt32BE(40_000_000, at + 12);
    const programs = { ...MEDIA_PROGRAMS, ffprobe: "/no/such/ffprobe" };
    const id = await film(data);
    expect(await processFilm({ ...deps(), programs }, club, id)).toBe("refused");
  });

  it("gives a program so much memory and no more", async () => {
    const path = join(work, "probe.sh");
    const seen = join(work, "limit.txt");
    writeFileSync(path, `#!/bin/sh\nulimit -v > ${seen}\nexit 1\n`, { mode: 0o755 });
    const id = await film(phoneFilm("limit.mp4", [], 1));
    const programs = { ...MEDIA_PROGRAMS, ffprobe: path };
    expect(await processFilm({ ...deps(), programs }, club, id)).toBe("refused");
    expect(Number(readFileSync(seen, "utf8"))).toBe(512 * 1024);
  });

  it("refuses a film that stops the program three times, also when the worker went with it", async () => {
    const path = join(work, "falls.sh");
    writeFileSync(path, "#!/bin/sh\nkill -9 $$\n", { mode: 0o755 });
    const programs = { ...MEDIA_PROGRAMS, ffprobe: path };
    const id = await film(phoneFilm("falls.mp4", [], 1));
    for (let i = 0; i < 2; i++) {
      await expect(processFilm({ ...deps(), programs }, club, id)).rejects.toThrow("SIGKILL");
      expect(await stateOf(id)).toBe("processing");
    }
    expect(await processFilm({ ...deps(), programs }, club, id)).toBe("refused");
    expect(await read(filmUploadKey(id))).toBeNull();
    // Three workers were killed over this one: it is not tried a fourth time.
    const killer = await film(phoneFilm("killer.mp4", [], 1));
    await admin("UPDATE films SET tries = 3 WHERE id = $1", [killer]);
    expect(await processFilm(deps(), club, killer)).toBe("refused");
  });

  it("takes away what an earlier try left, in the storage and on the disk", async () => {
    // Stopped after the film was made and before the original was deleted.
    const done = await film(phoneFilm("done.mp4", [], 1), { state: "ready" });
    await storage.putObject(filmObjectKey(done), Buffer.from("film"), "video/mp4");
    expect(await processFilm(deps(), club, done)).toBe("gone");
    expect(await read(filmUploadKey(done))).toBeNull();
    expect(await read(filmObjectKey(done))).not.toBeNull();
    // Taken away meanwhile, with everything already stored.
    const away = await film(phoneFilm("gone.mp4", [], 1));
    for (const key of [filmObjectKey(away), filmStillKey(away)]) {
      await storage.putObject(key, Buffer.from("x"), "video/mp4");
    }
    await admin("DELETE FROM films WHERE id = $1", [away]);
    expect(await processFilm(deps(), club, away)).toBe("gone");
    for (const key of [filmObjectKey(away), filmStillKey(away), filmUploadKey(away)]) {
      expect(await read(key)).toBeNull();
    }
    // One still being sent is left alone.
    const sending = await film(Buffer.from("part"), { state: "uploading" });
    expect(await processFilm(deps(), club, sending)).toBe("gone");
    expect(await read(filmUploadKey(sending))).not.toBeNull();
    // A stopped worker's directory goes; one that is being used stays.
    const [old, used] = ["film-old", "film-used"].map((n) => join(work, n)) as [string, string];
    for (const path of [old, used]) mkdirSync(path);
    const before = new Date(Date.now() - 2 * 60 * 60_000);
    utimesSync(old, before, before);
    await sweepWorkDir(work);
    expect([existsSync(old), existsSync(used)]).toEqual([false, true]);
    rmSync(used, { recursive: true });
    // An upload that is already aborted is done.
    await deleteFilmObjectsTask(storage)(
      { filmId: away, uploadId: "0123456789abcdef".repeat(4) },
      {} as JobHelpers,
    );
  });

  it("leaves nothing of a film taken down while it was looked at", async () => {
    const id = await film(phoneFilm("away.mp4", [], 1));
    const slow = {
      scan: async () => {
        await admin("DELETE FROM films WHERE id = $1", [id]);
        return { result: "clean" as const };
      },
    };
    expect(await processFilm({ ...deps(), scanner: slow }, club, id)).toBe("gone");
    expect(await read(filmObjectKey(id))).toBeNull();
    expect(await read(filmUploadKey(id))).toBeNull();
  });
});

describe("films:daily", () => {
  it("deletes what is past its time, and only that", async () => {
    await admin("DELETE FROM films");
    const kept = [
      await film(null, { state: "ready", keep: 0, daysAgo: 90 }),
      await film(null, { state: "ready", keep: 5 }),
      await film(null, { state: "uploading", daysAgo: 7 }),
      await film(null, { state: "refused", daysAgo: 2 }),
    ];
    const gone = [
      await film(null, { state: "ready", keep: -1 }),
      await film(null, { state: "uploading", daysAgo: 9 }),
      await film(null, { state: "refused", daysAgo: 9 }),
      await film(null, { state: "taken_down" }),
    ];
    const stuck = await film(null, { state: "processing", daysAgo: 1 });
    await film(null, { state: "ready", keep: -4 });
    // One in a training programme that is stuck gives the same alarm (P3.38).
    const { rows } = await t.query<{ id: string }>(
      "admin",
      `INSERT INTO training_media (id, person_id, kind, state, shows, content_type, size, created_at, updated_at)
       SELECT uuidv7(), id, 'film', 'processing', 'nobody', 'video/mp4', 1,
         now() - interval '3 hours', now() - interval '3 hours' FROM people LIMIT 1 RETURNING id`,
    );
    expect(await readFilmMetrics(t.db)).toEqual({ overdue: 2, waiting: 2 });
    await t.query("admin", "DELETE FROM training_media WHERE id = $1", [rows[0]!.id]);
    expect(await readFilmMetrics(t.db)).toEqual({ overdue: 2, waiting: 1 });
    expect(await filmsDaily(t.db)).toMatchObject({ films: 5, requeued: 1 });
    for (const id of kept) expect(await stateOf(id)).not.toBeNull();
    for (const id of gone) {
      expect(await stateOf(id)).toBeNull();
      // Whatever deleted the row, its files are asked for.
      expect(await events("film.deleted", id)).toHaveLength(1);
    }
    expect(await readFilmMetrics(t.db)).toEqual({ overdue: 0, waiting: 1 });
    expect(await stateOf(stuck)).toBe("processing");
  });

  it("deletes the other club's answer after the last film, and closed requests", async () => {
    await admin("DELETE FROM films");
    await admin(
      `INSERT INTO film_agreements (club_id, activity_id, keep_days, key_hash, created_at)
       VALUES ($1, $2, 90, repeat('b', 64), now() - interval '101 days')`,
      [club, match],
    );
    await admin(
      `INSERT INTO film_removal_requests (club_id, kind, outcome, closed_at)
       VALUES ($1, 'removal', 'kept', now() - interval '91 days'),
         ($1, 'removal', 'kept', now() - interval '89 days'), ($1, 'removal', NULL, NULL)`,
      [club],
    );
    const last = await film(null, { state: "ready", keep: 1 });
    expect(await filmsDaily(t.db)).toMatchObject({ agreements: 0, requests: 1 });
    await admin("DELETE FROM films WHERE id = $1", [last]);
    expect(await filmsDaily(t.db)).toMatchObject({ agreements: 1, requests: 0 });
    expect(await admin("SELECT 1 FROM film_removal_requests")).toHaveLength(2);
  });
});

describe("the outbox", () => {
  it("deletes a film's row when it is taken down, and its files after that", async () => {
    const id = await film(phoneFilm("down.mp4", [], 1));
    await processFilm(deps(), club, id);
    await admin("UPDATE films SET state = 'taken_down', taken_down_at = now() WHERE id = $1", [id]);
    await t.db.withSystem("test", {}, (tx) =>
      filmsHandler().handle(
        { type: "film.taken_down", payload: { clubId: club, filmId: id } } as never,
        tx,
      ),
    );
    expect(await stateOf(id)).toBeNull();
    const [deleted] = await events("film.deleted", id);
    const payload = DOMAIN_EVENTS["film.deleted"].parse(deleted!.payload);
    await deleteFilmObjectsTask(storage)(payload, {} as JobHelpers);
    expect(await read(filmObjectKey(id))).toBeNull();
  });
});
