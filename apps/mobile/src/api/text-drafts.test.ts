// SPDX-License-Identifier: AGPL-3.0-only
// Texts that are kept on the phone until they are sent (P3.28 part D), in the
// account's store as it is.
import { act, renderHook } from "@testing-library/react-native";

import {
  keepTextPicture,
  keptTextDraft,
  keptTextPicture,
  openAccountCache,
} from "../cache/account-cache.ts";
import { tidyTextDrafts, useTextDraft } from "./text-drafts.ts";

jest.mock("expo-crypto", () => ({
  getRandomBytes: (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 37) % 256),
}));
jest.mock("expo-sharing", () => ({ shareAsync: jest.fn() }));
jest.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///cache/" } },
  Directory: class {
    exists = false;
  },
}));

const EMPTY = { title: "", body: "" };
const open = (from = EMPTY) => renderHook(() => useTextDraft("new", from)).result;
const bytes = () => new Uint8Array([1, 2]).buffer;

beforeEach(async () => {
  const values = new Map<string, string>();
  await openAccountCache("me", {
    get: (key) => Promise.resolve(values.get(key) ?? null),
    set: (key, value) => Promise.resolve(void values.set(key, value)),
    delete: (key) => Promise.resolve(void values.delete(key)),
  });
});

it("is there again when the app was closed, and nothing is left when it was sent", () => {
  const first = open();
  expect(first.current.restored).toBe(false);
  keepTextPicture("a", bytes());
  act(() => first.current.change({ body: "Hej" }));
  act(() => first.current.addPicture({ id: "a", size: 2 }));
  act(() => first.current.change({ title: "Hallen" }));
  act(() => first.current.sentPicture("a", "b"));
  const second = open();
  expect(second.current).toMatchObject({
    draft: { title: "Hallen", body: "Hej" },
    pictures: [{ id: "a", size: 2, sentAs: "b", sentAt: expect.any(Number) as number }],
    restored: true,
    outdated: false,
  });
  act(() => second.current.clear());
  expect(keptTextDraft("new")).toBeNull();
  expect(keptTextPicture("a")).toBeNull();
  // Something that was still on its way then does not bring it back.
  act(() => second.current.change({ body: "Hej igen" }));
  expect(keptTextDraft("new")).toBeNull();
});

it("is nothing when everything was taken back", () => {
  const writing = open();
  act(() => writing.current.change({ body: "a" }));
  act(() => writing.current.change({ body: "" }));
  expect(keptTextDraft("new")).toBeNull();
});

it("goes after a month, and pictures that no draft has go at the start", () => {
  const writing = open();
  keepTextPicture("a", bytes());
  keepTextPicture("b", bytes());
  act(() => writing.current.addPicture({ id: "a", size: 2 }));
  tidyTextDrafts();
  expect([keptTextPicture("a"), keptTextPicture("b")].map(Boolean)).toEqual([true, false]);
  const later = Date.now() + 31 * 86_400_000;
  const clock = jest.spyOn(Date, "now").mockReturnValue(later);
  tidyTextDrafts();
  clock.mockRestore();
  expect(keptTextDraft("new")).toBeNull();
  expect(keptTextPicture("a")).toBeNull();
});
