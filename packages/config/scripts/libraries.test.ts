// SPDX-License-Identifier: AGPL-3.0-only
// The list an image carries of what it runs (S.8, ADR 0111): the libraries
// are those OSV-Scanner reads from the lock file, each with where it is used,
// and the exceptions are those of osv-scanner.toml.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { exceptions, libraries, libraryList, nameAndVersion, parseLock } from "./libraries.ts";

const root = new URL("../../../", import.meta.url);
const realLock = readFileSync(new URL("pnpm-lock.yaml", root), "utf8");
const realToml = readFileSync(new URL("osv-scanner.toml", root), "utf8");

// A small workspace: the API uses a shared package; the app another library;
// the tools a third. Versions with peers in brackets, an alias, an optional
// dependency for one platform and a library in two versions.
const LOCK = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true

catalogs:
  default:
    web-server:
      specifier: 4.2.0
      version: 4.2.0

importers:

  .:
    devDependencies:
      test-runner:
        specifier: 'catalog:'
        version: 9.1.0(web-server@4.2.0)

  apps/api:
    dependencies:
      '@example/shared':
        specifier: workspace:*
        version: link:../../packages/shared
      web-server:
        specifier: 'catalog:'
        version: 4.2.0
    devDependencies:
      test-runner:
        specifier: 'catalog:'
        version: 9.1.0(web-server@4.2.0)

  apps/mobile:
    dependencies:
      app-widget:
        specifier: 0.9.1
        version: 0.9.1
      other-name:
        specifier: npm:real-name@2.0.0
        version: real-name@2.0.0

  packages/shared:
    dependencies:
      '@scope/validate':
        specifier: 1.0.0
        version: 1.0.0(peer@3.0.0)
    devDependencies:
      lint-tool:
        specifier: 5.0.0
        version: 5.0.0

packages:

  '@scope/validate@1.0.0':
    resolution: {integrity: sha512-a}
    peerDependencies:
      peer: ^3.0.0

  app-widget@0.9.1:
    resolution: {integrity: sha512-b}

  lint-tool@5.0.0:
    resolution: {integrity: sha512-c}

  native-linux@1.0.0:
    resolution: {integrity: sha512-d}
    os: [linux]

  parser@1.0.0:
    resolution: {integrity: sha512-e}

  parser@2.0.0:
    resolution: {integrity: sha512-f}

  peer@3.0.0:
    resolution: {integrity: sha512-g}

  real-name@2.0.0:
    resolution: {integrity: sha512-h}

  test-runner@9.1.0:
    resolution: {integrity: sha512-i}

  web-server@4.2.0:
    resolution: {integrity: sha512-j}

snapshots:

  '@scope/validate@1.0.0(peer@3.0.0)':
    dependencies:
      parser: 2.0.0
      peer: 3.0.0

  app-widget@0.9.1:
    dependencies:
      parser: 2.0.0

  lint-tool@5.0.0: {}

  native-linux@1.0.0:
    optional: true

  parser@1.0.0: {}

  parser@2.0.0: {}

  peer@3.0.0: {}

  real-name@2.0.0: {}

  test-runner@9.1.0(web-server@4.2.0):
    dependencies:
      parser: 1.0.0
      web-server: 4.2.0

  web-server@4.2.0:
    dependencies:
      parser: 1.0.0
    optionalDependencies:
      native-linux: 1.0.0
`;

describe("the libraries of a lock file", () => {
  it("are the keys of packages:, each with where it is used", () => {
    const starts = { server: ["apps/api"], app: ["apps/mobile"] };
    expect(libraries(parseLock(LOCK), starts)).toEqual([
      // Through the shared package the API uses, with its peer and what it needs.
      { name: "@scope/validate", version: "1.0.0", places: ["server"] },
      { name: "app-widget", version: "0.9.1", places: ["app"] },
      // A development dependency of a package the server uses: not installed in an image.
      { name: "lint-tool", version: "5.0.0", places: ["tools"] },
      // Optional, for one platform: counted, since an image may have it.
      { name: "native-linux", version: "1.0.0", places: ["server"] },
      // Two versions of one library, each where it is.
      { name: "parser", version: "1.0.0", places: ["server"] },
      { name: "parser", version: "2.0.0", places: ["server", "app"] },
      { name: "peer", version: "3.0.0", places: ["server"] },
      // Installed under another name: the library is what it is.
      { name: "real-name", version: "2.0.0", places: ["app"] },
      { name: "test-runner", version: "9.1.0", places: ["tools"] },
      { name: "web-server", version: "4.2.0", places: ["server"] },
    ]);
  });

  it("reads a name and a version from a key, with a scope and with peers", () => {
    expect(nameAndVersion("@scope/validate@1.0.0(peer@3.0.0)")).toEqual({
      name: "@scope/validate",
      version: "1.0.0",
    });
    expect(nameAndVersion("web-server@4.2.0")).toEqual({ name: "web-server", version: "4.2.0" });
  });

  it("refuses a lock file it does not understand", () => {
    expect(() => parseLock("lockfileVersion: '6.0'\n")).toThrow();
    expect(() => parseLock("")).toThrow();
  });
});

describe("the exceptions of osv-scanner.toml", () => {
  it("are read with their reason and last day", () => {
    const toml = `# Why.

[[IgnoredVulns]]
id = "GHSA-aaaa-bbbb-cccc"
ignoreUntil = 2027-01-31
reason = "example 1.0.0: only reads \\"our own\\" files."

[[IgnoredVulns]]
id = "GHSA-dddd-eeee-ffff"
reason = "Never reached."
`;
    expect(exceptions(toml)).toEqual([
      {
        id: "GHSA-aaaa-bbbb-cccc",
        reason: 'example 1.0.0: only reads "our own" files.',
        until: "2027-01-31",
      },
      { id: "GHSA-dddd-eeee-ffff", reason: "Never reached.", until: null },
    ]);
  });

  it("refuses what it does not know, so that no exception of the scanner is left out", () => {
    expect(() => exceptions('[[PackageOverrides]]\nname = "x"\nignore = true\n')).toThrow();
    expect(() => exceptions('[[IgnoredVulns]]\nid = "GHSA-x"\nsomething = 1\n')).toThrow();
    expect(() => exceptions('[[IgnoredVulns]]\nreason = "no id"\n')).toThrow();
    expect(() =>
      exceptions("[[IgnoredVulns]]\nid = 'GHSA-x'\nreason = 'other quotes'\n"),
    ).toThrow();
  });
});

describe("this repository's list", () => {
  const list = libraryList(realLock, realToml);

  it("holds every library of the lock file once, as OSV-Scanner reads it", () => {
    const start = realLock.indexOf("\npackages:\n");
    const end = realLock.indexOf("\nsnapshots:\n");
    const keys = [...realLock.slice(start, end).matchAll(/^ {2}(\S.*):$/gm)].map((m) =>
      m[1]!.replace(/^'|'$/g, ""),
    );
    expect(keys.length).toBeGreaterThan(1000);
    expect(list.libraries.map((l) => `${l.name}@${l.version}`).sort()).toEqual([...keys].sort());
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("says where the well-known ones are used", () => {
    const places = (name: string) => [
      ...new Set(list.libraries.filter((l) => l.name === name).flatMap((l) => l.places)),
    ];
    expect(places("fastify")).toEqual(["server"]);
    expect(places("graphile-worker")).toEqual(["server"]);
    expect(places("next")).toEqual(["server"]);
    expect(places("expo")).toEqual(["app"]);
    expect(places("turbo")).toEqual(["tools"]);
    expect(places("vitest")).toEqual(["tools"]);
    // A production install has it, as a peer of the web framework: so it is said.
    expect(places("@playwright/test")).toEqual(["server"]);
    for (const library of list.libraries) expect(library.places.length).toBeGreaterThan(0);
  });

  it("holds every exception of osv-scanner.toml", () => {
    const ids = [...realToml.matchAll(/^id = "(.+)"$/gm)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(0);
    expect(list.exceptions.map((e) => e.id)).toEqual(ids);
    for (const e of list.exceptions) {
      expect(e.reason.length).toBeGreaterThan(10);
      expect(e.until).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("is the same every time, for the same files", () => {
    expect(JSON.stringify(libraryList(realLock, realToml))).toBe(JSON.stringify(list));
  });
});
