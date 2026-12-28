// SPDX-License-Identifier: AGPL-3.0-only
// Posts inside the club (P3.29 part B, ADR 0094) through the API: who reads a
// post of each reach and who does not, also when somebody changes team or
// leaves; that nothing with a narrower reach comes out on the public page;
// and who may narrow, widen and report one. What the worker decides has its
// own tests; here its results are written as it leaves them.

import { sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import {
  type ClubPostList,
  type GroupPostList,
  type GroupPostsNew,
  type Post,
  type PostList,
  type PublicAppearanceList,
  publicPictureKey,
  type PublicPostList,
  type ReadPost,
  uuidv7,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import { actor, buildClub, buildFamily, buildPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

loadEnvFiles();
const S3 = {
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_PUBLIC_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILES ?? "laganda-files",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
};
const config = objectStorageConfig(S3);
if (!config) throw new Error("S3_* must be set (pnpm dev:services)");
const storage = new ObjectStorage(config);

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...S3,
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";
type Who = { id: string };
const inject = (options: InjectOptions) => app.app.getHttpAdapter().getInstance().inject(options);
async function call(person: Who, method: Method, url: string, body?: unknown) {
  return inject({
    method,
    url: `/api/v1${url}`,
    headers: { authorization: `Bearer ${await devToken(person.id, { mfa: true })}` },
    ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
  });
}
async function ok<T>(...args: Parameters<typeof call>): Promise<T> {
  const res = await call(...args);
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json<T>();
}
async function refused(status: number, detail: string, ...args: Parameters<typeof call>) {
  const res = await call(...args);
  expect(res.statusCode, res.body).toBe(status);
  expect(res.body).toContain(detail);
}
const admin = async <T extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<T>("admin", text, values)).rows;

/**
 * A section with two teams, and a team beside it. In the first team a coach,
 * a player and a child with a guardian; without the public pages.
 */
async function setting() {
  const club = await buildClub(s);
  await admin("UPDATE people SET birth_date = '1975-05-05' WHERE id = $1", [club.manager.id]);
  const group = (name: string, parentGroupId?: string, kind: "team" | "section" = "team") =>
    s.groups.createGroup(club.ctx, { name, kind, ...(parentGroupId ? { parentGroupId } : {}) });
  const section = await group("Ungdom", undefined, "section");
  const team = await group("F9", section.id);
  const sister = await group("F10", section.id);
  const beside = await group("Senior");
  const join = async (groupId: string | null, fn: "member" | "head_coach" = "member") => {
    const person = await buildPerson(s, { familyName: `Hemlig${uuidv7().slice(-6)}` });
    await admin("UPDATE people SET birth_date = '1985-05-05' WHERE id = $1", [person.id]);
    await s.memberships.addMember(club.ctx, person.id);
    if (groupId) await s.memberships.addToGroup(club.ctx, groupId, person.id, fn);
    return person;
  };
  const child = async (groupId: string) => {
    const family = await buildFamily(s, { club, childBirthDate: "2017-04-01" });
    await s.memberships.addToGroup(club.ctx, groupId, family.child.id, "member");
    return family;
  };
  const people = {
    coach: await join(team.id, "head_coach"),
    player: await join(team.id),
    family: await child(team.id),
    sisterPlayer: await join(sister.id),
    sisterFamily: await child(sister.id),
    outside: await join(beside.id),
    leader: await join(section.id, "head_coach"),
  };
  return { club, section, team, sister, beside, join, child, ...people };
}
type Setting = Awaited<ReturnType<typeof setting>>;
type Reach = "group" | "section" | "club" | "public";

const BLOG = { kind: "blog", title: "Bussen till cupen", body: "Vi åker **åtta**." };
const write = (
  x: Setting,
  author: Who,
  body: Record<string, unknown>,
  id = uuidv7(),
): Promise<Post> =>
  ok<Post>(author, "PUT", `/groups/${x.team.id}/public-posts/${id}`, { ...BLOG, ...body });
/** As public_posts:check leaves a post that is for those it was written for. */
const checked = (postId: string) =>
  admin(
    `UPDATE public_posts SET status = 'published', waiting_reason = NULL,
       reach = coalesce(wanted_reach, reach), wanted_reach = NULL,
       section_group_id = CASE WHEN coalesce(wanted_reach, reach) = 'section'
         THEN coalesce(section_group_id, app.post_section(group_id)) END,
       slug = CASE WHEN coalesce(wanted_reach, reach) = 'public'
         THEN coalesce(slug, 'post-' || right(id::text, 12)) ELSE slug END,
       published_at = coalesce(published_at, now()) WHERE id = $1`,
    [postId],
  );
async function posted(x: Setting, reach: Reach, body: Record<string, unknown> = {}) {
  const { id } = await write(x, x.coach, { reach, ...body });
  await ok(x.coach, "POST", `/public-posts/${id}/submit`);
  await checked(id);
  return id;
}
const opens = async (who: Who, postId: string) =>
  (await call(who, "GET", `/posts/${postId}`)).statusCode;
const inGroup = async (x: Setting, who: Who) =>
  (await ok<GroupPostList>(who, "GET", `/groups/${x.team.id}/posts`)).items.map((p) => p.id);
const inClub = async (x: Setting, who: Who) =>
  (await ok<ClubPostList>(who, "GET", `/clubs/${x.club.id}/posts`)).items.map((p) => p.id);
/** Everywhere a reader meets a post: opened, in the club's list, and in the group's. */
async function reads(x: Setting, who: Who, postId: string): Promise<boolean> {
  const status = await opens(who, postId);
  expect((await inClub(x, who)).includes(postId)).toBe(status === 200);
  if (status !== 200) expect([403, 404]).toContain(status);
  return status === 200;
}
/** What the row-level security gives the person, without a policy or a filter. */
const rowsFor = (x: Setting, who: Who, postId: string) =>
  t.db.withTenant(
    actor(who.id, x.club.id),
    async (tx) =>
      (await tx.execute(sql`SELECT id FROM public.public_posts WHERE id = ${postId}::uuid`)).rows
        .length,
  );

async function picture(x: Setting, postId: string, answers: Record<string, unknown> = {}) {
  const id = uuidv7();
  const url = `/public-posts/${postId}/pictures/${id}`;
  await ok(x.coach, "PUT", url, {
    ...{ contentType: "image/jpeg", size: 1000, alt: "Laget jublar", recognisable: "nobody" },
    ...answers,
  });
  await ok(x.coach, "POST", `${url}/uploaded`);
  await admin(
    `UPDATE public_pictures SET status = 'ready', visibility = 'shown', held_reason = NULL,
       held_at = NULL, width = 1600, height = 800 WHERE id = $1`,
    [id],
  );
  await storage.putObject(publicPictureKey(id, 960), Buffer.from("webp"), "image/webp");
  return id;
}

/** The club's public page is on, and shows the first team's posts. */
async function withPublicPage(x: Setting): Promise<void> {
  await subscribeToFeatures(t, [x.club.id], ["public_pages"]);
  await ok(x.club.manager, "PATCH", `/clubs/${x.club.id}/public-site`, {
    groupItems: ["match_reports", "blog"],
    blocks: ["news", "groups"].map((key) => ({ key, shown: true })),
  });
  await ok(x.club.manager, "POST", `/clubs/${x.club.id}/public-site/on`, {
    withoutAssessment: { reason: "Test" },
  });
  await ok(x.coach, "PATCH", `/groups/${x.team.id}/public-page`, { items: ["blog"] });
}
const visit = (x: Setting, path: string) =>
  inject({ method: "GET", url: `/api/v1/public/clubs/${x.club.slug}${path}` });
/** What a change of reach sends along: the post and its pictures as `who` has them. */
async function asSeen(who: Who, id: string, reach: Reach) {
  const post = await ok<Post>(who, "GET", `/public-posts/${id}`);
  const pictures = post.pictures.flatMap((p) =>
    p.revision === null ? [] : [{ id: p.id, revision: p.revision }],
  );
  return { reach, revision: post.revision, pictures };
}
const move = async (who: Who, id: string, reach: Reach) =>
  ok<Post>(who, "PUT", `/posts/${id}/reach`, await asSeen(who, id, reach));
const slugOf = async (id: string) =>
  (await admin<{ slug: string | null }>("SELECT slug FROM public_posts WHERE id = $1", [id]))[0]!
    .slug;

describe("who reads a post", () => {
  it("of the group: those in it and their children's guardians, and nobody else", async () => {
    const x = await setting();
    const id = await posted(x, "group");
    for (const who of [x.coach, x.player, x.family.guardian]) {
      expect(await reads(x, who, id)).toBe(true);
      expect(await inGroup(x, who)).toEqual([id]);
      expect(await rowsFor(x, who, id)).toBe(1);
    }
    // Nor those with a say over the club: it is not for them.
    for (const who of [...[x.sisterPlayer, x.sisterFamily.guardian, x.outside, x.club.manager]]) {
      expect(await reads(x, who, id)).toBe(false);
      expect(await rowsFor(x, who, id)).toBe(0);
    }
    // A leader of the section leads its teams (P3.20): not a reader, but they
    // may open and change it, as its coach.
    expect(await inClub(x, x.leader)).toEqual([]);
    expect(await rowsFor(x, x.leader, id)).toBe(0);
    expect(await opens(x.leader, id)).toBe(200);
    for (const who of [x.outside, x.club.manager]) expect(await inGroup(x, who)).toEqual([]);
  });

  it("of the section: every group in it, not the ones beside it", async () => {
    const x = await setting();
    const id = await posted(x, "section");
    for (const who of [x.player, x.family.guardian, x.sisterPlayer, x.sisterFamily.guardian]) {
      expect(await reads(x, who, id)).toBe(true);
      expect(await rowsFor(x, who, id)).toBe(1);
    }
    expect(await reads(x, x.leader, id)).toBe(true);
    expect(await reads(x, x.outside, id)).toBe(false);
    expect(await rowsFor(x, x.outside, id)).toBe(0);
  });

  it("of the club: its members and guardians; another club gets 404", async () => {
    const x = await setting();
    const id = await posted(x, "club");
    for (const who of [x.player, x.sisterFamily.guardian, x.outside, x.club.manager]) {
      expect(await reads(x, who, id)).toBe(true);
    }
    const other = await buildClub(s);
    const stranger = await buildPerson(s);
    for (const who of [other.manager, stranger]) {
      expect(await opens(who, id)).toBe(404);
      expect((await call(who, "GET", `/clubs/${x.club.id}/posts`)).statusCode).toBe(404);
      expect((await call(who, "GET", `/groups/${x.team.id}/posts`)).statusCode).toBe(404);
      const report = await call(who, "POST", `/posts/${id}/reports`, { reason: "other" });
      expect(report.statusCode).toBe(404);
      expect(await rowsFor(x, who, id)).toBe(0);
    }
  });

  it("nobody but its writers before it is published", async () => {
    const x = await setting();
    const { id } = await write(x, x.coach, { reach: "club" });
    expect(await opens(x.player, id)).toBeGreaterThanOrEqual(403);
    expect(await inClub(x, x.player)).toEqual([]);
    expect((await ok<Post>(x.coach, "GET", `/public-posts/${id}`)).reach).toBe("club");
    expect(await opens(x.coach, id)).toBe(404);
  });

  it("follows who is in the group now: a change of team, leaving, and a child who left", async () => {
    const x = await setting();
    const [ours, sections] = [await posted(x, "group"), await posted(x, "section")];
    const all = await posted(x, "club");
    // To the other team of the section.
    await admin(
      "UPDATE group_memberships SET group_id = $1 WHERE group_id = $2 AND person_id = $3",
      [...[x.sister.id, x.team.id, x.player.id]],
    );
    expect(await reads(x, x.player, ours)).toBe(false);
    expect(await reads(x, x.player, sections)).toBe(true);
    // The child has left the team: the guardian reads the club's, not the team's.
    await admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [
      x.family.child.id,
    ]);
    for (const id of [ours, sections]) expect(await reads(x, x.family.guardian, id)).toBe(false);
    expect(await reads(x, x.family.guardian, all)).toBe(true);
    // Has left the club: nothing at all.
    await admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [
      x.player.id,
    ]);
    await admin(
      "UPDATE club_memberships SET valid_to = now(), status = 'left' WHERE person_id = $1",
      [x.player.id],
    );
    for (const id of [ours, sections, all]) {
      expect(await opens(x.player, id)).toBeGreaterThanOrEqual(403);
      expect(await rowsFor(x, x.player, id)).toBe(0);
    }
  });

  it("not through a guardianship that has ended or without the right to messages", async () => {
    const x = await setting();
    const id = await posted(x, "group");
    await admin(
      "UPDATE guardianships SET rights = array_remove(rights, 'receive_messages') WHERE ward_person_id = $1",
      [x.family.child.id],
    );
    expect(await opens(x.family.guardian, id)).toBeGreaterThanOrEqual(403);
  });

  it("the posts of an archived group are read by nobody there", async () => {
    const x = await setting();
    const id = await posted(x, "club");
    await admin("UPDATE groups SET archived_at = now() WHERE id = $1", [x.team.id]);
    expect(await inClub(x, x.outside)).toEqual([]);
    expect(await opens(x.outside, id)).toBeGreaterThanOrEqual(403);
  });

  it("with names only as the reader may see them", async () => {
    const x = await setting();
    const body = `Tack @{${x.player.id}} och @{${x.family.child.id}}!`;
    const id = await posted(x, "club", { body });
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.family.child.id]);
    const read = await ok<ReadPost>(x.outside, "GET", `/posts/${id}`);
    expect(read.mentions.map((p) => p.id)).not.toContain(x.family.child.id);
    expect(JSON.stringify(read)).not.toContain(x.family.child.familyName);
  });
});

describe("the public page", () => {
  it("never has a post, a picture or an address of a narrower reach", async () => {
    const x = await setting();
    await withPublicPage(x);
    const inner: { id: string; picture: string; slug: string }[] = [];
    for (const reach of ["group", "section", "club"] as const) {
      const { id } = await write(x, x.coach, { reach, title: `Hemligt ${reach}` });
      const pictureId = await picture(x, id);
      await ok(x.coach, "POST", `/public-posts/${id}/submit`);
      await checked(id);
      // Also when a row has an address by mistake.
      const slug = `hemligt-${id.slice(-12)}`;
      await admin("UPDATE public_posts SET slug = $2 WHERE id = $1", [id, slug]);
      inner.push({ id, picture: pictureId, slug });
    }
    const open = await write(x, x.coach, { title: "Öppet" });
    expect(open.reach).toBe("public");
    await admin(
      `UPDATE public_posts SET status = 'published', published_at = now(), slug = 'oppet'
       WHERE id = $1`,
      [open.id],
    );
    const list = (await visit(x, "/posts")).json<PublicPostList>();
    expect(list.items.map((p) => p.id)).toEqual([open.id]);
    for (const path of ["/site", "/groups", "/posts", `/posts?groupId=${x.team.id}`]) {
      const { body } = await visit(x, path);
      expect(body).not.toContain("emligt");
      for (const p of inner) expect(body).not.toContain(p.id);
    }
    for (const p of inner) {
      expect((await visit(x, `/posts/${p.slug}`)).statusCode).toBe(404);
      expect((await visit(x, `/media/${p.picture}/960`)).statusCode).toBe(404);
      const report = await inject({
        method: "POST",
        url: `/api/v1/public/clubs/${x.club.slug}/reports`,
        payload: { reason: "other", postSlug: p.slug },
      });
      expect(report.statusCode).toBeGreaterThanOrEqual(400);
    }
    // The functions themselves, also asked by somebody who reads the posts.
    const seen = await t.db.withTenant(actor(x.coach.id, x.club.id), async (tx) => {
      const rows = (
        await tx.execute(sql`
          SELECT * FROM app.public_posts(${x.club.id}::uuid, NULL, NULL, 50)`)
      ).rows;
      const pictures = (
        await tx.execute(sql`SELECT * FROM app.public_post_pictures(
          ${x.club.id}::uuid, ARRAY[${sql.join(
            inner.map((p) => sql`${p.id}::uuid`),
            sql`, `,
          )}])`)
      ).rows;
      return { rows, pictures };
    });
    expect(JSON.stringify(seen.rows)).not.toContain("emligt");
    expect(seen.pictures).toEqual([]);
  });

  it("a request that does not say a reach never moves a post there", async () => {
    const x = await setting();
    await subscribeToFeatures(t, [x.club.id], ["public_pages"]);
    const id = await posted(x, "group");
    const again = await write(x, x.coach, { title: "Nya tider" }, id);
    expect(again.reach).toBe("group");
    await refused(
      409,
      "post_reach_published",
      x.coach,
      "PUT",
      `/groups/${x.team.id}/public-posts/${id}`,
      {
        ...BLOG,
        reach: "public",
      },
    );
  });

  it("gets a post once it has been checked for everyone, and loses it at once", async () => {
    const x = await setting();
    await withPublicPage(x);
    const { id } = await write(x, x.coach, { reach: "group", title: "Cupen" });
    const pictureId = await picture(x, id);
    await ok(x.coach, "POST", `/public-posts/${id}/submit`);
    await checked(id);
    await admin("UPDATE public_pictures SET reviewed_at = now() WHERE id = $1", [pictureId]);
    const before = await ok<Post>(x.coach, "GET", `/public-posts/${id}`);
    expect(before.can.reaches).toEqual(["section", "club", "public"]);

    // Asked for: nobody else reads it yet, and an earlier look at the picture counts for nothing.
    expect(await move(x.coach, id, "public")).toMatchObject({
      ...{ reach: "group", wantedReach: "public", path: `/posts/${id}` },
    });
    expect((await visit(x, "/posts")).json<PublicPostList>().items).toEqual([]);
    expect(await reads(x, x.outside, id)).toBe(false);
    const [row] = await admin("SELECT reviewed_at FROM public_pictures WHERE id = $1", [pictureId]);
    expect(row!.reviewed_at).toBeNull();

    await checked(id);
    const slug = await slugOf(id);
    const page = [`/posts/${slug}`, `/media/${pictureId}/960`];
    for (const path of page) expect((await visit(x, path)).statusCode).toBe(200);
    expect(await reads(x, x.outside, id)).toBe(true);

    // In again: the same request takes it off the page, the list and the pictures.
    await admin("DELETE FROM outbox.events");
    expect(await move(x.coach, id, "section")).toMatchObject({
      ...{ reach: "section", wantedReach: null, path: `/posts/${id}` },
    });
    for (const path of page) expect((await visit(x, path)).statusCode).toBe(404);
    expect((await visit(x, "/posts")).json<PublicPostList>().items).toEqual([]);
    expect(await reads(x, x.outside, id)).toBe(false);
    expect(await reads(x, x.sisterPlayer, id)).toBe(true);
    // What the servers in front have kept goes with this event.
    const types = (await admin<{ type: string }>("SELECT type FROM outbox.events")).map(
      (e) => e.type,
    );
    expect(types).toContain("club.public_site.changed");
    const changes = await admin(
      "SELECT 1 FROM audit.events WHERE resource_id = $1 AND action = 'public_post.reach_changed'",
      [id],
    );
    expect(changes).toHaveLength(2);
  });

  it("has a post only from those who publish for everyone, where the team shows its posts", async () => {
    const x = await setting();
    await withPublicPage(x);
    await ok(x.coach, "PUT", `/groups/${x.team.id}/posts/settings`, { memberPosts: true });
    const { id } = await write(x, x.player, { reach: "club" });
    await ok(x.player, "POST", `/public-posts/${id}/submit`);
    await checked(id);
    const url = `/posts/${id}/reach`;
    // The writer, who publishes nothing alone; a reader; somebody of another club.
    const body = await asSeen(x.player, id, "public");
    expect((await ok<Post>(x.player, "GET", `/public-posts/${id}`)).can.reaches).toEqual([
      ...["group", "section"],
    ]);
    await refused(403, "not_allowed", x.player, "PUT", url, body);
    await refused(403, "", x.outside, "PUT", url, body);
    await refused(404, "", (await buildClub(s)).manager, "PUT", url, body);
    // What they have in front of them is not what is there now.
    await refused(409, "public_post_changed", x.coach, "PUT", url, { ...body, revision: 99 });
    // Not where the team has no posts on its page.
    await ok(x.coach, "PATCH", `/groups/${x.team.id}/public-page`, { items: [] });
    await refused(409, "public_item_not_allowed", x.coach, "PUT", url, body);
    const own = await ok<Post>(x.coach, "GET", `/public-posts/${id}`);
    expect(own.can.reaches).not.toContain("public");
    await ok(x.coach, "PATCH", `/groups/${x.team.id}/public-page`, { items: ["blog"] });
    expect((await move(x.coach, id, "public")).wantedReach).toBe("public");
    // The writer takes it in again, alone.
    await checked(id);
    expect((await move(x.player, id, "group")).reach).toBe("group");
  });

  it("never has what somebody young wrote for the club, unless they put it there", async () => {
    const x = await setting();
    await withPublicPage(x);
    const { id } = await write(x, x.coach, { reach: "club" });
    await ok(x.coach, "POST", `/public-posts/${id}/submit`);
    await checked(id);
    const draft = await write(x, x.coach, { reach: "group" });
    // As if the child had written both: by somebody under age, then of unknown age.
    for (const birth of ["2017-04-01", null]) {
      await admin("UPDATE people SET birth_date = $2 WHERE id = $1", [x.family.child.id, birth]);
      await admin("UPDATE public_posts SET author_person_id = $2 WHERE id = ANY ($1)", [
        [id, draft.id],
        x.family.child.id,
      ]);
      const seen = await ok<Post>(x.coach, "GET", `/public-posts/${id}`);
      expect(seen.can.reaches).toEqual(["group", "section"]);
      const body = await asSeen(x.coach, id, "public");
      await refused(403, "post_young_writer", x.coach, "PUT", `/posts/${id}/reach`, body);
      await refused(
        403,
        "post_young_writer",
        x.coach,
        "PUT",
        `/groups/${x.team.id}/public-posts/${draft.id}`,
        { ...BLOG, reach: "public" },
      );
    }
    // An adult's goes out as before.
    await admin("UPDATE public_posts SET author_person_id = $2 WHERE id = $1", [id, x.player.id]);
    expect((await move(x.coach, id, "public")).wantedReach).toBe("public");
  });

  it("needs the public pages to go out, and nothing to come in", async () => {
    const x = await setting();
    await withPublicPage(x);
    const id = await posted(x, "public");
    const inner = await posted(x, "club");
    const body = await asSeen(x.coach, inner, "public");
    // Without the addition; with billing off the installation's own flag decides.
    await admin("DELETE FROM billing.subscriptions WHERE club_id = $1", [x.club.id]);
    const without = await createTestApp({
      ...{ NODE_ENV: "development", DATABASE_URL: t.url("app"), DEV_AUTH: "true" },
      ...{ DEV_AUTH_KEY: TEST_DEV_AUTH_KEY, ...S3, ...NO_RATE_LIMITS },
      BILLING_ENABLED: "true",
    });
    try {
      const send = async (method: "GET" | "PUT", url: string, payload?: object) =>
        without.app
          .getHttpAdapter()
          .getInstance()
          .inject({
            ...{ method, url: `/api/v1${url}` },
            headers: { authorization: `Bearer ${await devToken(x.coach.id, { mfa: true })}` },
            ...(payload ? { payload } : {}),
          });
      const out = await send("PUT", `/posts/${inner}/reach`, body);
      expect(out.statusCode, out.body).toBe(402);
      expect(out.body).toContain("public_pages");
      const post = (await send("GET", `/public-posts/${inner}`)).json<Post>();
      expect(post.can.reaches).toEqual(["group", "section"]);
      const list = (await send("GET", `/groups/${x.team.id}/public-posts`)).json<PostList>();
      expect(list.reaches.map((r) => r.reach)).toEqual(["group", "section", "club"]);
      const now = (await send("GET", `/public-posts/${id}`)).json<Post>();
      const into = await send("PUT", `/posts/${id}/reach`, {
        ...{ reach: "group", revision: now.revision, pictures: [] },
      });
      expect(into.statusCode, into.body).toBe(200);
      expect(into.json<Post>().reach).toBe("group");
    } finally {
      await without.close();
    }
  });

  it("shares its posts with those in the club, by the page's own rule for pictures", async () => {
    const x = await setting();
    await withPublicPage(x);
    const { id } = await write(x, x.coach, { title: "Öppet" });
    const pictureId = await picture(x, id, {
      ...{ recognisable: "picked", personIds: [x.player.id] },
    });
    await ok(x.coach, "POST", `/public-posts/${id}/submit`);
    await checked(id);
    for (const who of [x.player, x.family.guardian, x.outside, x.club.manager]) {
      expect(await reads(x, who, id)).toBe(true);
      expect(await inGroup(x, who)).toEqual([id]);
    }
    expect(await opens((await buildClub(s)).manager, id)).toBe(404);
    const read = () => ok<ReadPost>(x.outside, "GET", `/posts/${id}`);
    // Whether or not the club asks its members for a consent: everyone sees it.
    await admin("UPDATE clubs SET consent_purposes = '{}' WHERE id = $1", [x.club.id]);
    expect(await read()).toMatchObject({ reach: "public", kind: "blog", pictures: [] });
    await admin(
      `INSERT INTO consents (club_id, person_id, purpose, text_version, given_by_person_id, source)
       VALUES ($1, $2, 'photo_publication', 'default:1', $2, 'self')`,
      [x.club.id, x.player.id],
    );
    expect((await read()).pictures.map((p) => p.id)).toEqual([pictureId]);
    // Reported inside, it is gone from the public page too.
    await admin("DELETE FROM outbox.events");
    await ok(x.outside, "POST", `/posts/${id}/reports`, { reason: "other", pictureId });
    expect((await visit(x, `/media/${pictureId}/960`)).statusCode).toBe(404);
    expect(
      await admin("SELECT 1 FROM outbox.events WHERE type = 'club.public_site.changed'"),
    ).toHaveLength(1);
    await admin("UPDATE groups SET archived_at = now() WHERE id = $1", [x.team.id]);
    expect(await inClub(x, x.outside)).toEqual([]);
    expect(await opens(x.outside, id)).toBeGreaterThanOrEqual(403);
  });

  it("takes the club's news in and out; a match report stays there", async () => {
    const x = await setting();
    await withPublicPage(x);
    const id = uuidv7();
    await ok(x.club.manager, "PUT", `/clubs/${x.club.id}/public-posts/${id}`, {
      ...{ title: "Årsmöte", body: "Välkomna.", reach: "club" },
    });
    await ok(x.club.manager, "POST", `/public-posts/${id}/submit`);
    await checked(id);
    const news = await ok<Post>(x.club.manager, "GET", `/public-posts/${id}`);
    expect(news.can.reaches).toEqual(["public"]);
    const group = await asSeen(x.club.manager, id, "group");
    await refused(403, "not_allowed", x.club.manager, "PUT", `/posts/${id}/reach`, group);
    expect((await move(x.club.manager, id, "public")).wantedReach).toBe("public");
    await checked(id);
    expect((await move(x.club.manager, id, "club")).reach).toBe("club");
    const report = await posted(x, "public");
    await admin("UPDATE public_posts SET kind = 'match_report' WHERE id = $1", [report]);
    const own = await ok<Post>(x.coach, "GET", `/public-posts/${report}`);
    expect(own.can.reaches).toEqual([]);
    const body = await asSeen(x.coach, report, "club");
    await refused(403, "not_allowed", x.coach, "PUT", `/posts/${report}/reach`, body);
  });
});

describe("writing and changing who reads", () => {
  it("the leaders write; the members when the group lets them", async () => {
    const x = await setting();
    const url = `/groups/${x.team.id}/public-posts/${uuidv7()}`;
    await refused(403, "not_allowed", x.player, "PUT", url, { ...BLOG, reach: "group" });
    const blog = () => ok<GroupPostList>(x.player, "GET", `/groups/${x.team.id}/posts`);
    expect(await blog()).toMatchObject({ canWrite: false, memberPosts: null });
    await refused(403, "", x.player, "PUT", `/groups/${x.team.id}/posts/settings`, {
      memberPosts: true,
    });
    await ok(x.coach, "PUT", `/groups/${x.team.id}/posts/settings`, { memberPosts: true });
    expect((await blog()).canWrite).toBe(true);
    // At once, also for more than the group, unless the club wants it read first.
    const list = await ok<PostList>(x.player, "GET", `/groups/${x.team.id}/public-posts`);
    expect(list.reaches).toEqual([
      { reach: "group", submit: "publish" },
      { reach: "section", submit: "publish" },
      { reach: "club", submit: "publish" },
    ]);
    // Somebody under age: for the group at once, for more an adult reads it.
    await admin("UPDATE people SET birth_date = now() - interval '15 years' WHERE id = $1", [
      x.player.id,
    ]);
    const young = await ok<PostList>(x.player, "GET", `/groups/${x.team.id}/public-posts`);
    expect(young.reaches.map((r) => r.submit)).toEqual(["publish", "approval", "approval"]);
    const mine = await write(x, x.player, { reach: "group" });
    expect(mine.can.submit).toBe("publish");
    // The guardian of a player is no member of the group.
    await refused(403, "", x.family.guardian, "PUT", url, { ...BLOG, reach: "group" });
  });

  it("the public page's switches decide only over the public page", async () => {
    const x = await setting();
    await subscribeToFeatures(t, [x.club.id], ["public_pages"]);
    const url = `/groups/${x.team.id}/public-posts/${uuidv7()}`;
    await refused(409, "public_item_not_allowed", x.coach, "PUT", url, {
      ...{ ...BLOG, reach: "public" },
    });
    await ok(x.coach, "PUT", url, { ...BLOG, reach: "section" });
  });

  it("where the club wants it, a leader of the section reads what is for the section first", async () => {
    const x = await setting();
    await ok(x.club.manager, "PATCH", `/clubs/${x.club.id}/settings`, { approveInsidePosts: true });
    const { reaches } = await ok<PostList>(x.coach, "GET", `/groups/${x.team.id}/public-posts`);
    expect(reaches).toEqual([
      { reach: "group", submit: "publish" },
      { reach: "section", submit: "approval" },
      { reach: "club", submit: "approval" },
    ]);
    const { id } = await write(x, x.coach, { reach: "section" });
    await ok(x.coach, "POST", `/public-posts/${id}/submit`);
    await admin(
      "UPDATE public_posts SET status = 'waiting', waiting_reason = 'needs_approval' WHERE id = $1",
      [id],
    );
    const seen = async (who: Who) => {
      const post = await ok<Post>(who, "GET", `/public-posts/${id}`);
      return { revision: post.revision, pictures: [], confirmedPictureIds: [] };
    };
    const body = await seen(x.leader);
    await refused(403, "", x.coach, "POST", `/public-posts/${id}/approve`, body);
    await refused(404, "", x.outside, "POST", `/public-posts/${id}/approve`, body);
    await ok(x.leader, "POST", `/public-posts/${id}/approve`, body);
  });

  it("fewer readers at once; more when it has been checked, and never past what one may", async () => {
    const x = await setting();
    const id = await posted(x, "club");
    const change = async (who: Who, reach: Reach) => {
      const post = await ok<Post>(who, "GET", `/public-posts/${id}`);
      return ok<Post>(who, "PUT", `/posts/${id}/reach`, {
        ...{ reach, revision: post.revision, pictures: [] },
      });
    };
    expect(await reads(x, x.outside, id)).toBe(true);
    expect((await change(x.coach, "group")).reach).toBe("group");
    expect(await reads(x, x.outside, id)).toBe(false);
    expect(await reads(x, x.sisterPlayer, id)).toBe(false);
    // Wider: the same people read it until the check has looked.
    expect(await change(x.coach, "section")).toMatchObject({
      reach: "group",
      wantedReach: "section",
    });
    expect(await reads(x, x.sisterPlayer, id)).toBe(false);
    await checked(id);
    expect(await reads(x, x.sisterPlayer, id)).toBe(true);
    // A reader changes nothing.
    const body = { reach: "group", revision: 1, pictures: [] };
    await refused(403, "", x.sisterPlayer, "PUT", `/posts/${id}/reach`, body);
  });

  it("a group without a section has no such choice", async () => {
    const x = await setting();
    const lone = await x.join(x.beside.id, "head_coach");
    const list = await ok<PostList>(lone, "GET", `/groups/${x.beside.id}/public-posts`);
    expect(list.reaches.map((r) => r.reach)).toEqual(["group", "club"]);
    const url = `/groups/${x.beside.id}/public-posts/${uuidv7()}`;
    const res = await call(lone, "PUT", url, { ...BLOG, reach: "section" });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
  });

  it("the club's news can be for the club only, and a match report never", async () => {
    const x = await setting();
    const news = { title: "Årsmöte", body: "Välkomna." };
    const id = uuidv7();
    const url = `/clubs/${x.club.id}/public-posts/${id}`;
    await ok(x.club.manager, "PUT", url, { ...news, reach: "club" });
    await ok(x.club.manager, "POST", `/public-posts/${id}/submit`);
    await checked(id);
    expect(await reads(x, x.outside, id)).toBe(true);
    await refused(400, "", x.club.manager, "PUT", `/clubs/${x.club.id}/public-posts/${uuidv7()}`, {
      ...news,
      reach: "group",
    });
    await refused(400, "", x.coach, "PUT", `/groups/${x.team.id}/public-posts/${uuidv7()}`, {
      ...{ ...BLOG, kind: "match_report", activityId: uuidv7(), reach: "group" },
    });
  });
});

describe("pictures", () => {
  it("come with links that end, only for those who read the post", async () => {
    const x = await setting();
    const { id } = await write(x, x.coach, { reach: "group" });
    const pictureId = await picture(x, id);
    await ok(x.coach, "POST", `/public-posts/${id}/submit`);
    await checked(id);
    const read = await ok<ReadPost>(x.player, "GET", `/posts/${id}`);
    expect(read.pictures.map((p) => p.id)).toEqual([pictureId]);
    const url = new URL(read.pictures[0]!.url);
    expect(Number(url.searchParams.get("X-Amz-Expires"))).toBeLessThanOrEqual(3600);
    expect((await fetch(url)).status).toBe(200);
    url.search = "";
    expect((await fetch(url)).status).toBeGreaterThanOrEqual(400);
  });

  it("for more than the group need everyone's yes, asked at every reading", async () => {
    const x = await setting();
    await admin("UPDATE clubs SET consent_purposes = ARRAY['photo_publication'] WHERE id = $1", [
      x.club.id,
    ]);
    const { id } = await write(x, x.coach, { reach: "club" });
    const pictureId = await picture(x, id, { recognisable: "picked", personIds: [x.player.id] });
    await ok(x.coach, "POST", `/public-posts/${id}/submit`);
    await checked(id);
    const shown = async () =>
      (await ok<ReadPost>(x.outside, "GET", `/posts/${id}`)).pictures.map((p) => p.id);
    expect(await shown()).toEqual([]);
    await admin(
      `INSERT INTO consents (club_id, person_id, purpose, text_version, given_by_person_id, source)
       VALUES ($1, $2, 'photo_publication', 'default:1', $2, 'self')`,
      [x.club.id, x.player.id],
    );
    expect(await shown()).toEqual([pictureId]);
    await admin("UPDATE consents SET revoked_at = now() WHERE person_id = $1", [x.player.id]);
    expect(await shown()).toEqual([]);
    // For the group itself it is shown without.
    await admin("UPDATE public_posts SET reach = 'group' WHERE id = $1", [id]);
    const read = await ok<ReadPost>(x.player, "GET", `/posts/${id}`);
    expect(read.pictures).toHaveLength(1);
  });

  it("never outside the group with somebody who has a protected identity", async () => {
    const x = await setting();
    await admin("UPDATE clubs SET consent_purposes = '{}' WHERE id = $1", [x.club.id]);
    const { id } = await write(x, x.coach, { reach: "section" });
    await picture(x, id, { recognisable: "picked", personIds: [x.player.id] });
    await ok(x.coach, "POST", `/public-posts/${id}/submit`);
    await checked(id);
    const shown = async () =>
      (await ok<ReadPost>(x.sisterPlayer, "GET", `/posts/${id}`)).pictures.length;
    expect(await shown()).toBe(1);
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.player.id]);
    expect(await shown()).toBe(0);
  });
});

describe("readers", () => {
  it("report a post without being named, and a picture is hidden", async () => {
    const x = await setting();
    const { id } = await write(x, x.coach, { reach: "group" });
    const pictureId = await picture(x, id);
    await ok(x.coach, "POST", `/public-posts/${id}/submit`);
    await checked(id);
    const receipt = await ok<{ hidden: boolean }>(x.player, "POST", `/posts/${id}/reports`, {
      ...{ reason: "me_or_my_child", pictureId, message: "Ta bort den" },
    });
    expect(receipt.hidden).toBe(true);
    expect((await ok<ReadPost>(x.player, "GET", `/posts/${id}`)).pictures).toEqual([]);
    // Nothing kept says who it was.
    const [report] = await admin("SELECT * FROM public_reports WHERE post_id = $1", [id]);
    expect(JSON.stringify(report)).not.toContain(x.player.id);
    const events = await admin(
      "SELECT * FROM audit.events WHERE resource_id = $1 AND action = 'public_picture.reported'",
      [pictureId],
    );
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(x.player.id);
    // Reported, those who publish for the club may look; before that they could not.
    expect((await call(x.club.manager, "GET", `/public-posts/${id}`)).statusCode).toBe(200);
    expect(await opens(x.outside, id)).toBeGreaterThanOrEqual(403);
  });

  it("see what is new since they last looked, and choose to be told", async () => {
    const x = await setting();
    const glance = (who: Who) => ok<GroupPostsNew>(who, "GET", `/groups/${x.team.id}/posts/new`);
    expect(await glance(x.player)).toEqual({ isNew: false, hasPosts: false, canWrite: false });
    const id = await posted(x, "group");
    expect(await glance(x.player)).toMatchObject({ isNew: true, hasPosts: true });
    // Not one's own; and somebody it is not for hears nothing of it.
    expect((await glance(x.coach)).isNew).toBe(false);
    expect(await glance(x.outside)).toMatchObject({ isNew: false, hasPosts: false });
    await ok(x.player, "POST", `/groups/${x.team.id}/posts/seen`);
    expect((await glance(x.player)).isNew).toBe(false);
    await posted(x, "group");
    expect((await glance(x.player)).isNew).toBe(true);

    const notices = `/groups/${x.team.id}/posts/notices`;
    const list = () => ok<GroupPostList>(x.player, "GET", `/groups/${x.team.id}/posts`);
    expect((await list()).notify).toBe(false);
    await ok(x.player, "PUT", notices, { notify: true });
    expect((await list()).notify).toBe(true);
    await refused(403, "not_allowed", x.outside, "PUT", notices, { notify: true });
    expect(id).toBeTruthy();
  });

  it("pages through the posts with a cursor", async () => {
    const x = await setting();
    const ids = [];
    for (let i = 0; i < 3; i++) ids.unshift(await posted(x, i === 1 ? "club" : "group"));
    const page = (cursor = "") =>
      ok<GroupPostList>(x.player, "GET", `/groups/${x.team.id}/posts?limit=2${cursor}`);
    const first = await page();
    expect(first.items.map((p) => p.id)).toEqual(ids.slice(0, 2));
    const rest = await page(`&cursor=${first.nextCursor}`);
    expect(rest.items.map((p) => p.id)).toEqual(ids.slice(2));
    expect(rest.nextCursor).toBeNull();
  });

  it("take themselves out of a post they are in, also one they cannot read", async () => {
    const x = await setting();
    const id = await posted(x, "group", { body: `Tack @{${x.player.id}}!` });
    await admin(
      `INSERT INTO public_post_mentions (club_id, post_id, token, person_id)
       VALUES ($1, $2, $3, $3) ON CONFLICT DO NOTHING`,
      [x.club.id, id, x.player.id],
    );
    const mine = () => ok<PublicAppearanceList>(x.player, "GET", "/me/public-appearances");
    expect((await mine()).items).toMatchObject([
      { kind: "mention", reach: "group", path: `/posts/${id}` },
    ]);
    await admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [
      x.player.id,
    ]);
    const [left] = (await mine()).items;
    expect(left).toMatchObject({ kind: "mention", reach: "group", path: null });
    const removed = await call(x.player, "DELETE", `/me/public-appearances/${left!.id}`);
    expect(removed.statusCode, removed.body).toBeLessThan(300);
    expect((await mine()).items).toEqual([]);
  });

  it("are gone from the posts and from what they follow when they are erased", async () => {
    const x = await setting();
    await ok(x.coach, "PUT", `/groups/${x.team.id}/posts/settings`, { memberPosts: true });
    const id = await posted(x, "group", { body: `Tack @{${x.player.id}}!` });
    const { id: own } = await write(x, x.player, { reach: "group" });
    await ok(x.player, "PUT", `/groups/${x.team.id}/posts/notices`, { notify: true });
    await admin("SELECT privacy.erase_person_public_posts($1)", [x.player.id]);
    expect(await admin("SELECT 1 FROM post_follows WHERE person_id = $1", [x.player.id])).toEqual(
      [],
    );
    expect(
      await admin("SELECT 1 FROM public_posts WHERE author_person_id = $1", [x.player.id]),
    ).toEqual([]);
    const read = await ok<ReadPost>(x.coach, "GET", `/posts/${id}`);
    expect(JSON.stringify(read)).not.toContain(x.player.id);
    expect(own).toBeTruthy();
  });
});
