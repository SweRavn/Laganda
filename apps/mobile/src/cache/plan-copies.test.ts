// SPDX-License-Identifier: AGPL-3.0-only
// The copy of a development plan (P3.41): one file at a time, handed to the
// phone's own sheet, with nothing of the plan or the person in its name.
import { shareAsync } from "expo-sharing";

import { clearPlanCopies, sharePlanCopy } from "./plan-copies.ts";

/** The phone's files: address → text. */
const mockDisk = new Map<string, string>();
jest.mock("expo-sharing", () => ({ shareAsync: jest.fn(() => Promise.resolve()) }));
jest.mock("expo-file-system", () => {
  const join = (parts: (string | { uri: string })[]) =>
    parts.map((p) => (typeof p === "string" ? p : p.uri).replace(/\/$/, "")).join("/");
  return {
    Paths: { cache: { uri: "file:///cache/" } },
    File: class {
      uri: string;
      constructor(...parts: (string | { uri: string })[]) {
        this.uri = join(parts);
      }
      create() {
        mockDisk.set(this.uri, "");
      }
      write(text: string) {
        mockDisk.set(this.uri, text);
      }
    },
    Directory: class {
      uri: string;
      constructor(...parts: (string | { uri: string })[]) {
        this.uri = join(parts);
      }
      get exists() {
        return mockDisk.has(this.uri);
      }
      create() {
        mockDisk.set(this.uri, "");
      }
      delete() {
        for (const uri of mockDisk.keys()) if (uri.startsWith(this.uri)) mockDisk.delete(uri);
      }
    },
  };
});

it("replaces the copy before it, and is deleted", async () => {
  await sharePlanCopy("Min plan");
  await sharePlanCopy("Min plan, senare");
  const files = [...mockDisk].filter(([, text]) => text !== "");
  expect(files).toEqual([["file:///cache/plan-copies/plan.txt", "Min plan, senare"]]);
  expect(shareAsync).toHaveBeenLastCalledWith(
    "file:///cache/plan-copies/plan.txt",
    expect.objectContaining({ mimeType: "text/plain" }),
  );
  clearPlanCopies();
  expect(mockDisk.size).toBe(0);
});
