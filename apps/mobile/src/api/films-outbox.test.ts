// SPDX-License-Identifier: AGPL-3.0-only
// A film on its way from the phone (P4.1 part A): only on Wi-Fi unless the
// person says otherwise, on from the part where the network went, and nothing
// left on the phone when it is received, a week old or not wanted.
import { type ApiClient, ApiError } from "@laganda/api-client";
import { FILM_LIMITS, filmParts } from "@laganda/shared";
import { QueryClient } from "@tanstack/react-query";

import {
  dropOldFilms,
  filmFileName,
  isFreeNetwork,
  localFilms,
  localFilmsKey,
  registerFilms,
  restoreFilms,
  sendFilms,
  type UnsentFilm,
} from "./films-outbox.ts";

const mockFiles = new Map<string, number>();
const mockReads: number[] = [];
let mockPuts: string[] = [];
/** The answers of the storage in turn; 200 when there are no more. */
let mockAnswers: number[] = [];
let mockNetwork = "wifi";
let mockAfterPut: (() => void) | undefined;
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  NetInfoStateType: { wifi: "wifi", ethernet: "ethernet", none: "none", cellular: "cellular" },
  default: {
    fetch: () => Promise.resolve({ type: mockNetwork, details: {} }),
    addEventListener: () => () => undefined,
  },
}));
jest.mock("expo-file-system", () => {
  class Directory {
    path: string;
    constructor(...parts: (string | { path: string })[]) {
      this.path = parts.map((p) => (typeof p === "string" ? p : p.path)).join("/");
    }
    create() {}
    get exists() {
      return true;
    }
    list() {
      return [...mockFiles.keys()]
        .filter((uri) => uri.startsWith(`${this.path}/`))
        .map((uri) => new File(this, uri.slice(this.path.length + 1)));
    }
  }
  class File {
    uri: string;
    name: string;
    constructor(directory: Directory, name: string) {
      this.uri = `${directory.path}/${name}`;
      this.name = name;
    }
    create() {
      mockFiles.set(this.uri, 0);
    }
    write(bytes: { byteLength: number }) {
      mockFiles.set(this.uri, bytes.byteLength);
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    delete() {
      mockFiles.delete(this.uri);
    }
    open() {
      const size = mockFiles.get(this.uri)!;
      return {
        offset: 0,
        readBytes(length: number) {
          mockReads.push(this.offset);
          return { byteLength: Math.min(length, size - this.offset) };
        },
        close() {},
      };
    }
    createUploadTask(url: string) {
      return {
        uploadAsync: () => {
          mockPuts.push(`${url} ${mockFiles.get(this.uri)}`);
          mockAfterPut?.();
          return Promise.resolve({ status: mockAnswers.shift() ?? 200 });
        },
      };
    }
  }
  return {
    UploadType: { BINARY_CONTENT: 0 },
    Paths: { cache: { path: "cache" } },
    Directory,
    File,
  };
});

const ME = "0199d2a0-0000-7000-8000-00000000000b";
const ACTIVITY = "0199d2a0-0000-7000-8000-00000000000a";
const { partBytes } = FILM_LIMITS;
const film = (n: number, over: Partial<UnsentFilm> = {}): UnsentFilm => ({
  id: `0199d2a0-0000-7000-8000-00000000010${n}`,
  activityId: ACTIVITY,
  contentType: "video/mp4",
  size: 2 * partBytes + 5,
  seconds: 30,
  sound: false,
  madeAt: Date.now(),
  mobile: false,
  sentBytes: 0,
  refused: null,
  ...over,
});
const fileOf = (f: UnsentFilm) => `cache/films/${ME}/${filmFileName(f)}`;
const problem = (status: number, detail: string) =>
  Object.assign(Object.create(ApiError.prototype) as ApiError, { status, problem: { detail } });

let client: QueryClient;
let received: Set<number>;
let calls: string[];
/** A server that has the parts in `received`, or refuses. */
const api = (refuse?: ApiError) =>
  ({
    POST: (path: string, { body }: { body?: { size: number } }) => {
      calls.push(path.split("/").at(-1)!);
      if (refuse) return Promise.reject(refuse);
      if (!body) return Promise.resolve({ data: undefined });
      const parts = filmParts(body.size)
        .filter((p) => !received.has(p.number))
        .map((p) => ({ ...p, url: `part-${p.number}` }));
      return Promise.resolve({
        data: { id: "x", upload: parts.length === 0 ? null : { partBytes, parts, expiresAt: "" } },
      });
    },
  }) as unknown as ApiClient;
const wait = (films: UnsentFilm[]) => {
  client.setQueryData(localFilmsKey(ME), { unsent: films });
  for (const f of films) mockFiles.set(fileOf(f), f.size);
};
const send = (refuse?: ApiError) => sendFilms(client, api(refuse), { personId: ME });

beforeEach(() => {
  client = new QueryClient();
  registerFilms(client, api());
  mockFiles.clear();
  mockReads.length = 0;
  mockPuts = [];
  mockAnswers = [];
  mockNetwork = "wifi";
  mockAfterPut = undefined;
  received = new Set();
  calls = [];
});
afterEach(() => client.clear());

it("sends a film in parts and deletes the phone's copy when all of it is received", async () => {
  const one = film(1);
  wait([one]);
  await send();
  expect(mockPuts).toEqual([`part-1 ${partBytes}`, `part-2 ${partBytes}`, "part-3 5"]);
  expect(mockReads).toEqual([0, partBytes, 2 * partBytes]);
  expect(calls).toEqual(["films", "complete"]);
  expect(localFilms(client, ME).unsent).toEqual([]);
  expect([...mockFiles.keys()]).toEqual([]);
});

it("goes on with the part where the network went", async () => {
  const one = film(1);
  wait([one]);
  mockAnswers = [200, 500];
  await expect(send()).rejects.toThrow("upload failed");
  expect(localFilms(client, ME).unsent[0]).toMatchObject({ sentBytes: partBytes, refused: null });
  // Only the film itself is left, not the part it was sent from.
  expect([...mockFiles.keys()]).toEqual([fileOf(one)]);
  received = new Set([1]);
  mockPuts = [];
  await send();
  expect(mockPuts).toEqual([`part-2 ${partBytes}`, "part-3 5"]);
  expect(localFilms(client, ME).unsent).toEqual([]);
});

it("waits for Wi-Fi, also in the middle, unless mobile data is chosen", async () => {
  mockNetwork = "cellular";
  wait([film(1)]);
  await send();
  expect(calls).toEqual([]);

  mockNetwork = "wifi";
  mockAfterPut = () => {
    mockNetwork = "cellular";
  };
  await send();
  expect(mockPuts).toHaveLength(1);
  expect(localFilms(client, ME).unsent).toHaveLength(1);

  client.setQueryData(localFilmsKey(ME), { unsent: [film(1, { mobile: true })] });
  received = new Set([1]);
  await send();
  expect(localFilms(client, ME).unsent).toEqual([]);
});

it("counts a shared mobile connection as one that costs", () => {
  const wifi = (details: object | null) => ({ type: "wifi", details }) as never;
  expect(isFreeNetwork(wifi({}))).toBe(true);
  expect(isFreeNetwork(wifi(null))).toBe(true);
  expect(isFreeNetwork(wifi({ isConnectionExpensive: true }))).toBe(false);
  expect(isFreeNetwork({ type: "cellular", details: {} } as never)).toBe(false);
});

it("keeps a refused film with its reason until it is deleted, and sends the others", async () => {
  wait([film(1, { refused: "film_limit" }), film(2)]);
  await send(problem(409, "film_too_late"));
  expect(localFilms(client, ME).unsent.map((f) => f.refused)).toEqual([
    "film_limit",
    "film_too_late",
  ]);
  expect(calls).toEqual(["films"]);
});

it("deletes what is a week old, what the system took, and files nobody waits for", () => {
  const now = Date.now();
  const [old, gone, fresh] = [
    film(1, { madeAt: now - (FILM_LIMITS.sendDays * 86_400_000 + 1) }),
    film(2),
    film(3, { refused: "film_limit" }),
  ];
  wait([old, gone, fresh]);
  mockFiles.delete(fileOf(gone));
  dropOldFilms(client, ME, now);
  expect(localFilms(client, ME).unsent.map((f) => f.id)).toEqual([fresh.id]);
  mockFiles.set(`cache/films/${ME}/left.mp4.part`, 5);
  restoreFilms(client, ME);
  expect([...mockFiles.keys()]).toEqual([fileOf(fresh)]);
});
