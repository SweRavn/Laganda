// SPDX-License-Identifier: AGPL-3.0-only
// The jobs of announcements' pictures (P3.28 part B) against the local object
// storage: a picture keeps its shape and loses its upload, a broken or
// infected one leaves nothing behind, and one that no text has is deleted
// after a day with its images, by way of the table's trigger.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import {
  announcementPictureObjectKey,
  announcementPictureUploadKey,
  uuidv7,
} from "@laganda/shared";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  cleanupAnnouncementPictures,
  deleteAnnouncementPictureObjects,
  processAnnouncementPicture,
} from "./announcement-pictures.ts";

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

let t: TestDatabase;
const clubId = uuidv7();
const announcementId = uuidv7();
const process_ = (pictureId: string) =>
  processAnnouncementPicture(
    {
      db: t.db,
      storage,
      scanner: {
        scan: (data) =>
          Promise.resolve(
            data.includes("EICAR")
              ? { result: "infected", signature: "Eicar-Test-Signature" }
              : { result: "clean" },
          ),
      },
    },
    { clubId, pictureId },
  );
const admin = async <T extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<T>("admin", text, values)).rows;
const photo = () =>
  sharp({ create: { width: 1000, height: 400, channels: 3, background: "#3366aa" } })
    .png()
    .toBuffer();

async function uploaded(data: Buffer, of: string | null = null): Promise<string> {
  const id = uuidv7();
  await admin(
    `INSERT INTO announcement_pictures (id, club_id, content_type, size, status, announcement_id,
       unused_since)
     VALUES ($1, $2, 'image/png', $3, 'processing', $4, CASE WHEN $4::uuid IS NULL THEN now() END)`,
    [id, clubId, data.length, of],
  );
  await storage.putObject(announcementPictureUploadKey(id), data, "image/png");
  return id;
}
const exists = async (key: string) =>
  (await storage.getObject(key, { maxBytes: 1_000_000 })) !== null;
const statusOf = async (id: string) =>
  (await admin("SELECT status FROM announcement_pictures WHERE id = $1", [id]))[0]?.status;

beforeAll(async () => {
  t = await createTestDatabase();
  const [person, audience] = [uuidv7(), uuidv7()];
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      "INSERT INTO people (id, given_name, family_name, birth_date) VALUES ($1, 'Rita', 'Person', '1990-01-01')",
      [person],
    );
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Bild IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [clubId, `bild-${clubId.slice(-8)}`],
    );
    await c.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [clubId, person],
    );
    await c.query("INSERT INTO audiences (id, club_id) VALUES ($1, $2)", [audience, clubId]);
    await c.query(
      `INSERT INTO announcements (id, club_id, audience_id, title, body, channels)
       VALUES ($1, $2, $3, 'Hitta hit', 'Text', '{board}')`,
      [announcementId, clubId, audience],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
});
afterAll(async () => {
  await t?.drop();
});

describe("announcements' pictures", () => {
  it("get their images with their shape kept, and the upload is deleted", async () => {
    const id = await uploaded(await photo());
    expect(await process_(id)).toBe("ready");
    const small = await storage.getObject(announcementPictureObjectKey(id, "small"), {
      maxBytes: 1_000_000,
    });
    expect(await sharp(small!).metadata()).toMatchObject({
      format: "webp",
      width: 480,
      height: 192,
    });
    expect(await exists(announcementPictureUploadKey(id))).toBe(false);
    expect(await process_(id)).toBe("skipped");
  });

  it.each([
    ["infected", async () => Buffer.concat([await photo(), Buffer.from("EICAR")])],
    ["failed", () => Promise.resolve(Buffer.from("%PDF-1.7 not a picture"))],
  ] as const)("that are %s leave nothing behind", async (outcome, data) => {
    const id = await uploaded(await data());
    expect(await process_(id)).toBe(outcome);
    expect(await statusOf(id)).toBe("failed");
    expect(await exists(announcementPictureUploadKey(id))).toBe(false);
    expect(await exists(announcementPictureObjectKey(id, "large"))).toBe(false);
  });

  it("are deleted a day after no text has them, and then their images", async () => {
    const [kept, unused, fresh, dropped] = [
      await uploaded(await photo(), announcementId),
      await uploaded(await photo()),
      await uploaded(await photo()),
      await uploaded(await photo(), announcementId),
    ];
    await process_(unused);
    await admin(
      `UPDATE announcement_pictures SET unused_since = now() - interval '25 hours'
       WHERE id = ANY ($1)`,
      [[unused, dropped]],
    );
    expect(await cleanupAnnouncementPictures(t.db)).toBe(2);
    expect(await statusOf(kept)).toBe("processing");
    expect(await statusOf(fresh)).toBe("processing");
    const told = await admin(
      "SELECT payload->>'pictureId' AS id FROM outbox.events WHERE type = 'announcement.picture.deleted'",
    );
    expect(told.map((e) => e.id).toSorted()).toEqual([unused, dropped].toSorted());
    await deleteAnnouncementPictureObjects(storage, unused);
    expect(await exists(announcementPictureObjectKey(unused, "small"))).toBe(false);
  });
});
