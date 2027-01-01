// SPDX-License-Identifier: AGPL-3.0-only
// The zip reader of the list of known vulnerabilities (S.8): what it reads,
// and that an archive which is cut off, too large or wrong is an error and
// never a shorter list.

import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { inPieces, testZip, type TestZipOptions } from "./testing/zip.ts";
import { readZip, ZipError, type ZipErrorCode } from "./zip-stream.ts";

const LIMITS = { maxEntryBytes: 200_000, maxEntries: 100 };

const FILES = [
  { name: "a.json", data: '{"id":"A"}' },
  { name: "empty.json", data: "" },
  // Larger than a piece, and than what the reader asks for at a time.
  { name: "large.json", data: "x".repeat(150_000) },
  { name: "noise.bin", data: randomBytes(70_000) },
  { name: "å.json", data: "ö" },
];

async function read(archive: Buffer, size = 1000, limits = LIMITS) {
  const files: { name: string; data: string }[] = [];
  for await (const entry of readZip(inPieces(archive, size), limits)) {
    files.push({ name: entry.name, data: entry.data.toString("base64") });
  }
  return files;
}

async function failure(archive: Buffer, limits = LIMITS): Promise<ZipErrorCode | "read"> {
  try {
    await read(archive, 1000, limits);
    return "read";
  } catch (error) {
    expect(error).toBeInstanceOf(ZipError);
    return (error as ZipError).code;
  }
}

const expected = FILES.map((f) => ({
  name: f.name,
  data: Buffer.from(f.data).toString("base64"),
}));

describe("readZip", () => {
  it.each<[string, TestZipOptions]>([
    ["deflated, sizes first", {}],
    ["deflated, sizes after each file (data descriptors)", { descriptors: true }],
    ["stored", { stored: true }],
    ["a 64-bit end, as the real list has", { zip64: true }],
  ])("reads an archive: %s", async (_, options) => {
    const archive = testZip(FILES, options);
    expect(await read(archive)).toEqual(expected);
    // However it arrives: a byte at a time at the seams, or all at once.
    expect(await read(archive, 7)).toEqual(expected);
    expect(await read(archive, archive.length)).toEqual(expected);
  });

  it("reads an archive with nothing in it as nothing", async () => {
    expect(await read(testZip([]))).toEqual([]);
  });

  it.each<[string, TestZipOptions]>([
    ["sizes first", {}],
    ["data descriptors", { descriptors: true }],
  ])("an archive that is cut off anywhere is an error, never a shorter list: %s", async (_, o) => {
    const archive = testZip(FILES, o);
    expect(archive.length).toBeGreaterThan(70_000);
    const cuts = [0, 1, 29, 31, 40, 60, 500, 1000, 5000, 40_000];
    for (let at = archive.length - 1; at > archive.length - 400; at -= 1) cuts.push(at);
    for (const at of cuts) {
      const code = await failure(archive.subarray(0, at));
      expect(code, `cut at ${at}`).not.toBe("read");
    }
    expect(await failure(archive.subarray(0, 40))).toBe("cut_off");
    expect(await failure(archive.subarray(0, archive.length - 1))).toBe("cut_off");
  });

  it("gives the files it has read before it finds the fault, so whoever reads waits for the end", async () => {
    const archive = testZip(FILES);
    const names: string[] = [];
    await expect(async () => {
      for await (const e of readZip(inPieces(archive.subarray(0, archive.length - 30)), LIMITS)) {
        names.push(e.name);
      }
    }).rejects.toThrow(ZipError);
    expect(names).toEqual(FILES.map((f) => f.name));
  });

  it("refuses a file that is too large, whether the size is said or not", async () => {
    const limits = { maxEntryBytes: 100_000, maxEntries: 100 };
    expect(await failure(testZip(FILES), limits)).toBe("too_large");
    expect(await failure(testZip(FILES, { descriptors: true }), limits)).toBe("too_large");
    expect(await failure(testZip(FILES, { stored: true }), limits)).toBe("too_large");
    // Packed small, unpacked large.
    const bomb = [{ name: "zeros", data: Buffer.alloc(5_000_000) }];
    expect(await failure(testZip(bomb))).toBe("too_large");
    expect(await failure(testZip(bomb, { descriptors: true }))).toBe("too_large");
  });

  it("refuses more files than allowed", async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `${i}.json`, data: "{}" }));
    expect(await failure(testZip(many), { maxEntryBytes: 1000, maxEntries: 11 })).toBe("too_large");
    expect(await failure(testZip(many), { maxEntryBytes: 1000, maxEntries: 12 })).toBe("read");
  });

  it("refuses stored files without a size before them: where one ends cannot be known", async () => {
    expect(await failure(testZip(FILES, { stored: true, descriptors: true }))).toBe("format");
    // An empty one is told from what follows.
    const empty = testZip([{ name: "empty", data: "" }], { stored: true, descriptors: true });
    expect(await read(empty)).toEqual([{ name: "empty", data: "" }]);
  });

  it("refuses a wrong checksum", async () => {
    expect(await failure(testZip(FILES, { wrongChecksum: "large.json" }))).toBe("format");
    expect(await failure(testZip(FILES, { wrongChecksum: "large.json", descriptors: true }))).toBe(
      "format",
    );
  });

  it("refuses an archive whose table of contents lists another number of files", async () => {
    expect(await failure(testZip(FILES, { listed: FILES.length + 1 }))).toBe("format");
    expect(await failure(testZip(FILES, { listed: FILES.length - 1, zip64: true }))).toBe("format");
  });

  it("refuses what is not a zip archive, and what follows one", async () => {
    expect(await failure(Buffer.from("<html>Not found</html>".repeat(10)))).toBe("format");
    expect(await failure(Buffer.concat([testZip(FILES), Buffer.from("more")]))).toBe("format");
    const damaged = Buffer.from(testZip(FILES.slice(0, 1)));
    damaged.writeUInt16LE(0x1, 6); // says it is encrypted
    expect(await failure(damaged)).toBe("format");
  });
});
