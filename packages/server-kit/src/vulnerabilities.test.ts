// SPDX-License-Identifier: AGPL-3.0-only
// Which advisories concern a version (S.8, ADR 0111): the comparison OSV
// describes and OSV-Scanner makes, on advisories written as OSV writes them.
// A list that is cut off, empty or wrong gives an error and no findings.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { LibraryList } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { SafeFetchError } from "./safe-fetch.ts";
import { inPieces, testAdvisory, testZip, type TestZipFile } from "./testing/zip.ts";
import {
  type Advisory,
  affects,
  compareVersions,
  lookForVulnerabilities,
  readLibraryList,
  severityOf,
  VULNERABILITY_LIST_URL,
  VulnerabilityListError,
  type VulnerabilityListSource,
} from "./vulnerabilities.ts";
import { ZipError } from "./zip-stream.ts";

describe("compareVersions (Semantic Versioning 2.0.0)", () => {
  it("orders the specification's own example", () => {
    const order = [
      "1.0.0-alpha",
      "1.0.0-alpha.1",
      "1.0.0-alpha.beta",
      "1.0.0-beta",
      "1.0.0-beta.2",
      "1.0.0-beta.11",
      "1.0.0-rc.1",
      "1.0.0",
      "1.0.1",
      "1.2.0",
      "1.10.0",
      "2.0.0",
      "10.0.0",
    ];
    for (let i = 0; i < order.length; i += 1) {
      for (let j = 0; j < order.length; j += 1) {
        expect(compareVersions(order[i]!, order[j]!), `${order[i]} ? ${order[j]}`).toBe(
          Math.sign(i - j),
        );
      }
    }
  });

  it("leaves build metadata out, and reads short and prefixed versions", () => {
    expect(compareVersions("1.0.0+build.5", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.0-rc.1+x", "1.0.0-rc.1")).toBe(0);
    expect(compareVersions("1.2", "1.2.0")).toBe(0);
    expect(compareVersions("v1.2.3", "1.2.3")).toBe(0);
    expect(compareVersions("1.2.3", "1.2.3-0")).toBe(1);
    expect(compareVersions("0.0.0-0", "0")).toBe(-1);
  });
});

const ranged = (events: Record<string, string>[], more: Record<string, unknown> = {}): Advisory =>
  JSON.parse(testAdvisory("GHSA-test", "lib", events, more).data as string) as Advisory;

describe("affects (OSV's evaluation)", () => {
  it.each<[string, Record<string, string>[], Record<string, boolean>, string | null]>([
    [
      "introduced 0, fixed",
      [{ introduced: "0" }, { fixed: "4.17.21" }],
      { "0.0.1": true, "4.17.20": true, "4.17.21": false, "5.0.0": false, "4.17.21-rc.1": true },
      "4.17.21",
    ],
    [
      "introduced later, fixed",
      [{ introduced: "2.0.0" }, { fixed: "2.3.1" }],
      { "1.9.9": false, "2.0.0": true, "2.3.0": true, "2.3.1": false, "2.0.0-beta.1": false },
      "2.3.1",
    ],
    [
      "no fix yet",
      [{ introduced: "1.0.0" }],
      { "0.9.0": false, "1.0.0": true, "99.0.0": true },
      null,
    ],
    [
      "last affected (inclusive)",
      [{ introduced: "0" }, { last_affected: "3.1.4" }],
      { "3.1.4": true, "3.1.5": false, "1.0.0": true },
      null,
    ],
    [
      "two spans in one range, events in any order",
      [{ fixed: "2.5.0" }, { introduced: "1.0.0" }, { fixed: "1.4.2" }, { introduced: "2.0.0" }],
      {
        "0.5.0": false,
        "1.0.0": true,
        "1.4.1": true,
        "1.4.2": false,
        "1.9.0": false,
        "2.0.0": true,
        "2.4.9": true,
        "2.5.0": false,
      },
      null,
    ],
    [
      "a limit ends the range without being a fix",
      [{ introduced: "1.0.0" }, { limit: "2.0.0" }],
      { "1.5.0": true, "2.0.0": false, "3.0.0": false },
      null,
    ],
  ])("%s", (_, events, versions, fixedIn) => {
    const advisory = ranged(events);
    for (const [version, affected] of Object.entries(versions)) {
      expect(affects(advisory, "lib", version) !== null, version).toBe(affected);
    }
    if (fixedIn !== null) {
      const first = Object.entries(versions).find(([, affected]) => affected)![0];
      expect(affects(advisory, "lib", first)?.fixedIn).toMatch(/\d/);
    }
  });

  it("says which version fixes the span the version is in", () => {
    const advisory = ranged([
      { introduced: "1.0.0" },
      { fixed: "1.4.2" },
      { introduced: "2.0.0" },
      { fixed: "2.5.0" },
    ]);
    expect(affects(advisory, "lib", "1.2.0")).toEqual({ fixedIn: "1.4.2" });
    expect(affects(advisory, "lib", "2.2.0")).toEqual({ fixedIn: "2.5.0" });
    expect(affects(ranged([{ introduced: "0" }]), "lib", "1.0.0")).toEqual({ fixedIn: null });
  });

  it("counts a listed version, and either of several ranges", () => {
    const listed: Advisory = {
      id: "MAL-test",
      affected: [{ package: { ecosystem: "npm", name: "lib" }, versions: ["1.0.1", "1.0.3"] }],
    };
    expect(affects(listed, "lib", "1.0.1")).toEqual({ fixedIn: null });
    expect(affects(listed, "lib", "1.0.2")).toBeNull();
    const both: Advisory = {
      id: "GHSA-test",
      affected: [
        {
          package: { ecosystem: "npm", name: "lib" },
          ranges: [{ type: "SEMVER", events: [{ introduced: "1.0.0" }, { fixed: "1.1.0" }] }],
        },
        {
          package: { ecosystem: "npm", name: "lib" },
          ranges: [{ type: "SEMVER", events: [{ introduced: "3.0.0" }, { fixed: "3.0.5" }] }],
          versions: ["2.9.9"],
        },
      ],
    };
    expect(affects(both, "lib", "1.0.5")).toEqual({ fixedIn: "1.1.0" });
    expect(affects(both, "lib", "3.0.4")).toEqual({ fixedIn: "3.0.5" });
    expect(affects(both, "lib", "2.9.9")).toEqual({ fixedIn: null });
    expect(affects(both, "lib", "2.0.0")).toBeNull();
  });

  it("does not count another library, another ecosystem or a range of commits", () => {
    const advisory = ranged([{ introduced: "0" }]);
    expect(affects(advisory, "lib2", "1.0.0")).toBeNull();
    expect(affects(advisory, "LIB", "1.0.0")).toBeNull();
    const other = { ...advisory } as { affected: { package: { ecosystem: string } }[] };
    other.affected = [
      { ...other.affected[0]!, package: { ecosystem: "PyPI", name: "lib" } as never },
    ];
    expect(affects(other as Advisory, "lib", "1.0.0")).toBeNull();
    const commits: Advisory = {
      id: "GHSA-test",
      affected: [
        {
          package: { ecosystem: "npm", name: "lib" },
          ranges: [{ type: "GIT", events: [{ introduced: "0" }] }],
        },
      ],
    };
    expect(affects(commits, "lib", "1.0.0")).toBeNull();
  });
});

describe("severityOf", () => {
  it("is the advisory's own word; malicious code is critical; no word is unknown", () => {
    expect(severityOf({ id: "GHSA-a", database_specific: { severity: "CRITICAL" } })).toBe(
      "critical",
    );
    expect(severityOf({ id: "GHSA-a", database_specific: { severity: "HIGH" } })).toBe("high");
    expect(severityOf({ id: "GHSA-a", database_specific: { severity: "MODERATE" } })).toBe(
      "moderate",
    );
    expect(severityOf({ id: "GHSA-a", database_specific: { severity: "low" } })).toBe("low");
    expect(severityOf({ id: "MAL-2026-1" })).toBe("critical");
    expect(severityOf({ id: "GHSA-a" })).toBe("unknown");
    expect(severityOf({ id: "GHSA-a", database_specific: { severity: "SOMETHING" } })).toBe(
      "unknown",
    );
  });
});

// --- The whole look ------------------------------------------------------------

const LIBRARIES: LibraryList = {
  format: 1,
  libraries: [
    { name: "web-server", version: "4.2.0", places: ["server"] },
    { name: "parser", version: "1.0.0", places: ["server"] },
    { name: "parser", version: "2.0.0", places: ["server", "app"] },
    { name: "@scope/validate", version: "1.0.0", places: ["app"] },
    { name: "test-runner", version: "9.1.0", places: ["tools"] },
    { name: "fine", version: "1.0.0", places: ["server"] },
  ],
  exceptions: [
    { id: "GHSA-judged", reason: "parser 1.0.0: only our own files.", until: "2027-06-30" },
    { id: "CVE-2026-0007", reason: "By its other name.", until: null },
  ],
};

const LIST: TestZipFile[] = [
  testAdvisory("GHSA-server", "web-server", [{ introduced: "4.0.0" }, { fixed: "4.2.1" }], {
    aliases: ["CVE-2026-0001"],
    summary: "A crafted request stops the server",
  }),
  // Fixed before our version.
  testAdvisory("GHSA-old", "web-server", [{ introduced: "0" }, { fixed: "4.0.0" }]),
  // Both versions of the library; one is judged.
  testAdvisory("GHSA-judged", "parser", [{ introduced: "0" }, { fixed: "3.0.0" }], {
    database_specific: { severity: "CRITICAL" },
  }),
  // Judged by another name of the advisory.
  testAdvisory("GHSA-alias", "@scope/validate", [{ introduced: "0" }], {
    aliases: ["CVE-2026-0007"],
    database_specific: { severity: "MODERATE" },
  }),
  // Taken back: does not count.
  testAdvisory("GHSA-withdrawn", "fine", [{ introduced: "0" }], {
    withdrawn: "2026-11-01T00:00:00Z",
  }),
  // A library nobody here has, also one whose name only begins like ours.
  testAdvisory("GHSA-other", "web-server-extra", [{ introduced: "0" }]),
  testAdvisory("MAL-2026-1", "evil-package", [{ introduced: "0" }]),
  // Malicious code under a name we have: critical, no word of its own.
  testAdvisory("MAL-2026-2", "test-runner", [{ introduced: "9.1.0" }, { fixed: "9.1.1" }], {
    database_specific: {},
  }),
  { name: "readme.txt", data: "not an advisory" },
];

const from =
  (archive: Buffer): VulnerabilityListSource =>
  (consume) =>
    consume(inPieces(archive, 700));

describe("lookForVulnerabilities", () => {
  it("keeps what concerns our libraries, and nothing else", async () => {
    for (const options of [{}, { descriptors: true }, { zip64: true }]) {
      const look = await lookForVulnerabilities(LIBRARIES, from(testZip(LIST, options)));
      expect(look.advisories).toBe(8);
      expect(look.librariesCompared).toBe(6);
      expect(look.findings).toEqual([
        {
          advisory: "GHSA-server",
          aliases: ["CVE-2026-0001"],
          library: "web-server",
          version: "4.2.0",
          severity: "high",
          places: ["server"],
          summary: "A crafted request stops the server",
          fixedIn: "4.2.1",
          judgement: null,
        },
        {
          advisory: "GHSA-judged",
          aliases: [],
          library: "parser",
          version: "1.0.0",
          severity: "critical",
          places: ["server"],
          summary: "About parser",
          fixedIn: "3.0.0",
          judgement: { reason: "parser 1.0.0: only our own files.", until: "2027-06-30" },
        },
        {
          advisory: "GHSA-judged",
          aliases: [],
          library: "parser",
          version: "2.0.0",
          severity: "critical",
          places: ["server", "app"],
          summary: "About parser",
          fixedIn: "3.0.0",
          judgement: { reason: "parser 1.0.0: only our own files.", until: "2027-06-30" },
        },
        {
          advisory: "GHSA-alias",
          aliases: ["CVE-2026-0007"],
          library: "@scope/validate",
          version: "1.0.0",
          severity: "moderate",
          places: ["app"],
          summary: "About @scope/validate",
          fixedIn: null,
          judgement: { reason: "By its other name.", until: null },
        },
        {
          advisory: "MAL-2026-2",
          aliases: [],
          library: "test-runner",
          version: "9.1.0",
          severity: "critical",
          places: ["tools"],
          summary: "About test-runner",
          fixedIn: "9.1.1",
          judgement: null,
        },
      ]);
    }
  });

  it("finds a library whose name is written with spaces or an escape in the file", async () => {
    const spaced = {
      name: "GHSA-spaced.json",
      data: `{"id" : "GHSA-spaced", "affected": [{"package": {"ecosystem": "npm", "name" :\n "web-server"}, "ranges": [{"type": "SEMVER", "events": [{"introduced": "0"}]}]}]}`,
    };
    const escaped = {
      name: "GHSA-escaped.json",
      data: String.raw`{"id":"GHSA-escaped","affected":[{"package":{"ecosystem":"npm","name":"@scope\/validate"},"versions":["1.0.0"]}]}`,
    };
    const look = await lookForVulnerabilities(LIBRARIES, from(testZip([spaced, escaped])));
    expect(look.findings.map((f) => [f.advisory, f.library, f.severity])).toEqual([
      ["GHSA-spaced", "web-server", "unknown"],
      ["GHSA-escaped", "@scope/validate", "unknown"],
    ]);
  });

  it("a list that is cut off, empty or wrong is an error, whatever was read before", async () => {
    const archive = testZip(LIST);
    for (const at of [0, 100, 1000, archive.length - 100, archive.length - 1]) {
      await expect(
        lookForVulnerabilities(LIBRARIES, from(archive.subarray(0, at))),
        `cut at ${at}`,
      ).rejects.toThrow(ZipError);
    }
    await expect(lookForVulnerabilities(LIBRARIES, from(testZip([])))).rejects.toThrow(ZipError);
    await expect(
      lookForVulnerabilities(LIBRARIES, from(Buffer.from("<html>Service unavailable</html>"))),
    ).rejects.toThrow(ZipError);
    // A file that names a library of ours and is not an advisory.
    for (const data of [
      '{"name":"web-server"',
      '{"name":"web-server"}',
      '[{"name":"web-server"}]',
    ]) {
      await expect(
        lookForVulnerabilities(LIBRARIES, from(testZip([...LIST, { name: "x.json", data }]))),
        data,
      ).rejects.toThrow(VulnerabilityListError);
    }
  });

  it("passes on what the fetch says: too large, too slow, not there", async () => {
    for (const code of ["too_large", "timeout", "network"] as const) {
      const source: VulnerabilityListSource = () => Promise.reject(new SafeFetchError(code, code));
      await expect(lookForVulnerabilities(LIBRARIES, source)).rejects.toMatchObject({ code });
    }
  });

  it("refuses more findings than can be right", async () => {
    const versions = Array.from({ length: 5001 }, (_, i) => ({
      name: "web-server",
      version: `1.0.${i}`,
      places: ["server" as const],
    }));
    const everything = testZip([testAdvisory("GHSA-all", "web-server", [{ introduced: "0" }])]);
    await expect(
      lookForVulnerabilities({ ...LIBRARIES, libraries: versions }, from(everything)),
    ).rejects.toThrow(VulnerabilityListError);
  });
});

describe("the list's address", () => {
  it("is one fixed address over HTTPS with nothing of ours in it", () => {
    const url = new URL(VULNERABILITY_LIST_URL);
    expect(url.protocol).toBe("https:");
    expect(url.search).toBe("");
    expect(url.pathname).toBe("/npm/all.zip");
  });
});

describe("readLibraryList", () => {
  it("finds the image's list above where the process runs, and says when there is none", () => {
    const dir = mkdtempSync(join(tmpdir(), "libraries-"));
    try {
      expect(readLibraryList(dir)).toBeNull();
      writeFileSync(join(dir, "libraries.json"), JSON.stringify(LIBRARIES));
      expect(readLibraryList(dir)).toEqual(LIBRARIES);
      expect(readLibraryList(join(dir, "apps", "worker"))).toEqual(LIBRARIES);
      writeFileSync(join(dir, "libraries.json"), JSON.stringify({ format: 2 }));
      expect(() => readLibraryList(dir)).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
