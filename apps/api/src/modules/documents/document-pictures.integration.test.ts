// SPDX-License-Identifier: AGPL-3.0-only
// Pictures in governing documents and minutes (P3.28 part C, ADR 0088)
// through the API: whoever reads the text gets their links with it and nobody
// else does; a text has its own pictures or its writer's new ones, and the
// minutes their meeting's; an adopted version keeps what it shows.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type Agenda,
  DOCUMENT_PICTURES_MAX,
  type GoverningDocument,
  type GoverningVersionText,
  type PictureUploadStarted,
  uuidv7,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import { DOCUMENT_PICTURES_PER_DAY } from "./document-pictures.service.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let club: BuiltClub;
let other: BuiltClub;
let secretary: BuiltPerson;
let second: BuiltPerson;
let boardMember: BuiltPerson;
let member: BuiltPerson;
let otherSecretary: BuiltPerson;
let boardId: string;
let meetingId: string;
/** The whole club's documents, and the board's own. */
let clubSeries: string;
let boardSeries: string;

async function api(
  personId: string,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: true })}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
const admin = async <T extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<T>("admin", text, values)).rows;

const PNG = { contentType: "image/png", size: 1000 };
const line = (id: string, alt = "Kartan") => `![${alt}](picture:${id})`;
const today = () => new Date().toISOString().slice(0, 10);
const pictures = (clubId = club.id) => `/clubs/${clubId}/document-pictures`;

/** A picture of this person's as the worker leaves it. */
async function picture(
  person = secretary,
  { start = pictures(), clubId = club.id, ready = true } = {},
): Promise<string> {
  const res = await api(person.id, "POST", start, PNG);
  expect(res.statusCode, res.body).toBe(201);
  const { pictureId, uploadUrl } = res.json<PictureUploadStarted>();
  expect(uploadUrl).toContain(`uploads/document-pictures/${pictureId}`);
  const done = `${pictures(clubId)}/${pictureId}/uploaded`;
  expect((await api(person.id, "POST", done)).statusCode).toBe(204);
  if (ready)
    await admin(
      "UPDATE document_pictures SET status = 'ready', width = 800, height = 600 WHERE id = $1",
      [pictureId],
    );
  return pictureId;
}
const create = (body: string, { seriesId = clubSeries, person = secretary } = {}) =>
  api(person.id, "POST", `/clubs/${club.id}/governing-documents`, {
    seriesId,
    name: "Policy",
    body,
  });
async function created(body: string, more: Parameters<typeof create>[1] = {}) {
  const res = await create(body, more);
  expect(res.statusCode, res.body).toBe(201);
  const { id, versionId } = res.json<{ id: string; versionId: string }>();
  return { id, versionId, url: `/clubs/${club.id}/governing-documents/${id}` };
}
async function adopt(url: string, versionId: string) {
  const res = await api(secretary.id, "POST", `${url}/adopt`, { versionId, adoptedOn: today() });
  expect(res.statusCode, res.body).toBe(204);
}
const read = async (person: BuiltPerson, url: string) =>
  (await api(person.id, "GET", url)).json<GoverningDocument>();
const agenda = (items: unknown[], person = secretary) =>
  api(person.id, "PUT", `/activities/${meetingId}/agenda`, { items });
const unused = async (id: string) =>
  (
    await admin<{ unused: boolean }>(
      "SELECT unused_since IS NOT NULL AS unused FROM document_pictures WHERE id = $1",
      [id],
    )
  )[0]?.unused;
const refused = (res: { statusCode: number; body: string }) => {
  expect(res.statusCode, res.body).toBe(400);
  expect(res.body).toContain("document_picture_unknown");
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
  await subscribeToFeatures(t, [club.id, other.id], ["documents"]);
  [secretary, second, boardMember, member, otherSecretary] = [
    await buildPerson(s),
    await buildPerson(s),
    await buildPerson(s),
    await buildPerson(s),
    await buildPerson(s),
  ];
  for (const p of [secretary, second, boardMember, member])
    await s.memberships.addMember(club.ctx, p.id);
  await s.memberships.addMember(other.ctx, otherSecretary.id);
  await s.roles.assignRole(club.ctx, secretary.id, "secretary");
  await s.roles.assignRole(club.ctx, second.id, "secretary");
  await s.roles.assignRole(other.ctx, otherSecretary.id, "secretary");
  boardId = (await s.groups.createGroup(club.ctx, { name: "Styrelsen", kind: "board" })).id;
  await s.memberships.addToGroup(club.ctx, boardId, secretary.id, "head_coach");
  await s.memberships.addToGroup(club.ctx, boardId, second.id, "assistant_coach");
  await s.memberships.addToGroup(club.ctx, boardId, boardMember.id, "member");
  meetingId = (
    await s.activities.createActivity(club.ctx, boardId, {
      kind: "meeting",
      title: "Styrelsemöte 3",
      startsAt: `${today()}T07:00:00Z`,
      endsAt: `${today()}T09:00:00Z`,
    })
  ).activity.id;
  const ctx = { ...club.ctx, personId: secretary.id };
  clubSeries = await s.governing.createSeries(ctx, { name: "Policyer", seriesKind: "policies" });
  boardSeries = await s.governing.createSeries(ctx, {
    name: "Styrelseprotokoll",
    seriesKind: "board_minutes",
    groupId: boardId,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

describe("pictures in governing documents", () => {
  it("come with the text to whoever reads it, and to nobody else", async () => {
    const id = await picture();
    const doc = await created(`# Klubbhuset\n\n${line(id)}`);
    const shown = (await read(secretary, doc.url)).draft!;
    expect(shown.pictures).toMatchObject([{ id, status: "ready", width: 800, height: 600 }]);
    expect(shown.pictures[0]!.images!.large).toContain(`document-pictures/${id}/1600.webp`);
    // A draft is for those who manage it, and the other club's address knows none.
    for (const [who, url] of [
      [member, doc.url],
      [otherSecretary, doc.url],
      [otherSecretary, doc.url.replace(club.id, other.id)],
    ] as const) {
      const res = await api(who.id, "GET", url);
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toMatch(/document-pictures|X-Amz/);
    }
    await adopt(doc.url, doc.versionId);
    expect((await read(member, doc.url)).current!.pictures).toMatchObject([{ id }]);
    const version = (
      await api(member.id, "GET", `${doc.url}/versions/${doc.versionId}`)
    ).json<GoverningVersionText>();
    expect(version.pictures).toMatchObject([{ id, status: "ready" }]);
  });

  it("in the board's own are for the board", async () => {
    const id = await picture();
    const doc = await created(line(id), { seriesId: boardSeries });
    await adopt(doc.url, doc.versionId);
    expect((await read(boardMember, doc.url)).current!.pictures).toMatchObject([{ id }]);
    const res = await api(member.id, "GET", doc.url);
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toMatch(/document-pictures|X-Amz/);
  });

  it("have no links before they are checked", async () => {
    const doc = await created(line(await picture(secretary, { ready: false })));
    expect((await read(secretary, doc.url)).draft!.pictures).toMatchObject([
      { status: "processing", images: null },
    ]);
  });

  it("are the document's own or its writer's new ones, and every other gets one answer", async () => {
    const mine = await picture();
    const seconds = await picture(second);
    const clubs = await picture(otherSecretary, { start: pictures(other.id), clubId: other.id });
    const doc = await created(line(mine));
    const plain = await created("Utan bild.");
    const answers = new Set<string>();
    for (const foreign of [seconds, clubs, mine, uuidv7()]) {
      const made = await create(line(foreign));
      refused(made);
      answers.add(made.body.replace(/"(instance|requestId|traceId)":"[^"]*",?/g, ""));
      refused(await api(secretary.id, "PATCH", plain.url, { body: line(foreign) }));
      refused(await agenda([{ title: "Ekonomi", minutes: line(foreign) }]));
    }
    expect(answers.size).toBe(1);
    expect((await read(secretary, plain.url)).draft!.body).toBe("Utan bild.");
    // Another secretary changes the text, with its picture and one of their own.
    const both = `${line(mine)}\n\n${line(seconds)}`;
    expect((await api(second.id, "PATCH", doc.url, { body: both })).statusCode).toBe(200);
    const shown = (await read(secretary, doc.url)).draft!;
    expect(shown.body).toBe(both);
    expect(shown.pictures.map((p) => p.id).toSorted()).toEqual([mine, seconds].toSorted());
  });

  it("are kept for as long as a version with them is, and let go with the last draft", async () => {
    const [first, later] = [await picture(), await picture()];
    const doc = await created(line(first));
    await adopt(doc.url, doc.versionId);
    // The next version has another: the adopted one still shows its own.
    await api(secretary.id, "PATCH", doc.url, { body: line(later) });
    expect([await unused(first), await unused(later)]).toEqual([false, false]);
    expect((await read(secretary, doc.url)).current!.pictures).toMatchObject([{ id: first }]);
    await api(secretary.id, "PATCH", doc.url, { body: "Utan." });
    expect([await unused(first), await unused(later)]).toEqual([false, true]);
    await api(secretary.id, "PATCH", doc.url, { body: line(later) });
    expect(await unused(later)).toBe(false);
    // A draft that is deleted lets its go.
    const gone = await picture();
    const draft = await created(line(gone));
    expect((await api(secretary.id, "DELETE", draft.url)).statusCode).toBe(204);
    expect(await unused(gone)).toBe(true);
  });

  it("are uploaded by those who may write, and finished by whoever began", async () => {
    for (const person of [member, boardMember])
      expect((await api(person.id, "POST", pictures(), PNG)).statusCode).toBe(403);
    expect((await api(otherSecretary.id, "POST", pictures(), PNG)).statusCode).toBe(404);
    const gif = { contentType: "image/gif", size: 10 };
    expect((await api(secretary.id, "POST", pictures(), gif)).statusCode).toBe(400);
    const { pictureId } = (
      await api(secretary.id, "POST", pictures(), PNG)
    ).json<PictureUploadStarted>();
    for (const person of [second, otherSecretary])
      expect((await api(person.id, "POST", `${pictures()}/${pictureId}/uploaded`)).statusCode).toBe(
        404,
      );
    // Not uploaded yet: no text can have it.
    refused(await create(line(pictureId)));
  });

  it("are at most thirty in a text and sixty a day", async () => {
    const many = Array.from({ length: DOCUMENT_PICTURES_MAX + 1 }, () => line(uuidv7()));
    const res = await create(many.join("\n\n"));
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain("too_many_pictures");
    // In one item each: the meeting has too many.
    const items = many.map((minutes, n) => ({ title: `Punkt ${n + 1}`, minutes }));
    const full = await agenda(items);
    expect(full.statusCode).toBe(400);
    expect(full.body).toContain("agenda_pictures_full");
    await admin(
      `INSERT INTO document_pictures (club_id, uploaded_by_person_id, content_type, size)
       SELECT $1, $2, 'image/png', 1 FROM generate_series(1, $3::int)`,
      [other.id, otherSecretary.id, DOCUMENT_PICTURES_PER_DAY],
    );
    const more = await api(otherSecretary.id, "POST", pictures(other.id), PNG);
    expect(more.statusCode).toBe(429);
    expect(more.body).toContain("picture_upload_limit");
  });
});

describe("pictures in minutes", () => {
  it("are in the agenda for whoever reads it, and in the document it becomes", async () => {
    const start = `/activities/${meetingId}/agenda/pictures`;
    for (const [person, status] of [
      [boardMember, 403],
      [member, 404],
      [otherSecretary, 404],
    ] as const)
      expect((await api(person.id, "POST", start, PNG)).statusCode).toBe(status);
    // By one of the meeting's leaders; the other puts the minutes together.
    const id = await picture(second, { start });
    const saved = await agenda([{ title: "Ekonomi", minutes: `Så här:\n\n${line(id)}` }], second);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json<Agenda>().pictures).toMatchObject([{ id, status: "ready" }]);
    const forBoard = await api(boardMember.id, "GET", `/activities/${meetingId}/agenda`);
    expect(forBoard.json<Agenda>().pictures[0]!.images!.small).toContain(id);
    const outside = await api(member.id, "GET", `/activities/${meetingId}/agenda`);
    expect(outside.body).not.toMatch(/document-pictures|X-Amz/);

    const made = await api(secretary.id, "POST", `/activities/${meetingId}/minutes`, {
      seriesId: boardSeries,
    });
    expect(made.statusCode, made.body).toBe(201);
    const { documentId, versionId } = made.json<{ documentId: string; versionId: string }>();
    const url = `/clubs/${club.id}/governing-documents/${documentId}`;
    expect((await read(secretary, url)).draft).toMatchObject({
      pictures: [{ id, status: "ready" }],
    });
    await adopt(url, versionId);

    // The item loses it: the adopted minutes keep it.
    const item = saved.json<Agenda>().items[0]!;
    await agenda([{ id: item.id, title: item.title, minutes: "Utan bild." }]);
    expect(await unused(id)).toBe(false);
    expect((await read(boardMember, url)).current!.pictures).toMatchObject([{ id }]);
    // And the meeting, which had it, can have it again.
    const again = await agenda([{ id: item.id, title: item.title, minutes: line(id) }]);
    expect(again.statusCode, again.body).toBe(200);
  });

  it("go with their item when no text has them", async () => {
    const id = await picture();
    const saved = await agenda([{ title: "Bilden", minutes: line(id) }]);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(await unused(id)).toBe(false);
    await agenda([{ title: "Ny punkt" }]);
    expect(await unused(id)).toBe(true);
  });
});

describe("the signed document", () => {
  it("is asked for by whoever may read the version's text, adopted or a draft", async () => {
    const doc = await created("Text.");
    const page = `/clubs/${club.id}/documents/${doc.id}/versions/${doc.versionId}/signature-page`;
    expect((await api(member.id, "GET", page)).statusCode).toBe(404);
    // Not made yet, for those who may.
    expect((await api(secretary.id, "GET", page)).statusCode).toBe(409);
  });
});
