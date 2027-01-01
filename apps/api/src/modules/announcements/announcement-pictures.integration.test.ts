// SPDX-License-Identifier: AGPL-3.0-only
// Pictures in announcements' texts (P3.28 part B, ADR 0088) through the API:
// whoever reads the announcement gets their links with it and nobody else
// does; a text has its own pictures or its writer's new ones, never another
// announcement's or club's; what it has no longer is let go.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { type AnnouncementDetail, type PictureUploadStarted, uuidv7 } from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildClub,
  buildFamily,
  buildPerson,
  type BuiltClub,
  type BuiltFamily,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import { ANNOUNCEMENT_PICTURES_PER_DAY } from "./announcements.service.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let club: BuiltClub;
let other: BuiltClub;
let coach: BuiltPerson;
let assistant: BuiltPerson;
let outsider: BuiltPerson;
let family: BuiltFamily;
let teamId: string;
let team2Id: string;

async function api(
  personId: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId)}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
const admin = async <T extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<T>("admin", text, values)).rows;

const PNG = { contentType: "image/png", size: 1000 };
const line = (id: string, alt = "Kartan") => `![${alt}](picture:${id})`;
const team = (path: string) => `/clubs/${club.id}/groups/${teamId}/${path}`;

/** A picture of this person's as the worker leaves it. */
async function picture(
  person = coach,
  { start = team("announcement-pictures"), clubId = club.id, ready = true } = {},
): Promise<string> {
  const res = await api(person.id, "POST", start, PNG);
  expect(res.statusCode, res.body).toBe(201);
  const { pictureId, uploadUrl } = res.json<PictureUploadStarted>();
  expect(uploadUrl).toContain(`uploads/announcement-pictures/${pictureId}`);
  const done = `/clubs/${clubId}/announcement-pictures/${pictureId}/uploaded`;
  expect((await api(person.id, "POST", done)).statusCode).toBe(204);
  if (ready)
    await admin(
      "UPDATE announcement_pictures SET status = 'ready', width = 800, height = 600 WHERE id = $1",
      [pictureId],
    );
  return pictureId;
}
async function create(body: string, more: Record<string, unknown> = {}, person = coach) {
  return api(person.id, "POST", team("announcements"), {
    title: "Hitta hit",
    body,
    channels: ["board"],
    send: true,
    ...more,
  });
}
async function sent(body: string, more: Record<string, unknown> = {}): Promise<string> {
  const res = await create(body, more);
  expect(res.statusCode, res.body).toBe(201);
  return `/clubs/${club.id}/announcements/${res.json<{ id: string }>().id}`;
}
const rowOf = async (id: string) =>
  (
    await admin<{ announcement_id: string | null; unused: boolean }>(
      "SELECT announcement_id, unused_since IS NOT NULL AS unused FROM announcement_pictures WHERE id = $1",
      [id],
    )
  )[0];
const refused = (res: { statusCode: number; body: string }) => {
  expect(res.statusCode, res.body).toBe(400);
  expect(res.body).toContain("announcement_picture_unknown");
};

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    // Links are signed offline: nothing is fetched here.
    S3_ENDPOINT: "http://127.0.0.1:1",
    S3_REGION: "garage",
    S3_ACCESS_KEY_ID: "test",
    S3_SECRET_ACCESS_KEY: "test",
    ...NO_RATE_LIMITS,
  });
  club = await buildClub(s);
  other = await buildClub(s);
  teamId = (await s.groups.createGroup(club.ctx, { name: "F2015", kind: "team" })).id;
  team2Id = (await s.groups.createGroup(club.ctx, { name: "P2012", kind: "team" })).id;
  [coach, assistant, outsider] = [await buildPerson(s), await buildPerson(s), await buildPerson(s)];
  family = await buildFamily(s, { club, childBirthDate: "2015-04-01" });
  for (const person of [coach, assistant, outsider])
    await s.memberships.addMember(club.ctx, person.id);
  await s.memberships.addToGroup(club.ctx, teamId, coach.id, "head_coach");
  await s.memberships.addToGroup(club.ctx, teamId, assistant.id, "assistant_coach");
  await s.memberships.addToGroup(club.ctx, teamId, family.child.id, "member");
  await s.memberships.addToGroup(club.ctx, team2Id, outsider.id, "head_coach");
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

describe("pictures in announcements", () => {
  it("come with the announcement to whoever reads it, and to nobody else", async () => {
    const id = await picture();
    const notice = await sent(`Hit:\n\n${line(id)}\n\nVälkomna!`);
    for (const reader of [family.guardian, coach]) {
      const res = await api(reader.id, "GET", notice);
      const { announcement, pictures } = res.json<AnnouncementDetail>();
      expect(announcement.body).toContain(line(id));
      expect(pictures).toMatchObject([{ id, status: "ready", width: 800, height: 600 }]);
      expect(pictures[0]!.images!.large).toContain(`announcement-pictures/${id}/1600.webp`);
    }
    // In the club but not in the team; another club; another club's address.
    for (const [who, url] of [
      [outsider.id, notice],
      [other.manager.id, notice],
      [other.manager.id, notice.replace(club.id, other.id)],
    ] as const) {
      const res = await api(who, "GET", url);
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toMatch(/announcement-pictures|X-Amz/);
    }
    // Withdrawn: no longer for its readers.
    expect((await api(coach.id, "POST", `${notice}/withdraw`)).statusCode).toBe(204);
    expect((await api(family.guardian.id, "GET", notice)).statusCode).toBe(404);
  });

  it("have no links before they are checked, and a failed one never", async () => {
    const id = await picture(coach, { ready: false });
    const notice = await sent(line(id));
    const read = async () =>
      (await api(coach.id, "GET", notice)).json<AnnouncementDetail>().pictures;
    expect(await read()).toMatchObject([{ status: "processing", images: null }]);
    await admin("UPDATE announcement_pictures SET status = 'failed' WHERE id = $1", [id]);
    expect(await read()).toMatchObject([{ status: "failed", images: null }]);
    // The text can still be changed: the picture is its own.
    expect((await api(coach.id, "PATCH", notice, { body: `Ny.\n\n${line(id)}` })).statusCode).toBe(
      204,
    );
  });

  it("are the announcement's own or its writer's new ones, never anybody else's", async () => {
    const mine = await picture();
    const assistants = await picture(assistant);
    const clubs = await picture(other.manager, {
      start: `/clubs/${other.id}/announcement-pictures`,
      clubId: other.id,
    });
    const notice = await sent(line(mine));
    const plain = await sent("Utan bild.");
    for (const foreign of [assistants, clubs, mine, uuidv7()]) {
      refused(await create(line(foreign)));
      refused(await api(coach.id, "PATCH", plain, { body: line(foreign) }));
    }
    // Nothing was left of what was refused.
    expect(await rowOf(assistants)).toEqual({ announcement_id: null, unused: true });
    // Another leader changes the text, with its picture and one of their own.
    const both = `${line(mine)}\n\n${line(assistants)}`;
    expect((await api(assistant.id, "PATCH", notice, { body: both })).statusCode).toBe(204);
    const { pictures } = (await api(coach.id, "GET", notice)).json<AnnouncementDetail>();
    expect(pictures.map((p) => p.id).toSorted()).toEqual([mine, assistants].toSorted());
  });

  it("taken out of the text are let go, and come back with it", async () => {
    const [kept, dropped] = [await picture(), await picture()];
    const text = `${line(kept)}\n\n${line(dropped)}`;
    const notice = await sent(text);
    const own = notice.split("/").at(-1);
    expect(await rowOf(dropped)).toEqual({ announcement_id: own, unused: false });
    await api(coach.id, "PATCH", notice, { body: line(kept) });
    expect(await rowOf(kept)).toEqual({ announcement_id: own, unused: false });
    expect(await rowOf(dropped)).toEqual({ announcement_id: own, unused: true });
    const { pictures } = (await api(coach.id, "GET", notice)).json<AnnouncementDetail>();
    expect(pictures.map((p) => p.id)).toEqual([kept]);
    await api(coach.id, "PATCH", notice, { body: text });
    expect(await rowOf(dropped)).toEqual({ announcement_id: own, unused: false });
    // Something else is changed: the pictures are not touched.
    await api(coach.id, "PATCH", notice, { title: "Ny rubrik" });
    expect(await rowOf(kept)).toEqual({ announcement_id: own, unused: false });
  });

  it("go with the announcement, and the worker is told of their images", async () => {
    const id = await picture();
    const notice = await sent(line(id));
    expect((await api(coach.id, "DELETE", notice)).statusCode).toBe(204);
    expect(await rowOf(id)).toBeUndefined();
    const events = await admin(
      "SELECT type, club_id FROM outbox.events WHERE payload->>'pictureId' = $1 ORDER BY id",
      [id],
    );
    expect(events).toEqual([
      { type: "announcement.picture.uploaded", club_id: club.id },
      { type: "announcement.picture.deleted", club_id: club.id },
    ]);
  });

  it("are uploaded by those who may write, and finished by whoever began", async () => {
    const start = team("announcement-pictures");
    for (const person of [family.guardian, outsider])
      expect((await api(person.id, "POST", start, PNG)).statusCode).toBe(403);
    expect((await api(other.manager.id, "POST", start, PNG)).statusCode).toBe(404);
    expect(
      (await api(coach.id, "POST", start, { contentType: "image/gif", size: 10 })).statusCode,
    ).toBe(400);
    const { pictureId } = (await api(coach.id, "POST", start, PNG)).json<PictureUploadStarted>();
    const done = `/clubs/${club.id}/announcement-pictures/${pictureId}/uploaded`;
    for (const person of [assistant, other.manager])
      expect((await api(person.id, "POST", done)).statusCode).toBe(404);
    // Not uploaded yet: no text can have it.
    refused(await create(line(pictureId)));
    expect((await api(coach.id, "POST", done)).statusCode).toBe(204);
  });

  it("are at most ten in a text and sixty a day", async () => {
    const many = Array.from({ length: 11 }, () => line(uuidv7())).join("\n\n");
    const res = await create(many);
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain("too_many_pictures");
    await admin(
      `INSERT INTO announcement_pictures (club_id, uploaded_by_person_id, content_type, size)
       SELECT $1, $2, 'image/png', 1 FROM generate_series(1, $3::int)`,
      [club.id, assistant.id, ANNOUNCEMENT_PICTURES_PER_DAY],
    );
    const more = await api(assistant.id, "POST", team("announcement-pictures"), PNG);
    expect(more.statusCode).toBe(429);
    expect(more.body).toContain("picture_upload_limit");
  });
});
