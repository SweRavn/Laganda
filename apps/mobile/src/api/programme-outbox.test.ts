// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes on their way from the phone (P3.38): nothing written is
// lost by a missing answer, a refusal or a change elsewhere; pictures and
// films are told of first, films wait for Wi-Fi, and files go with what had them.
import { type ApiClient, ApiError } from "@laganda/api-client";
import type { ProgrammeContent, TrainingProgramme } from "@laganda/shared";
import { QueryClient } from "@tanstack/react-query";

import { keepWorkoutDraft, openAccountCache, wipeAccountCache } from "../cache/account-cache.ts";
import { FILMS_AHEAD_BYTES, keepProgrammeMedia } from "../cache/programme-media.ts";
import {
  cachedProgramme,
  chooseVersion,
  discardProgramme,
  forgetCopiesOf,
  forgetProgrammesOf,
  givenKey,
  mediaFileName,
  programmeIdOnServer,
  programmeKey,
  registerProgrammes,
  saveAsNew,
  saveProgramme,
  sendProgrammeMedia,
  sendProgrammes,
  tidyProgrammeMedia,
  type UnsentMedia,
  unsentMedia,
  unsentProgrammes,
  updateMedia,
} from "./programme-outbox.ts";

const mockDisk = new Map<string, number>();
let mockNetwork = "wifi";
let mockPut = 200;
const mockDownloads: string[] = [];
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  NetInfoStateType: { wifi: "wifi", ethernet: "ethernet", none: "none", cellular: "cellular" },
  default: {
    fetch: () => Promise.resolve({ type: mockNetwork, details: {} }),
    addEventListener: () => () => undefined,
  },
}));
jest.mock("expo-file-system", () => {
  const join = (parts: (string | { uri: string })[]) =>
    parts.map((p) => (typeof p === "string" ? p : p.uri)).join("/");
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    get name() {
      return this.uri.split("/").at(-1)!;
    }
    get exists() {
      return mockDisk.has(this.uri);
    }
    get size() {
      return mockDisk.get(this.uri) ?? 0;
    }
    delete() {
      mockDisk.delete(this.uri);
    }
    move(to: File) {
      mockDisk.set(to.uri, this.size);
      mockDisk.delete(this.uri);
      return Promise.resolve();
    }
    createUploadTask() {
      return { uploadAsync: () => Promise.resolve({ status: mockPut }) };
    }
    static downloadFileAsync(url: string, to: File) {
      mockDownloads.push(url);
      mockDisk.set(to.uri, 1000);
      return Promise.resolve(to);
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    get exists() {
      return this.list().length > 0;
    }
    create() {}
    list() {
      return [...mockDisk.keys()]
        .filter((k) => k.startsWith(`${this.uri}/`))
        .map((k) => new File(k));
    }
    delete() {
      for (const f of this.list()) f.delete();
    }
  }
  return { UploadType: { BINARY_CONTENT: 0 }, Paths: { cache: { uri: "cache" } }, File, Directory };
});

const ME = "0199d2a0-0000-7000-8000-00000000000b";
const PROGRAMME = "0199d2a0-0000-7000-8000-0000000000a1";
const CLIENT = "0199d2a0-0000-4000-8000-0000000000c1";
const PICTURE = "0199d2a0-0000-4000-8000-0000000000d1";
const FILM = "0199d2a0-0000-4000-8000-0000000000d2";
const DIR = `cache/programme-media/${ME}`;

const content = (title: string, ...media: string[]): ProgrammeContent => ({
  title,
  text: "",
  sessions: [
    {
      ...{ id: "s1", title: "Ben", form: "gym", week: null, weekday: null, text: "" },
      exercises: [
        {
          ...{ id: "x1", name: "Knäböj", library: null, text: "", sets: [], links: [] },
          media: media.map((mediaId) => ({ mediaId, alt: "" })),
        },
      ],
    },
  ],
});
const problem = (status: number, detail: string) =>
  Object.assign(Object.create(ApiError.prototype) as ApiError, { status, problem: { detail } });

let client: QueryClient;
/** The server's own: null when there is none. */
let there: TrainingProgramme | null;
let calls: string[];
/** Thrown after the server has done what was asked: the answer was lost. */
let lost: number;
let refuse: ((path: string) => ApiError | null) | null;
const programme = (c: ProgrammeContent, revision = 1): TrainingProgramme => ({
  ...{ id: PROGRAMME, personId: ME, clientId: CLIENT, revision, content: c, media: [], done: [] },
  ...{ audience: "self", canManage: true, canAddMedia: true, updatedAt: "2026-12-29T10:00:00Z" },
  given: null,
  fromFriend: null,
});
const answer = (value: unknown) => {
  if (lost > 0) {
    lost -= 1;
    return Promise.reject(new TypeError("Network request failed"));
  }
  return Promise.resolve({ data: value });
};
const short = (path: string) => path.replace("/api/v1/me/", "").replace(/\{\w+\}/, "x");
const call = (method: string, path: string) => {
  calls.push(`${method} ${short(path)}`);
  const error = refuse?.(short(path));
  if (error) throw error;
};
const api = {
  POST: async (path: string, { body }: { body?: Record<string, unknown> }) => {
    call("POST", path);
    if (path.endsWith("training-programmes")) {
      there ??= programme(body!.content as ProgrammeContent);
      return answer(there);
    }
    const media = { id: body?.id ?? PICTURE, kind: "picture", state: "processing", urls: null };
    if (path.endsWith("/sent")) return answer(media);
    return answer({ media, upload: { url: "https://files.example/x", headers: {} } });
  },
  PUT: async (
    path: string,
    { body }: { body: { revision: number; content: ProgrammeContent } },
  ) => {
    call("PUT", path);
    if (!there) throw problem(404, "not_found");
    if (body.revision !== there.revision) throw problem(409, "training_programme_changed");
    there = programme(body.content, there.revision + 1);
    return answer(there);
  },
  GET: async (path: string) => {
    call("GET", path);
    if (!there) throw problem(404, "not_found");
    return answer(there);
  },
  DELETE: async (path: string) => {
    call("DELETE", path);
    there = null;
    return answer(undefined);
  },
} as unknown as ApiClient;

const secure = new Map<string, string>();
const secureStorage = {
  get: (k: string) => Promise.resolve(secure.get(k) ?? null),
  set: (k: string, v: string) => Promise.resolve(void secure.set(k, v)),
  delete: (k: string) => Promise.resolve(void secure.delete(k)),
};
const send = () => sendProgrammes(client, api, ME);
const write = (c: ProgrammeContent, over: object = {}) =>
  saveProgramme(client, ME, {
    ...{ key: CLIENT, id: null, clientId: CLIENT, personId: ME, base: null, from: null },
    content: c,
    ...over,
  });
/** A change of the server's programme, made on this phone. */
const change = (from: TrainingProgramme, to: ProgrammeContent) =>
  write(to, { key: PROGRAMME, id: PROGRAMME, base: from.revision, from: from.content });
const has = (saved: TrainingProgramme) => {
  there = saved;
  client.setQueryData(programmeKey(ME, PROGRAMME), saved);
};
const queue = (over: Partial<UnsentMedia> & { id: string }) => {
  const media: UnsentMedia = {
    ...{ personId: ME, kind: "picture", contentType: "image/jpeg", size: 5, shows: "nobody" },
    ...{ keepSound: false, told: false, mobile: false, refused: null },
    ...over,
  };
  mockDisk.set(`${DIR}/${mediaFileName(media)}`, 5);
  updateMedia(client, ME, (all) => [...all, media]);
};

beforeEach(async () => {
  client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  // The senders are started by hand here.
  registerProgrammes(client, api);
  client.setMutationDefaults(["programmesOutbox"], { mutationFn: () => Promise.resolve() });
  client.setMutationDefaults(["programmeMediaOutbox"], { mutationFn: () => Promise.resolve() });
  mockDisk.clear();
  mockDownloads.length = 0;
  mockNetwork = "wifi";
  mockPut = 200;
  there = null;
  calls = [];
  lost = 0;
  refuse = null;
  await openAccountCache(ME, secureStorage);
});
afterEach(async () => {
  client.clear();
  await wipeAccountCache(ME, secureStorage);
});

describe("a new programme", () => {
  it("is sent once by its clientId, also when the answer was lost", async () => {
    write(content("Vår"));
    lost = 1;
    await expect(send()).rejects.toThrow("Network");
    expect(unsentProgrammes(client, ME)).toHaveLength(1);
    await send();
    expect(calls).toEqual(["POST training-programmes", "POST training-programmes"]);
    expect(unsentProgrammes(client, ME)).toEqual([]);
    expect(cachedProgramme(client, ME, CLIENT)?.id).toBe(PROGRAMME);
  });

  it("that was written again after a lost answer ends as the last version", async () => {
    write(content("Vår"));
    lost = 1;
    await expect(send()).rejects.toThrow("Network");
    write(content("Vår och sommar"));
    await send();
    expect(there).toMatchObject({ revision: 2, content: { title: "Vår och sommar" } });
    expect(unsentProgrammes(client, ME)).toEqual([]);
  });

  it("that arrived and was changed elsewhere before the answer is not written over", async () => {
    write(content("Vår"));
    lost = 1;
    await expect(send()).rejects.toThrow("Network");
    there = programme(content("Från webben"), 2);
    write(content("Vår och sommar"));
    await send();
    expect(there.content.title).toBe("Från webben");
    expect(unsentProgrammes(client, ME)).toMatchObject([
      { conflict: true, id: PROGRAMME, content: { title: "Vår och sommar" } },
    ]);
  });

  it("goes before the workout that was done from it", async () => {
    write(content("Vår"));
    await expect(programmeIdOnServer(client, api, CLIENT)).resolves.toBe(PROGRAMME);
    await expect(programmeIdOnServer(client, api, CLIENT)).resolves.toBe(PROGRAMME);
    expect(calls).toEqual(["POST training-programmes"]);
  });

  it("that is refused stays with its reason, and the workout goes without it", async () => {
    refuse = () => problem(409, "training_programmes_full");
    write(content("Vår"));
    await expect(programmeIdOnServer(client, api, CLIENT)).resolves.toBeNull();
    expect(unsentProgrammes(client, ME)).toMatchObject([
      { refused: "training_programmes_full", content: { title: "Vår" } },
    ]);
  });
});

describe("a change", () => {
  it("goes with its revision, and the server's own form of it does not send it again", async () => {
    has(programme(content("Vår"), 3));
    change(there!, content("Vår 2"));
    await send();
    expect(calls).toEqual(["PUT training-programmes/x"]);
    expect(there!.revision).toBe(4);
    expect(unsentProgrammes(client, ME)).toEqual([]);
  });

  it("whose answer was lost is not a conflict with itself", async () => {
    has(programme(content("Vår"), 3));
    change(there!, content("Vår 2"));
    lost = 1;
    await expect(send()).rejects.toThrow("Network");
    await send();
    expect(unsentProgrammes(client, ME)).toEqual([]);
    expect(there).toMatchObject({ revision: 4, content: { title: "Vår 2" } });
  });

  it.each([
    ["mine", "Från telefonen", 5],
    ["theirs", "Från webben", 4],
  ] as const)(
    "made elsewhere too keeps both until one is chosen: %s",
    async (version, title, revision) => {
      const before = programme(content("Vår"), 3);
      has(before);
      there = programme(content("Från webben"), 4);
      change(before, content("Från telefonen"));
      await send();
      expect(unsentProgrammes(client, ME)).toMatchObject([
        { conflict: true, content: { title: "Från telefonen" } },
      ]);
      expect(cachedProgramme(client, ME, PROGRAMME)?.content.title).toBe("Från webben");
      // It waits for the person, not for the network.
      calls = [];
      await send();
      expect(calls).toEqual([]);
      chooseVersion(client, ME, PROGRAMME, version);
      await send();
      expect(there).toMatchObject({ revision, content: { title } });
      expect(unsentProgrammes(client, ME)).toEqual([]);
    },
  );

  it("of one that is deleted elsewhere can become a new one, or be thrown away", async () => {
    has(programme(content("Vår", PICTURE), 3));
    change(there!, content("Vår 2", PICTURE));
    there = null;
    await send();
    expect(unsentProgrammes(client, ME)[0]?.refused).toBe("not_found");
    const NEW = "0199d2a0-0000-4000-8000-0000000000c2";
    saveAsNew(client, ME, PROGRAMME, NEW);
    expect(unsentProgrammes(client, ME)).toMatchObject([
      // Its picture went with the old one.
      { key: NEW, id: null, base: null, refused: null, content: content("Vår 2") },
    ]);
    discardProgramme(client, ME, NEW);
    expect(unsentProgrammes(client, ME)).toEqual([]);
  });
});

describe("pictures and films", () => {
  it("are told of before the programme that shows them, and it does not wait for the files", async () => {
    queue({ id: PICTURE });
    write(content("Vår", PICTURE));
    await send();
    expect(calls).toEqual(["POST training-media", "POST training-programmes"]);
    expect(unsentMedia(client, ME)).toMatchObject([{ id: PICTURE, told: true }]);
    await sendProgrammeMedia(client, api, ME);
    expect(calls.at(-1)).toBe("POST training-media/x/sent");
    expect(unsentMedia(client, ME)).toEqual([]);
    // Still there to be shown.
    expect([...mockDisk.keys()]).toEqual([`${DIR}/${PICTURE}.picture`]);
  });

  it("wait on with their file when the network goes", async () => {
    queue({ id: PICTURE });
    write(content("Vår", PICTURE));
    mockPut = 500;
    await expect(sendProgrammeMedia(client, api, ME)).rejects.toThrow("upload failed");
    expect(unsentMedia(client, ME)).toMatchObject([{ id: PICTURE, refused: null }]);
    expect([...mockDisk.keys()]).toEqual([`${DIR}/${PICTURE}.unsent.jpg`]);
  });

  it("a film waits for Wi-Fi unless mobile data is chosen", async () => {
    mockNetwork = "cellular";
    queue({ id: FILM, kind: "film", contentType: "video/mp4" });
    write(content("Vår", FILM));
    await sendProgrammeMedia(client, api, ME);
    expect(calls).toEqual([]);
    updateMedia(client, ME, (all) => all.map((m) => ({ ...m, mobile: true })));
    await sendProgrammeMedia(client, api, ME);
    expect(unsentMedia(client, ME)).toEqual([]);
    expect([...mockDisk.keys()]).toEqual([]);
  });

  it("a refused one keeps its reason and does not stop the others", async () => {
    queue({ id: PICTURE });
    write(content("Vår", PICTURE));
    refuse = (path) => (path === "training-media" ? problem(422, "training_media_age") : null);
    await sendProgrammeMedia(client, api, ME);
    expect(unsentMedia(client, ME)).toMatchObject([{ refused: "training_media_age" }]);
  });

  it("are fetched by ID, films only on Wi-Fi and within bounds, and not by an old address", async () => {
    const urls = { small: "https://f.example/s", large: "https://f.example/l", film: null };
    const film = { id: FILM, kind: "film", state: "ready", size: 10 };
    const all = [
      { id: PICTURE, kind: "picture", state: "ready", size: 5, urls },
      { ...film, urls: { ...urls, film: "https://f.example/f" } },
    ];
    await keepProgrammeMedia(ME, all, { answeredAt: Date.now() - 300_000, films: true });
    expect(mockDownloads).toEqual([]);
    await keepProgrammeMedia(ME, all, { answeredAt: Date.now(), films: false });
    expect([...mockDisk.keys()]).toEqual([`${DIR}/${PICTURE}.picture`, `${DIR}/${FILM}.still`]);
    const large = all.map((m) => ({ ...m, size: FILMS_AHEAD_BYTES + 1 }));
    await keepProgrammeMedia(ME, large, { answeredAt: Date.now(), films: true });
    expect(mockDownloads).toHaveLength(2);
    await keepProgrammeMedia(ME, all, { answeredAt: Date.now(), films: true });
    expect(mockDisk.has(`${DIR}/${FILM}.film.mp4`)).toBe(true);
  });

  it("go when they were taken out, but not while a draft has them", () => {
    has(programme(content("Vår", PICTURE), 3));
    mockDisk.set(`${DIR}/${PICTURE}.picture`, 5);
    queue({ id: FILM, kind: "film", contentType: "video/mp4" });
    keepWorkoutDraft("programme:new:me", { typed: content("Utkast", FILM) });
    change(there!, content("Vår 2"));
    // The server still has the picture, so somebody may still look at it.
    expect(mockDisk.size).toBe(2);
    client.setQueryData(programmeKey(ME, PROGRAMME), programme(content("Vår 2"), 4));
    keepWorkoutDraft("programme:new:me", { typed: content("Utkast") });
    discardProgramme(client, ME, PROGRAMME);
    expect(unsentMedia(client, ME)).toEqual([]);
    expect(mockDisk.size).toBe(0);
  });

  it("go with everything else when the consent is taken back, and at logout", async () => {
    has(programme(content("Vår", PICTURE), 3));
    mockDisk.set(`${DIR}/${PICTURE}.picture`, 5);
    queue({ id: FILM, kind: "film", contentType: "video/mp4" });
    change(there!, content("Vår 2", PICTURE, FILM));
    forgetProgrammesOf(client, ME, ME);
    expect(unsentProgrammes(client, ME)).toEqual([]);
    expect(unsentMedia(client, ME)).toEqual([]);
    expect(cachedProgramme(client, ME, PROGRAMME)).toBeUndefined();
    expect(mockDisk.size).toBe(0);
    mockDisk.set(`${DIR}/${PICTURE}.picture`, 5);
    await wipeAccountCache(ME, secureStorage);
    expect(mockDisk.size).toBe(0);
  });
});

describe("what a leader gave (part B)", () => {
  const media = (id: string) =>
    ({
      id,
      kind: "picture",
      state: "ready",
      urls: null,
    }) as unknown as TrainingProgramme["media"][0];
  const copy = (...shown: string[]): TrainingProgramme => ({
    ...programme(content("Från ledaren", PICTURE)),
    media: shown.map(media),
    given: {
      ...{ clubName: "IF Exempel", author: null, toOne: false, newer: false },
      ...{ givenAt: "2026-12-20T10:00:00Z", givenProgrammeId: CLIENT },
    },
  });
  const file = `${DIR}/${PICTURE}.jpg`;

  it("leaves a copy's file only as long as the programme still shows it", () => {
    mockDisk.set(file, 5);
    has(copy(PICTURE));
    tidyProgrammeMedia(client, ME);
    expect(mockDisk.has(file)).toBe(true);
    // The leader took the picture away; the text still names it.
    has(copy());
    tidyProgrammeMedia(client, ME);
    expect(mockDisk.has(file)).toBe(false);
  });

  it("goes with its files when the programme it was made from is hidden", () => {
    mockDisk.set(file, 5);
    has(copy(PICTURE));
    forgetCopiesOf(client, ME, CLIENT);
    expect(cachedProgramme(client, ME, PROGRAMME)).toBeUndefined();
    expect(mockDisk.has(file)).toBe(false);
  });

  it("has its files while the leader's own page is open, and no longer", () => {
    mockDisk.set(file, 5);
    client.setQueryData(givenKey(ME, CLIENT, null), { media: [media(PICTURE)] });
    tidyProgrammeMedia(client, ME);
    expect(mockDisk.has(file)).toBe(true);
    client.removeQueries({ queryKey: givenKey(ME, CLIENT, null) });
    tidyProgrammeMedia(client, ME);
    expect(mockDisk.has(file)).toBe(false);
  });

  it("keeps a picture for others until it is sent, though nothing here has it", async () => {
    queue({ id: PICTURE, told: true, given: CLIENT });
    tidyProgrammeMedia(client, ME);
    expect(unsentMedia(client, ME)).toHaveLength(1);
    await sendProgrammeMedia(client, api, ME);
    expect(unsentMedia(client, ME)).toEqual([]);
    expect([...mockDisk.keys()]).toEqual([]);
  });
});
