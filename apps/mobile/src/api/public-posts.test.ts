// SPDX-License-Identifier: AGPL-3.0-only
// Match reports and posts on the phone (P3.11 part C): kept without coverage
// and through a restart, published once also when the app died in the
// middle, and nothing left of the pictures afterwards.
import { type ApiClient, ApiError } from "@laganda/api-client";
import type { Post, PostList } from "@laganda/shared";
import { onlineManager, QueryClient } from "@tanstack/react-query";

import {
  dropPicture,
  keepPicture,
  keptPicture,
  keptPictures,
  openAccountCache,
} from "../cache/account-cache.ts";
import { restoreUnsent } from "./match-unsent.ts";
import {
  clearPostPictures,
  flushAllPosts,
  groupPostsKey,
  hasArrived,
  type LocalPosts,
  localPostsKey,
  registerPublicPosts,
  sendPosts,
  type UnsentPost,
  updatePosts,
} from "./public-posts-outbox.ts";

const mockFiles = new Map<string, number>();
const mockUploads: string[] = [];
let mockUploadStatus = 200;
jest.mock("expo-file-system", () => ({
  UploadType: { BINARY_CONTENT: 0 },
  Paths: { cache: { uri: "file:///cache/" } },
  Directory: class {
    create() {}
  },
  File: class {
    uri: string;
    constructor(_dir: unknown, name: string) {
      this.uri = name;
    }
    create() {
      mockFiles.set(this.uri, 0);
    }
    write(bytes: Uint8Array) {
      mockFiles.set(this.uri, bytes.byteLength);
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    delete() {
      mockFiles.delete(this.uri);
    }
    createUploadTask(url: string) {
      mockUploads.push(`${url} ${mockFiles.get(this.uri)}`);
      return { uploadAsync: () => Promise.resolve({ status: mockUploadStatus }) };
    }
  },
}));
jest.mock("expo-crypto", () => ({
  getRandomBytes: (n: number) => Uint8Array.from({ length: n }, () => Math.random() * 256),
}));

const GROUP = "0199d2a0-0000-7000-8000-00000000000a";
const ME = "0199d2a0-0000-7000-8000-00000000000b";
const vars = { groupId: GROUP, personId: ME };
const id = (n: number) => `0199d2a0-0000-7000-8000-00000000010${n}`;
const picture = (n: number): UnsentPost["pictures"][number] => ({
  id: id(n),
  width: 40,
  height: 30,
  size: 3,
  recognisable: "nobody",
  personIds: [],
  alt: "The ball",
  masks: [],
  position: 0,
});
const unsent = (n: number, over: Partial<UnsentPost> = {}): UnsentPost => ({
  id: id(n),
  kind: "match_report",
  activityId: null,
  title: "Match",
  text: "We won",
  body: "We won",
  pictures: [],
  base: null,
  ready: true,
  tried: false,
  refused: null,
  startedAt: 0,
  ...over,
});
const problem = (status: number, detail?: string) =>
  Object.assign(Object.create(ApiError.prototype) as ApiError, {
    status,
    message: "problem",
    problem: detail ? { detail } : undefined,
  });

/** A server that keeps posts; `fail` breaks a call by its name, once each. */
function fakeServer() {
  const calls: string[] = [];
  const posts = new Map<string, Post>();
  const fail = new Map<string, Error>();
  const put = (postId: string, change: Partial<Post>) => {
    const post = {
      id: postId,
      group: { id: GROUP, name: "F2017" },
      status: "draft",
      pending: null,
      revision: 1,
      pictures: [],
      ...posts.get(postId),
      ...change,
    } as Post;
    posts.set(postId, post);
    return post;
  };
  /** `after`: the server did it, and the answer never came. */
  const call = async (name: string, act: () => unknown) => {
    calls.push(name);
    const before = fail.get(name);
    if (before) {
      fail.delete(name);
      throw before;
    }
    const data = act();
    const after = fail.get(`${name} after`);
    if (after) {
      fail.delete(`${name} after`);
      throw after;
    }
    return Promise.resolve({ data });
  };
  type Options = {
    params: { path: { postId: string; pictureId?: string } };
    body: { body?: string };
  };
  const api = {
    GET: (_url: string, o: Options) =>
      call("GET", () => {
        const post = posts.get(o.params.path.postId);
        if (!post) throw problem(404);
        return post;
      }),
    PUT: (url: string, o: Options) => {
      const { postId, pictureId } = o.params.path;
      return url.includes("/pictures/")
        ? call("picture", () => ({
            post: put(postId, {}),
            upload: { url: `https://s3/${pictureId}`, headers: {} },
          }))
        : call("PUT", () => put(postId, { body: o.body.body! }));
    },
    POST: (url: string, o: Options) => {
      const { postId } = o.params.path;
      const name = url.split("/").at(-1)!;
      return call(name, () =>
        put(
          postId,
          name === "submit"
            ? { status: "submitted" }
            : name === "withdraw"
              ? { status: "withdrawn" }
              : {},
        ),
      );
    },
  } as unknown as ApiClient;
  return { api, calls, posts, fail };
}

let client: QueryClient;
const fresh = () => {
  const made = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  made.setQueryData(groupPostsKey(ME, GROUP), {
    pages: [{ items: [], nextCursor: null, kinds: ["match_report"], submit: "approval" }],
    pageParams: [null],
  });
  return made;
};
const local = () => client.getQueryData<LocalPosts>(localPostsKey(ME, GROUP))!;
const listed = () =>
  client
    .getQueryData<{ pages: PostList[] }>(groupPostsKey(ME, GROUP))!
    .pages.flatMap((p) => p.items.map((x) => x.id));
/** As the screen does it: on the disk at once. */
const waiting = (...posts: UnsentPost[]) => updatePosts(client, vars, () => ({ unsent: posts }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(async () => {
  mockFiles.clear();
  mockUploads.length = 0;
  mockUploadStatus = 200;
  await openAccountCache(ME, {
    get: () => Promise.resolve(null),
    set: () => Promise.resolve(),
    delete: () => Promise.resolve(),
  });
  client = fresh();
  updatePosts(client, vars, () => ({ unsent: [], deleted: [] }));
  for (const kept of keptPictures()) dropPicture(kept);
});
afterEach(() => {
  onlineManager.setOnline(true);
  client.clear();
});

describe("sending", () => {
  it("sends the text, the picture, and then sends it in; nothing stays on the phone", async () => {
    keepPicture(id(2), new Uint8Array([1, 2, 3]).buffer);
    waiting(unsent(1, { pictures: [picture(2)] }));
    const { api, calls } = fakeServer();
    await sendPosts(client, api, vars);
    expect(calls).toEqual(["PUT", "picture", "uploaded", "submit"]);
    expect(mockUploads).toEqual([`https://s3/${id(2)} 3`]);
    expect(mockFiles.size).toBe(0);
    expect(keptPicture(id(2))).toBeNull();
    expect(local().unsent).toEqual([]);
    expect(listed()).toEqual([id(1)]);
  });

  it("never sends a draft that is still being written", async () => {
    waiting(unsent(1, { ready: false }));
    const { api, calls } = fakeServer();
    await sendPosts(client, api, vars);
    expect(calls).toEqual([]);
    expect(local().unsent).toHaveLength(1);
  });

  it("written in airplane mode and killed: published once, with the picture, after the restart", async () => {
    const { api, calls, posts } = fakeServer();
    onlineManager.setOnline(false);
    registerPublicPosts(client, api);
    keepPicture(id(2), new Uint8Array([1, 2, 3]).buffer);
    waiting(unsent(1, { pictures: [picture(2)] }));
    flushAllPosts(client, ME);
    await settle();
    expect(calls).toEqual([]);

    // Killed: all that is left is what was on the disk.
    client.clear();
    client = fresh();
    registerPublicPosts(client, api);
    restoreUnsent(client);
    clearPostPictures();
    expect(local().unsent).toMatchObject([{ id: id(1), ready: true }]);
    expect(keptPictures()).toEqual([id(2)]);
    flushAllPosts(client, ME);
    onlineManager.setOnline(true);
    flushAllPosts(client, ME);
    flushAllPosts(client, ME);
    await settle();
    expect(calls).toEqual(["PUT", "picture", "uploaded", "submit"]);
    expect(posts.get(id(1))!.status).toBe("submitted");
    expect(mockUploads).toEqual([`https://s3/${id(2)} 3`]);
    expect(keptPictures()).toEqual([]);
  });

  it("asks the server first when the app died after it was sent in", async () => {
    const { api, calls, fail, posts } = fakeServer();
    fail.set("submit after", new TypeError("Network request failed"));
    waiting(unsent(1));
    await expect(sendPosts(client, api, vars)).rejects.toThrow("Network");
    expect(local().unsent).toMatchObject([{ tried: true }]);
    // Meanwhile it was published, and whoever read it corrected the text.
    posts.set(id(1), { ...posts.get(id(1))!, status: "published", body: "We won 3-1" });
    await sendPosts(client, api, vars);
    expect(calls).toEqual(["PUT", "submit", "GET"]);
    expect(posts.get(id(1))!.body).toBe("We won 3-1");
    expect(local().unsent).toEqual([]);
  });

  it("goes on where it stopped: the text there, not the picture", async () => {
    keepPicture(id(2), new Uint8Array([1]).buffer);
    waiting(unsent(1, { pictures: [picture(2)] }));
    const { api, calls } = fakeServer();
    mockUploadStatus = 500;
    await expect(sendPosts(client, api, vars)).rejects.toThrow("upload failed");
    expect(keptPicture(id(2))).not.toBeNull();
    expect(mockFiles.size).toBe(0);
    mockUploadStatus = 200;
    await sendPosts(client, api, vars);
    expect(calls).toEqual(["PUT", "picture", "GET", "PUT", "picture", "uploaded", "submit"]);
    expect(keptPictures()).toEqual([]);
  });

  it("keeps a refused post with the reason, and goes on with the next", async () => {
    waiting(unsent(1), unsent(2, { kind: "blog" }));
    const { api, fail } = fakeServer();
    fail.set("submit", problem(409, "match_report_exists"));
    await sendPosts(client, api, vars);
    expect(local().unsent).toMatchObject([{ id: id(1), refused: "match_report_exists" }]);
    expect(listed()).toEqual([id(2)]);
  });

  it("says who it is for as it was chosen, and nothing where nothing was", async () => {
    const { api } = fakeServer();
    const put = jest.spyOn(api, "PUT");
    waiting(unsent(1, { kind: "blog", reach: "section" }), unsent(2));
    await sendPosts(client, api, vars);
    const bodies = put.mock.calls.map((call) => (call as unknown as [string, { body: object }])[1]);
    expect(bodies[0]!.body).toMatchObject({ reach: "section" });
    expect(bodies[1]!.body).not.toHaveProperty("reach");
  });

  it("is not tried for ever where the club has no public pages", async () => {
    const { api, fail } = fakeServer();
    fail.set("PUT", problem(402));
    waiting(unsent(1, { kind: "blog", reach: "public" }));
    await sendPosts(client, api, vars);
    expect(local().unsent).toMatchObject([{ refused: "entitlement-required" }]);
  });

  it("never publishes without a picture the writer chose", async () => {
    waiting(unsent(1, { pictures: [picture(2)] }));
    const { api, calls } = fakeServer();
    await sendPosts(client, api, vars);
    expect(calls).not.toContain("submit");
    expect(local().unsent).toMatchObject([{ refused: "picture_upload_failed" }]);
  });

  it("takes away what had arrived of a draft that was deleted here", async () => {
    updatePosts(client, vars, () => ({ deleted: [id(1)] }));
    const { api, calls } = fakeServer();
    await sendPosts(client, api, vars);
    expect(calls).toEqual(["withdraw"]);
    expect(local().deleted).toEqual([]);
  });
});

it("drops pictures of posts that are gone, never those of a draft", () => {
  keepPicture(id(2), new Uint8Array([1]).buffer);
  keepPicture(id(3), new Uint8Array([1]).buffer);
  waiting(unsent(1, { ready: false, pictures: [picture(2)] }));
  // Before anything has been read into memory: the disk decides.
  client.clear();
  clearPostPictures();
  expect(keptPictures()).toEqual([id(2)]);
});

describe("whether it has arrived", () => {
  const there = (status: Post["status"], revision = 1, pending: Post["pending"] = null) => ({
    status,
    revision,
    pending,
  });
  it.each([
    ["a draft: only the text", there("draft"), null, false],
    ["sent in", there("submitted"), null, true],
    ["published", there("published"), null, true],
    ["taken away", there("withdrawn"), null, true],
    ["a new one that somebody has sent back", there("returned", 1), null, true],
    ["the one sent back that is being changed", there("returned", 2), 2, false],
    ["the change, sent back again", there("returned", 3), 2, true],
  ])("%s", (_name, post, base, expected) => {
    expect(hasArrived(post, { base })).toBe(expected);
  });
});
