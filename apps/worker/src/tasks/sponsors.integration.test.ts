// SPDX-License-Identifier: AGPL-3.0-only
// Sponsors in the worker (P3.12) against the local object storage: a logo is
// made for its sponsor and background and replaces the earlier one, one
// reminder before an agreement ends and none when the next is there, private
// donors go after two years, and an agreement's file is kept while used.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import { pictureUploadKey, PUBLIC_LOGO_SIZES, publicPictureKey, uuidv7 } from "@laganda/shared";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cleanupUnattachedReceipts } from "./documents.ts";
import { cleanupPublicPictures, processPublicPicture } from "./public-pages.ts";
import { deleteOldPrivateDonors, remindOfEndingAgreements } from "./sponsors.ts";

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
const scanner = { scan: () => Promise.resolve({ result: "clean" as const }) };

let t: TestDatabase;
const club = uuidv7();
const deps = () => ({ db: t.db, storage, scanner });

async function admin<T extends Record<string, unknown>>(statement: string, params: unknown[] = []) {
  return (await t.query<T>("admin", statement, params)).rows;
}
async function sponsor(values: { kind?: string; monthsAgo?: number } = {}): Promise<string> {
  const id = uuidv7();
  await admin(
    `INSERT INTO sponsors (id, club_id, kind, name, created_at)
     VALUES ($1, $2, $3, 'Exempel', now() - make_interval(months => $4))`,
    [id, club, values.kind ?? "company", values.monthsAgo ?? 0],
  );
  return id;
}
/** Dates in days from today. */
async function agreement(
  sponsorId: string,
  from: number,
  to: number,
  extra: { status?: string; documentId?: string } = {},
): Promise<string> {
  const id = uuidv7();
  await admin(
    `INSERT INTO sponsor_agreements (id, club_id, sponsor_id, level, starts_on, ends_on,
       amount_minor, currency, status, document_id)
     VALUES ($1, $2, $3, 'partner', current_date + $4::int, current_date + $5::int, 100, 'SEK', $6, $7)`,
    [id, club, sponsorId, from, to, extra.status ?? "active", extra.documentId ?? null],
  );
  return id;
}
async function logo(sponsorId: string, background: string, data?: Buffer): Promise<string> {
  const id = uuidv7();
  const file =
    data ??
    (await sharp({ create: { width: 800, height: 200, channels: 4, background: "#3366aa80" } })
      .png()
      .toBuffer());
  await admin(
    `INSERT INTO public_pictures (id, club_id, purpose, sponsor_id, background, content_type, size, status)
     VALUES ($1, $2, 'sponsor', $3, $4, 'image/png', $5, 'processing')`,
    [id, club, sponsorId, background, file.length],
  );
  await storage.putObject(pictureUploadKey(id), file, "image/png");
  return id;
}
const run = (pictureId: string) => processPublicPicture(deps(), { clubId: club, pictureId });
const pictures = async (sponsorId: string) =>
  (
    await admin<{ id: string }>(
      "SELECT id FROM public_pictures WHERE sponsor_id = $1 AND status = 'ready' ORDER BY background",
      [sponsorId],
    )
  ).map((r) => r.id);
const events = async (type: string) =>
  (
    await admin<{ payload: Record<string, unknown> }>(
      "SELECT payload FROM outbox.events WHERE type = $1 ORDER BY id",
      [type],
    )
  ).map((r) => r.payload);

beforeAll(async () => {
  t = await createTestDatabase();
  const person = uuidv7();
  await admin("INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Test', 'Person')", [
    person,
  ]);
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Sponsor IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [club, `sponsor-${club.slice(-8)}`],
    );
    await c.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [club, person],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
});
afterAll(async () => {
  await t?.drop();
});

describe("a sponsor's logo", () => {
  it("keeps its shape, one for each background, and replaces the earlier one", async () => {
    const id = await sponsor();
    const first = await logo(id, "light");
    expect(await run(first)).toBe("ready");
    for (const size of PUBLIC_LOGO_SIZES) {
      const file = await storage.getObject(publicPictureKey(first, size), { maxBytes: 1_000_000 });
      expect(await sharp(file!).metadata()).toMatchObject({
        format: "webp",
        width: size,
        height: size / 4,
      });
    }
    const dark = await logo(id, "dark");
    expect(await run(dark)).toBe("ready");
    expect(await pictures(id)).toEqual([dark, first]);

    const second = await logo(id, "light");
    expect(await run(second)).toBe("ready");
    expect(await pictures(id)).toEqual([dark, second]);
    expect(await events("public_pictures.deleted")).toContainEqual({
      clubId: club,
      pictureIds: [first],
    });
    // The club's own logo is another matter.
    expect(
      await admin("SELECT logo_picture_id FROM club_looks WHERE club_id = $1", [club]),
    ).toEqual([]);
  });

  it("does not replace anything when the file is broken, and an earlier one never wins", async () => {
    const id = await sponsor();
    const slow = await logo(id, "light");
    const fast = await logo(id, "light");
    expect(await run(fast)).toBe("ready");
    expect(await run(slow)).toBe("stale");
    expect(await run(await logo(id, "light", Buffer.from("not a picture")))).toBe("failed");
    expect(await pictures(id)).toEqual([fast]);
  });

  it("is cleaned up when its upload was never completed", async () => {
    const id = await sponsor();
    await admin(
      `INSERT INTO public_pictures (id, club_id, purpose, sponsor_id, background, content_type, size, status, created_at)
       VALUES (uuidv7(), $1, 'sponsor', $2, 'light', 'image/png', 10, 'uploading', now() - interval '2 hours')`,
      [club, id],
    );
    await cleanupPublicPictures(t.db, storage);
    expect(await admin("SELECT status FROM public_pictures WHERE sponsor_id = $1", [id])).toEqual([
      { status: "failed" },
    ]);
  });
});

describe("sponsors:daily", () => {
  it("tells once, 60 days before, and not when the next agreement is there", async () => {
    const ending = await agreement(await sponsor(), -300, 60);
    await agreement(await sponsor(), -300, 61);
    await agreement(await sponsor(), -300, 30, { status: "draft" });
    await agreement(await sponsor(), -300, -1);
    const renewed = await sponsor();
    await agreement(renewed, -300, 10);
    await agreement(renewed, 11, 376, { status: "draft" });

    expect(await remindOfEndingAgreements(t.db)).toBe(1);
    expect(await events("sponsor_agreement.ending")).toEqual([
      { clubId: club, agreementId: ending },
    ]);
    expect(await remindOfEndingAgreements(t.db)).toBe(0);
  });

  it("deletes private donors two years after their last agreement, and no company", async () => {
    const old = await sponsor({ kind: "private", monthsAgo: 40 });
    const gone = await agreement(old, -1100, -760);
    const picture = await logo(old, "light");
    const recent = await sponsor({ kind: "private", monthsAgo: 40 });
    await agreement(recent, -1100, -600);
    const never = await sponsor({ kind: "private", monthsAgo: 25 });
    const fresh = await sponsor({ kind: "private", monthsAgo: 23 });
    const company = await sponsor({ monthsAgo: 100 });

    expect(await deleteOldPrivateDonors(t.db)).toBe(2);
    const left = (
      await admin<{ id: string }>("SELECT id FROM sponsors WHERE id = ANY ($1) ORDER BY id", [
        [old, recent, never, fresh, company],
      ])
    ).map((r) => r.id);
    expect(left).toEqual([recent, fresh, company]);
    expect(await admin("SELECT 1 FROM sponsor_agreements WHERE id = $1", [gone])).toEqual([]);
    expect(await events("public_pictures.deleted")).toContainEqual({
      clubId: club,
      pictureIds: [picture],
    });
    const logged = await admin<{ resource_id: string }>(
      "SELECT resource_id FROM audit.events WHERE action = 'sponsor.deleted' ORDER BY resource_id",
    );
    expect(logged.map((r) => r.resource_id)).toEqual([old, never]);
  });
});

describe("the agreements' files", () => {
  it("are kept while an agreement has them, and go two days after nothing does", async () => {
    const folder = uuidv7();
    const [audience] = await admin<{ id: string }>(
      "INSERT INTO audiences (club_id) VALUES ($1) RETURNING id",
      [club],
    );
    await admin(
      "INSERT INTO document_folders (id, club_id, name, audience_id) VALUES ($1, $2, 'Avtal', $3)",
      [folder, club, audience!.id],
    );
    await admin("INSERT INTO sponsor_settings (club_id, document_folder_id) VALUES ($1, $2)", [
      club,
      folder,
    ]);
    const [used, unused, fresh] = [uuidv7(), uuidv7(), uuidv7()];
    for (const [id, days] of [
      [used, 3],
      [unused, 3],
      [fresh, 1],
    ] as const) {
      await admin(
        `INSERT INTO documents (id, club_id, folder_id, name, created_at)
         VALUES ($1, $2, $3, 'Avtal', now() - make_interval(days => $4))`,
        [id, club, folder, days],
      );
    }
    await agreement(await sponsor(), 0, 300, { documentId: used });
    await cleanupUnattachedReceipts(t.db);
    const left = await admin<{ id: string }>(
      "SELECT id FROM documents WHERE folder_id = $1 AND deleted_at IS NULL ORDER BY id",
      [folder],
    );
    expect(left.map((r) => r.id)).toEqual([used, fresh]);
  });
});
