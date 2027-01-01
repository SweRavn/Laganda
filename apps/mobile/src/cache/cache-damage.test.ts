// SPDX-License-Identifier: AGPL-3.0-only
// The phone ends the app in the middle of a write: MMKV then finds the file
// damaged and opens it empty.
import type { SecureStorage } from "../auth/tokens.ts";
import { keepWrite, keptRecording, keptWrites, openAccountCache } from "./account-cache.ts";

const mockFiles = new Map<string, Map<string, unknown>>();
jest.mock("react-native-mmkv", () => ({
  createMMKV: ({ id }: { id: string }) => {
    const file = () => {
      if (!mockFiles.has(id)) mockFiles.set(id, new Map());
      return mockFiles.get(id)!;
    };
    const get = (k: string) => file().get(k);
    return {
      getString: get,
      getBoolean: get,
      getBuffer: get,
      set: (k: string, v: unknown) => file().set(k, v),
      remove: (k: string) => file().delete(k),
      clearAll: () => file().clear(),
      getAllKeys: () => [...file().keys()],
    };
  },
  deleteMMKV: (id: string) => mockFiles.delete(id),
}));
jest.mock("expo-crypto", () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
jest.mock("expo-sharing", () => ({ shareAsync: jest.fn() }));
jest.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///cache/" } },
  Directory: class {},
}));

const values = new Map<string, string>();
const secure: SecureStorage = {
  get: (key) => Promise.resolve(values.get(key) ?? null),
  set: (key, value) => Promise.resolve(void values.set(key, value)),
  delete: (key) => Promise.resolve(void values.delete(key)),
};
const QUERY_FILES = ["query-cache-erik", "query-cache-erik.b", "query-cache-erik.last"];

beforeEach(() => {
  mockFiles.clear();
  values.clear();
});

describe("a file that was damaged when the app was ended", () => {
  it("is never both copies of the queries", async () => {
    const cache = await openAccountCache("erik", secure);
    for (const n of [1, 2, 3]) cache.setItem("queries", `version ${n}`);
    expect((await openAccountCache("erik", secure)).getItem("queries")).toBe("version 3");
    for (const damaged of QUERY_FILES) {
      const before = new Map(mockFiles.get(damaged));
      mockFiles.get(damaged)!.clear();
      const again = await openAccountCache("erik", secure);
      expect(again.getItem("queries")).toMatch(/^version [23]$/);
      mockFiles.set(damaged, before);
    }
  });

  it("takes nothing with it that waits to be sent", async () => {
    const cache = await openAccountCache("erik", secure);
    keepWrite({ key: "attendance-1" });
    cache.setItem("queries", "schedule");
    for (const damaged of QUERY_FILES) mockFiles.get(damaged)?.clear();
    await openAccountCache("erik", secure);
    expect(keptWrites()).toEqual([{ key: "attendance-1" }]);
  });

  it("does not stop the app at its start", async () => {
    await openAccountCache("erik", secure);
    keepWrite({ key: "good" });
    mockFiles.get("unsent-erik")!.set("write:bad", '{"key":"b\u0000');
    expect(keptWrites()).toEqual([{ key: "good" }]);
  });
});

describe("what an older version kept", () => {
  it("is moved from among the queries, once", async () => {
    values.set("laganda.cache-key.erik", "k".repeat(32));
    const bytes = new ArrayBuffer(3);
    mockFiles.set(
      "query-cache-erik",
      new Map<string, unknown>([
        ["queries", "schedule"],
        ["write:attendance-1", '{"key":"attendance-1"}'],
        ["recording:r1", bytes],
      ]),
    );
    const cache = await openAccountCache("erik", secure);
    expect(cache.getItem("queries")).toBe("schedule");
    expect(keptWrites()).toEqual([{ key: "attendance-1" }]);
    expect(keptRecording("r1")).toBe(bytes);
    expect([...mockFiles.get("query-cache-erik")!.keys()]).toEqual(["queries"]);
  });

  it("is not read with a new login's key", async () => {
    mockFiles.set("query-cache-erik", new Map([["write:x", '{"key":"x"}']]));
    await openAccountCache("erik", secure);
    expect(keptWrites()).toEqual([]);
  });
});
