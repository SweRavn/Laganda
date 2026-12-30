// SPDX-License-Identifier: AGPL-3.0-only
// Naming people with "@" in a chat (P3.44) through the API: what is shown,
// who may be named, old apps, edits, protected identity, erasure, merging,
// and the reported message.

import { sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type ChatList,
  type ChatMessage,
  type ChatMessagePage,
  type ChatMessageVersions,
  type ChatPage,
  uuidv7,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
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

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;

type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";

async function api(
  personId: string,
  method: Method,
  url: string,
  options: { body?: unknown; language?: string } = {},
) {
  const headers: Record<string, string> = {
    authorization: `Bearer ${await devToken(personId)}`,
  };
  if (options.language) headers["accept-language"] = options.language;
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers,
      ...(options.body !== undefined ? { payload: options.body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
const detail = (res: { json: <T>() => T }) => res.json<{ detail?: string }>().detail;

let club: BuiltClub;
let groupId: string;
let chatId: string;
/** Two of the same name. */
let anna: BuiltPerson;
let namesake: BuiltPerson;
let coach: BuiltPerson;
let klas: BuiltPerson;
let kid: BuiltFamily;
let outsider: BuiltPerson;

const base = () => `/clubs/${club.id}`;
const messages = (id = chatId) => `${base()}/chats/${id}/messages`;
const join = async (person: BuiltPerson, role: "head_coach" | "member" = "member") => {
  await s.memberships.addMember(club.ctx, person.id);
  await s.memberships.addToGroup(club.ctx, groupId, person.id, role);
};
/** Brings the channel's members up to date with the group's, as the worker does. */
const sync = () =>
  t.db.withTenant(club.ctx, (tx) => tx.execute(sql`SELECT app.chat_sync_group(${groupId}::uuid)`));
/** Places of the names in a text, in order: `[Anna Berg|id]`. */
function written(text: string) {
  const mentions: { personId: string; start: number; length: number }[] = [];
  let body = "";
  let from = 0;
  for (const m of text.matchAll(/\[([^|]+)\|([^\]]+)\]/g)) {
    body += text.slice(from, m.index);
    mentions.push({ personId: m[2]!, start: body.length, length: m[1]!.length + 1 });
    body += `@${m[1]!}`;
    from = m.index + m[0].length;
  }
  return { body: body + text.slice(from), mentions };
}
const send = (from: string, text: string, extra: object = {}) =>
  api(from, "POST", messages(), { body: { ...written(text), ...extra } });
const read = async (as: string, id: string, language?: string) =>
  (await api(as, "GET", messages(), language ? { language } : {}))
    .json<ChatMessagePage>()
    .items.find((m) => m.id === id)!;
const eventsOf = async (type: string, messageId: string) =>
  (
    await t.query<{ payload: { mentionIds?: string[] } }>(
      "admin",
      "SELECT payload FROM outbox.events WHERE type = $1 AND payload->>'messageId' = $2",
      [type, messageId],
    )
  ).rows;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
  club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["chat"]);
  groupId = (await s.groups.createGroup(club.ctx, { name: "F2015", kind: "team" })).id;
  coach = await buildPerson(s, { givenName: "Cilla", familyName: "Coach" });
  anna = await buildPerson(s, { givenName: "Anna", familyName: "Berg" });
  namesake = await buildPerson(s, { givenName: "Anna", familyName: "Berg" });
  klas = await buildPerson(s, { givenName: "Klas", familyName: "Ek" });
  outsider = await buildPerson(s, { givenName: "Olle", familyName: "Ute" });
  await join(coach, "head_coach");
  for (const p of [anna, namesake, klas]) await join(p);
  await s.memberships.addMember(club.ctx, outsider.id);
  kid = await buildFamily(s, { club, childBirthDate: "2015-04-01" });
  await s.memberships.addToGroup(club.ctx, groupId, kid.child.id, "member");
  const list = (await api(coach.id, "GET", `${base()}/groups/${groupId}/chats`)).json<ChatList>();
  chatId = list.items[0]!.id;
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

describe("naming people in a chat (P3.44)", () => {
  it("shows the names in the text, with who is where; two of the same name are two people", async () => {
    const res = await send(
      coach.id,
      `[Anna Berg|${anna.id}] och [Anna Berg|${namesake.id}]s boll, fråga klas@ek.se`,
    );
    expect(res.statusCode).toBe(201);
    const m = await read(klas.id, res.json<ChatMessage>().id);
    expect(m.body).toBe("@Anna Berg och @Anna Bergs boll, fråga klas@ek.se");
    expect(m.mentions?.map((x) => [x.personId, m.body.slice(x.start, x.start + x.length)])).toEqual(
      [
        [anna.id, "@Anna Berg"],
        [namesake.id, "@Anna Berg"],
      ],
    );
    // Kept as IDs, never as names.
    const { rows } = await t.query<{ body: string }>(
      "admin",
      "SELECT body FROM chat_messages WHERE id = $1",
      [m.id],
    );
    expect(rows[0]!.body).toMatch(/^@\{[0-9a-f-]{36}\} och @\{[0-9a-f-]{36}\}s boll/);
  });

  it("is a name in replies and in the lists too, and nothing extra where nobody is named", async () => {
    const first = (await send(coach.id, `Hej [Klas Ek|${klas.id}]`)).json<ChatMessage>();
    const reply = await send(klas.id, "Hej!", { replyToId: first.id });
    expect(reply.json<ChatMessage>().replyTo?.excerpt).toBe("Hej @Klas Ek");
    expect(reply.json<ChatMessage>()).not.toHaveProperty("mentions");
    await send(coach.id, `Tack [Klas Ek|${klas.id}]`);
    const list = (await api(anna.id, "GET", `/me/chats`)).json<ChatPage>();
    expect(list.items.find((c) => c.id === chatId)?.lastMessage?.excerpt).toBe("Tack @Klas Ek");
  });

  it("refuses those outside the chat or the club, and places that are not in the text", async () => {
    const stranger = await buildClub(s);
    for (const id of [outsider.id, stranger.manager.id, uuidv7()]) {
      const res = await send(coach.id, `Hej [Olle Ute|${id}]`);
      expect(res.statusCode).toBe(403);
      expect(detail(res)).toBe("chat_name_not_in_chat");
    }
    const res = await api(coach.id, "POST", messages(), {
      body: { body: "@Klas", mentions: [{ personId: klas.id, start: 0, length: 9 }] },
    });
    expect(detail(res)).toBe("invalid_input");
  });

  it("sends what was written offline to somebody who has left since, as a plain word", async () => {
    const gone = await buildPerson(s, { givenName: "Gun", familyName: "Gick" });
    await join(gone);
    await sync();
    expect((await send(coach.id, `Hej [Gun Gick|${gone.id}]`)).statusCode).toBe(201);
    await t.query(
      "admin",
      "UPDATE chat_members SET status = 'left', left_at = now() WHERE chat_id = $1 AND person_id = $2",
      [chatId, gone.id],
    );
    const res = await send(coach.id, `Hej [Gun Gick|${gone.id}] igen`);
    expect(res.statusCode).toBe(201);
    expect(res.json<ChatMessage>()).toMatchObject({ body: "Hej @Gun Gick igen" });
    expect(res.json<ChatMessage>()).not.toHaveProperty("mentions");
  });

  it("the same message twice names once", async () => {
    const id = uuidv7();
    for (let i = 0; i < 2; i++) {
      expect((await send(coach.id, `[Klas Ek|${klas.id}]`, { id })).statusCode).toBe(201);
    }
    const { rows } = await t.query(
      "admin",
      "SELECT id FROM chat_message_mentions WHERE message_id = $1",
      [id],
    );
    expect(rows).toHaveLength(1);
    expect(await eventsOf("chat.message.created", id)).toHaveLength(1);
  });

  it("an edit tells only those not named before, keeps earlier texts readable, also from an old app", async () => {
    const id = (await send(coach.id, `[Klas Ek|${klas.id}] kör`)).json<ChatMessage>().id;
    const edit = (body: object) => api(coach.id, "PATCH", `${messages()}/${id}`, { body });
    // An app that knows nothing of names: the name is still a name.
    const old = (await edit({ body: "@Klas Ek kör bilen" })).json<ChatMessage>();
    expect(old.mentions).toMatchObject([{ personId: klas.id, start: 0, length: 8 }]);
    expect(await eventsOf("chat.message.named", id)).toHaveLength(0);
    await edit(written(`[Klas Ek|${klas.id}] och [Anna Berg|${anna.id}] kör`));
    const [event] = await eventsOf("chat.message.named", id);
    expect(event!.payload.mentionIds).toHaveLength(1);
    // Taken away and put back: the same naming, nobody is told again.
    await edit({ body: "Ingen kör" });
    await edit(written(`[Klas Ek|${klas.id}] kör ändå`));
    expect(await eventsOf("chat.message.named", id)).toHaveLength(1);
    const versions = (
      await api(anna.id, "GET", `${messages()}/${id}/versions`)
    ).json<ChatMessageVersions>();
    expect(versions.items.map((v) => v.body)).toEqual([
      "@Klas Ek kör",
      "@Klas Ek kör bilen",
      "@Klas Ek och @Anna Berg kör",
      "Ingen kör",
    ]);
  });

  it("whoever the reader may not see is 'someone' in their language, and cannot be named", async () => {
    const hidden = await buildPerson(s, { givenName: "Hemlig", familyName: "Hansson" });
    await join(hidden);
    await sync();
    const id = (await send(coach.id, `Hej [Hemlig Hansson|${hidden.id}]!`)).json<ChatMessage>().id;
    await t.query("admin", "UPDATE people SET protected_identity = true WHERE id = $1", [
      hidden.id,
    ]);
    const m = await read(klas.id, id, "sv");
    expect(m.body).toBe("Hej någon!");
    expect(m.mentions).toMatchObject([{ personId: null, start: 4, length: 5 }]);
    expect((await read(klas.id, id, "en")).body).toBe("Hej someone!");
    const res = await send(klas.id, `Hej [Hemlig Hansson|${hidden.id}]!`);
    expect(detail(res)).toBe("chat_name_not_in_chat");
    expect(res.body).not.toContain(hidden.id);
  });

  it("an erased person is no longer named", async () => {
    const twin = await buildPerson(s, { givenName: "Tova", familyName: "Tvilling" });
    await join(twin);
    await sync();
    const id = (await send(coach.id, `Hej [Tova Tvilling|${twin.id}]`)).json<ChatMessage>().id;
    const { rows } = await t.query<{ found: boolean }>(
      "retention",
      "SELECT privacy.erase_person_chat_mentions($1) AS found",
      [twin.id],
    );
    expect(rows[0]!.found).toBe(true);
    const m = await read(klas.id, id, "sv");
    expect(m).toMatchObject({ body: "Hej någon", mentions: [{ personId: null }] });
    // The writer can still edit around it.
    const edited = await api(coach.id, "PATCH", `${messages()}/${id}`, {
      body: { body: "Hallå någon", mentions: [{ id: m.mentions![0]!.id, start: 6, length: 5 }] },
      language: "sv",
    });
    expect(edited.statusCode).toBe(400);
    const again = await api(coach.id, "PATCH", `${messages()}/${id}`, {
      body: { body: "Hallå @någon", mentions: [{ id: m.mentions![0]!.id, start: 6, length: 6 }] },
      language: "sv",
    });
    expect(again.json<ChatMessage>().body).toBe("Hallå någon");
    // The whole erasure, through its own function.
    const named = (await send(coach.id, `Hej [Tova Tvilling|${twin.id}] igen`)).json<ChatMessage>();
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [twin.id]);
    expect((await read(klas.id, named.id, "sv")).body).toBe("Hej någon igen");
  });

  it("goes with the message", async () => {
    const id = (await send(coach.id, `Hej [Klas Ek|${klas.id}]`)).json<ChatMessage>().id;
    await t.query(
      "admin",
      "UPDATE chat_members SET last_read_message_id = NULL WHERE last_read_message_id = $1",
      [id],
    );
    await t.query("admin", "DELETE FROM chat_messages WHERE id = $1", [id]);
    const { rows } = await t.query(
      "admin",
      "SELECT 1 FROM chat_message_mentions WHERE message_id = $1",
      [id],
    );
    expect(rows).toEqual([]);
  });
});

describe("a section's channel, where some see only how many it reaches (P3.20)", () => {
  it("does not say whether somebody the writer does not see is in it", async () => {
    // The rule of the list of members, asked as the service asks it.
    await t.query(
      "admin",
      "UPDATE chat_members SET reason = 'group_tree' WHERE chat_id = $1 AND person_id = $2",
      [chatId, klas.id],
    );
    const asked = await t.db.withTenant(
      { actorKind: "person", personId: anna.id, clubId: club.id },
      async (tx) =>
        (
          await tx.execute<{ person_id: string; hidden: boolean }>(sql`
            SELECT person_id, hidden FROM app.chat_people_to_name(${chatId}::uuid,
              ARRAY[${klas.id}, ${coach.id}]::uuid[], ARRAY[]::uuid[])`)
        ).rows,
    );
    expect(new Map(asked.map((r) => [r.person_id, r.hidden]))).toEqual(
      new Map([
        [klas.id, true],
        [coach.id, false],
      ]),
    );
    await t.query(
      "admin",
      "UPDATE chat_members SET reason = 'group' WHERE chat_id = $1 AND person_id = $2",
      [chatId, klas.id],
    );
  });
});

describe("a merge of duplicates", () => {
  it("moves the name to the person who is kept", async () => {
    const parent = { actorKind: "person", personId: kid.guardian.id } as const;
    const child = { givenName: "Dubbel", familyName: "Gång", birthDate: "2015-04-02" };
    const { child: kept } = await s.guardianships.addChild(parent, child);
    const { child: twin } = await s.guardianships.addChild(parent, child);
    await s.memberships.addMember(club.ctx, kept.id);
    await s.memberships.addMember(club.ctx, twin.id);
    await s.memberships.addToGroup(club.ctx, groupId, twin.id, "member");
    await sync();
    const res = await send(coach.id, `Hej [Dubbel Gång|${twin.id}]`);
    expect(res.statusCode).toBe(201);
    const id = res.json<ChatMessage>().id;
    await s.merge.merge(parent, kept.id, twin.id);
    const { rows } = await t.query<{ person_id: string }>(
      "admin",
      "SELECT person_id FROM chat_message_mentions WHERE message_id = $1",
      [id],
    );
    expect(rows[0]!.person_id).toBe(kept.id);
    expect((await read(coach.id, id)).mentions).toMatchObject([{ personId: kept.id }]);
  });
});
