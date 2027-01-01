// SPDX-License-Identifier: AGPL-3.0-only
// What an image runs (S.8, ADR 0111): every library of the lock file with its
// version and where it is used (on the server, in the app, or only in tools),
// and what we have judged about known vulnerabilities (`osv-scanner.toml`).
// Written into the images when they are built (`write-libraries.ts`); the
// worker compares it with the open database of vulnerabilities every night.
//
// The libraries are the keys of the lock file's `packages:`, which is what
// OSV-Scanner reads in the Security workflow: the same lock file gives the same
// list. Where each is used follows what is installed where: an image installs
// `pnpm install --prod --filter "<app>..."` (Dockerfile), that is the
// production dependencies of the app and of every workspace package it uses.
//
// Only node's own modules here: the images run it before anything is installed.

/** Where a library is used; `tools` is everything that neither an image nor the app has. */
export type Place = "server" | "app" | "tools";

export interface Library {
  name: string;
  version: string;
  places: Place[];
}

export interface Exception {
  id: string;
  reason: string;
  until: string | null;
}

export interface LibraryList {
  format: 1;
  libraries: Library[];
  exceptions: Exception[];
}

type Versions = Map<string, string>;

interface Importer {
  dependencies: Versions;
  devDependencies: Versions;
  optionalDependencies: Versions;
}

export interface Lock {
  importers: Map<string, Importer>;
  /** `name@version`, as OSV-Scanner reads them. */
  packages: string[];
  /** By `name@version(peers)`: what each installed library brings with it. */
  snapshots: Map<string, { dependencies: Versions; optionalDependencies: Versions }>;
}

/** What `--filter "<app>..."` starts from in the images (Dockerfile), and the app's own package. */
export const PLACES: Record<Exclude<Place, "tools">, readonly string[]> = {
  // The api, worker, web and updates images, and the tools image (`@laganda/ops`).
  server: ["apps/api", "apps/worker", "apps/web", "apps/updates", "packages/ops"],
  app: ["apps/mobile"],
};

const unquote = (text: string): string => {
  const trimmed = text.trim();
  const quoted = /^'(.*)'$/.exec(trimmed) ?? /^"(.*)"$/.exec(trimmed);
  return quoted ? quoted[1]! : trimmed;
};

/** `  key: value` at exactly this indentation: the key, and the value ("" for a map that follows). */
function entry(line: string, indent: number): [string, string] | null {
  if (!line.startsWith(" ".repeat(indent)) || line[indent] === " " || line.trim() === "") {
    return null;
  }
  const text = line.slice(indent);
  // A quoted key may hold ": " (it does not in practice); a plain one ends at the first ":".
  const quoted = /^('[^']*'|"[^"]*"):(.*)$/.exec(text);
  const plain = /^([^:\s][^:]*):(.*)$/.exec(text);
  const found = quoted ?? plain;
  if (!found) return null;
  return [unquote(found[1]!), found[2]!.trim()];
}

/**
 * The three parts of pnpm's lock file (version 9) that say what is installed.
 * pnpm writes the file itself, always in the same form: two spaces a level,
 * a name per line. Anything else is an error, never a shorter list.
 */
export function parseLock(text: string): Lock {
  const lines = text.split(/\r?\n/);
  const version = /^lockfileVersion: '?(\d+)/.exec(lines[0] ?? "")?.[1];
  if (version !== "9") throw new Error(`pnpm-lock.yaml: lockfileVersion 9 expected, ${version}`);

  const lock: Lock = { importers: new Map(), packages: [], snapshots: new Map() };
  let section = "";
  let importer: Importer | undefined;
  let snapshot: { dependencies: Versions; optionalDependencies: Versions } | undefined;
  let kind: Versions | undefined;
  let name = "";

  for (const line of lines) {
    if (/^\S/.test(line)) {
      section = line.replace(/:.*$/, "");
      importer = snapshot = kind = undefined;
      continue;
    }
    if (section === "packages") {
      const found = entry(line, 2);
      if (found) lock.packages.push(found[0]);
    } else if (section === "importers") {
      const project = entry(line, 2);
      if (project) {
        importer = {
          dependencies: new Map(),
          devDependencies: new Map(),
          optionalDependencies: new Map(),
        };
        lock.importers.set(project[0], importer);
        kind = undefined;
        continue;
      }
      const group = entry(line, 4);
      if (group && importer) {
        kind = importer[group[0] as keyof Importer];
        continue;
      }
      const dependency = entry(line, 6);
      if (dependency) {
        name = dependency[0];
        continue;
      }
      const field = entry(line, 8);
      if (field?.[0] === "version" && kind) kind.set(name, unquote(field[1]));
    } else if (section === "snapshots") {
      const key = entry(line, 2);
      if (key) {
        snapshot = { dependencies: new Map(), optionalDependencies: new Map() };
        lock.snapshots.set(key[0], snapshot);
        kind = undefined;
        continue;
      }
      const group = entry(line, 4);
      if (group && snapshot) {
        kind =
          group[0] === "dependencies" || group[0] === "optionalDependencies"
            ? snapshot[group[0]]
            : undefined;
        continue;
      }
      const dependency = entry(line, 6);
      if (dependency && kind) kind.set(dependency[0], unquote(dependency[1]));
    }
  }
  if (lock.importers.size === 0 || lock.packages.length === 0 || lock.snapshots.size === 0) {
    throw new Error("pnpm-lock.yaml: importers, packages or snapshots are missing");
  }
  return lock;
}

/** `name@version(peers)` → name and version; scoped names begin with "@". */
export function nameAndVersion(key: string): { name: string; version: string } {
  const base = key.replace(/\(.*$/, "");
  const at = base.indexOf("@", 1);
  if (at === -1) throw new Error(`pnpm-lock.yaml: no version in "${key}"`);
  return { name: base.slice(0, at), version: base.slice(at + 1) };
}

/** `apps/api` + `link:../../packages/db` → `packages/db`. */
function linked(from: string, link: string): string {
  const parts = from === "." ? [] : from.split("/");
  for (const part of link.slice("link:".length).split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/") || ".";
}

/** The libraries that `pnpm install --prod --filter "<root>..."` installs, by their key in `snapshots`. */
export function installedFor(lock: Lock, roots: readonly string[]): Set<string> {
  // Every workspace package the roots use, whatever the kind of dependency.
  const projects = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const path = queue.pop()!;
    if (projects.has(path)) continue;
    const importer = lock.importers.get(path);
    if (!importer) throw new Error(`pnpm-lock.yaml: no importer "${path}"`);
    projects.add(path);
    for (const versions of Object.values(importer) as Versions[]) {
      for (const version of versions.values()) {
        if (version.startsWith("link:")) queue.push(linked(path, version));
      }
    }
  }

  const installed = new Set<string>();
  const keys: string[] = [];
  const add = (name: string, version: string) => {
    if (version.startsWith("link:")) return;
    // An alias ("string-width-cjs": "string-width@4.2.3") names the library itself.
    const key = lock.snapshots.has(`${name}@${version}`) ? `${name}@${version}` : version;
    if (!lock.snapshots.has(key)) {
      throw new Error(`pnpm-lock.yaml: "${name}@${version}" is not among the snapshots`);
    }
    if (!installed.has(key)) {
      installed.add(key);
      keys.push(key);
    }
  };
  for (const path of projects) {
    const importer = lock.importers.get(path)!;
    for (const [name, version] of importer.dependencies) add(name, version);
    for (const [name, version] of importer.optionalDependencies) add(name, version);
  }
  while (keys.length > 0) {
    const snapshot = lock.snapshots.get(keys.pop()!)!;
    for (const [name, version] of snapshot.dependencies) add(name, version);
    for (const [name, version] of snapshot.optionalDependencies) add(name, version);
  }
  return installed;
}

/** Every library of the lock file, with where it is used. */
export function libraries(lock: Lock, starts: typeof PLACES = PLACES): Library[] {
  const used = new Map<string, Set<Place>>();
  for (const place of ["server", "app"] as const) {
    for (const key of installedFor(lock, starts[place])) {
      const { name, version } = nameAndVersion(key);
      const id = `${name}@${version}`;
      used.set(id, (used.get(id) ?? new Set()).add(place));
    }
  }
  return lock.packages
    .map((key) => {
      const { name, version } = nameAndVersion(key);
      const places = used.get(`${name}@${version}`);
      return {
        name,
        version,
        places: places
          ? (["server", "app"] as const).filter((p) => places.has(p))
          : (["tools"] as Place[]),
      };
    })
    .sort((a, b) =>
      a.name === b.name ? (a.version < b.version ? -1 : 1) : a.name < b.name ? -1 : 1,
    );
}

/**
 * The exceptions of `osv-scanner.toml`: `[[IgnoredVulns]]` with `id`,
 * `ignoreUntil` and `reason`. Anything else in the file is an error, so that a
 * judgement written in another way is not left out without anybody noticing.
 */
export function exceptions(toml: string): Exception[] {
  const found: Exception[] = [];
  let current: Partial<Record<"id" | "reason" | "ignoreUntil", string>> | undefined;
  const close = () => {
    if (!current) return;
    if (!current.id || !current.reason) {
      throw new Error(`osv-scanner.toml: an exception needs an id and a reason (${current.id})`);
    }
    found.push({ id: current.id, reason: current.reason, until: current.ignoreUntil ?? null });
  };
  for (const [index, raw] of toml.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const where = `osv-scanner.toml:${index + 1}`;
    if (line.startsWith("[")) {
      close();
      if (line !== "[[IgnoredVulns]]") throw new Error(`${where}: "${line}" is not understood`);
      current = {};
      continue;
    }
    const pair = /^(id|reason|ignoreUntil)\s*=\s*(.+)$/.exec(line);
    if (!pair || !current) throw new Error(`${where}: not understood`);
    const [, key, value] = pair as unknown as [string, "id" | "reason" | "ignoreUntil", string];
    if (key === "ignoreUntil") {
      // A day, or a time on that day.
      const day = /^(\d{4}-\d{2}-\d{2})([T ][0-9:.Zz+-]+)?$/.exec(value);
      if (!day) throw new Error(`${where}: ignoreUntil is not a date`);
      current.ignoreUntil = day[1]!;
    } else {
      if (!/^"(?:[^"\\]|\\["\\nt])*"$/.test(value)) {
        throw new Error(`${where}: ${key} is not a string on one line`);
      }
      current[key] = JSON.parse(value) as string;
    }
  }
  close();
  return found;
}

export function libraryList(lock: string, toml: string): LibraryList {
  return { format: 1, libraries: libraries(parseLock(lock)), exceptions: exceptions(toml) };
}
