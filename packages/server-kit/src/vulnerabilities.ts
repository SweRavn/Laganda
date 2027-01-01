// SPDX-License-Identifier: AGPL-3.0-only
// Which known vulnerabilities the libraries of this version have (S.8,
// ADR 0111). The open database of vulnerabilities (OSV) publishes everything it
// knows about npm's libraries as one archive; it is read as it arrives and
// compared here with the list the image carries. Nothing is asked about any
// library, so nobody learns what this server runs.
//
// The comparison is the one OSV describes (https://ossf.github.io/osv-schema/,
// "Evaluation") and OSV-Scanner makes: a version is affected when it is one of
// the advisory's listed versions or lies in one of its ranges; withdrawn
// advisories do not count. The same lock file then gives the same findings as
// the Security workflow.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  LIBRARY_LIST_FILE,
  type LibraryList,
  LibraryListSchema,
  type LibraryPlace,
  type VulnerabilitySeverity,
} from "@laganda/shared";

import { safeFetchStream } from "./safe-fetch.ts";
import { readZip, type ZipEntry, ZipError } from "./zip-stream.ts";

/**
 * Everything OSV knows about npm's libraries, one file per advisory. A fixed
 * address and no setting: the request is the same from every installation and
 * says nothing about the one that makes it.
 */
export const VULNERABILITY_LIST_URL =
  "https://osv-vulnerabilities.storage.googleapis.com/npm/all.zip";

/**
 * The list was 226 MB with 235,000 advisories in January 2027 (the largest
 * 1.1 MB). Four times that is still read; beyond it something is wrong.
 */
export const VULNERABILITY_LIST_LIMITS = {
  maxBytes: 1024 * 1024 * 1024,
  timeoutMs: 20 * 60_000,
  maxEntryBytes: 16 * 1024 * 1024,
  maxEntries: 2_000_000,
  /** More findings than this is not a list of vulnerabilities in what we run. */
  maxFindings: 5000,
} as const;

// --- The image's list --------------------------------------------------------

/**
 * The list of this version's libraries, beside `pnpm-workspace.yaml` above
 * where the process runs; null where there is none (development and tests,
 * which run from the source and not from an image).
 */
export function readLibraryList(from: string = process.cwd()): LibraryList | null {
  for (let directory = from; ; directory = dirname(directory)) {
    let text: string | undefined;
    try {
      text = readFileSync(join(directory, LIBRARY_LIST_FILE), "utf8");
    } catch {
      // Not here.
    }
    if (text !== undefined) return LibraryListSchema.parse(JSON.parse(text));
    if (dirname(directory) === directory) return null;
  }
}

// --- Versions ----------------------------------------------------------------

interface Version {
  numbers: number[];
  /** Pre-release identifiers ("1.0.0-rc.1"); none: the release itself, which is later. */
  pre: string[] | null;
}

function parseVersion(text: string): Version {
  // Build metadata ("+...") takes no part in the order; a leading "v" or "=" is noise.
  const clean = text
    .trim()
    .replace(/^[v=]+/, "")
    .replace(/\+.*$/, "");
  const dash = clean.indexOf("-");
  const core = dash === -1 ? clean : clean.slice(0, dash);
  const numbers: number[] = [];
  let rest = "";
  for (const [index, part] of core.split(".").entries()) {
    const digits = /^\d+/.exec(part)?.[0];
    if (digits === undefined) {
      rest = core.split(".").slice(index).join(".");
      break;
    }
    numbers.push(Number(digits));
    // "2.0a1": what follows the number is a pre-release, as for other ecosystems' versions.
    if (digits.length !== part.length) {
      rest = [part.slice(digits.length), ...core.split(".").slice(index + 1)].join(".");
      break;
    }
  }
  const pre = [rest, dash === -1 ? "" : clean.slice(dash + 1)].filter((p) => p !== "").join(".");
  return { numbers, pre: pre === "" ? null : pre.split(".") };
}

/** Semantic Versioning 2.0.0, section 11; missing numbers count as 0. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  for (let i = 0; i < Math.max(x.numbers.length, y.numbers.length); i += 1) {
    const difference = (x.numbers[i] ?? 0) - (y.numbers[i] ?? 0);
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  if (x.pre === null || y.pre === null) return x.pre === y.pre ? 0 : x.pre === null ? 1 : -1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i += 1) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined || q === undefined) return p === q ? 0 : p === undefined ? -1 : 1;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) {
      if (Number(p) !== Number(q)) return Number(p) < Number(q) ? -1 : 1;
    } else if (pn !== qn) return pn ? -1 : 1;
    else if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

// --- Advisories ----------------------------------------------------------------

interface OsvEvent {
  introduced?: unknown;
  fixed?: unknown;
  last_affected?: unknown;
  limit?: unknown;
}

interface OsvAffected {
  package?: { ecosystem?: unknown; name?: unknown };
  versions?: unknown;
  ranges?: unknown;
}

export interface Advisory {
  id?: unknown;
  aliases?: unknown;
  summary?: unknown;
  withdrawn?: unknown;
  affected?: unknown;
  database_specific?: { severity?: unknown } | null;
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

const eventVersion = (event: OsvEvent): string =>
  text(event.introduced) ??
  text(event.fixed) ??
  text(event.last_affected) ??
  text(event.limit) ??
  "";

/** The events of a range in the order of their versions; "0" is before everything. */
function sorted(events: OsvEvent[]): OsvEvent[] {
  return [...events].sort((a, b) => {
    const x = eventVersion(a);
    const y = eventVersion(b);
    if (x === "0" || y === "0") return x === y ? 0 : x === "0" ? -1 : 1;
    return compareVersions(x, y);
  });
}

/** Whether the version lies in the range, and the first fixed version after it. */
function inRange(
  version: string,
  range: { type?: unknown; events?: unknown },
): string | null | false {
  // A range of commits says nothing about a version.
  if (range.type !== "SEMVER" && range.type !== "ECOSYSTEM") return false;
  const events = sorted(list<OsvEvent>(range.events));
  let affected = false;
  let fixedIn: string | null = null;
  for (const event of events) {
    const introduced = text(event.introduced);
    const fixed = text(event.fixed);
    const last = text(event.last_affected);
    const limit = text(event.limit);
    if (!affected) {
      if (introduced !== null) {
        affected = introduced === "0" || compareVersions(version, introduced) >= 0;
      }
    } else if (fixed !== null) {
      affected = compareVersions(version, fixed) < 0;
      if (affected && fixedIn === null) fixedIn = fixed;
    } else if (last !== null) {
      affected = compareVersions(version, last) <= 0;
    } else if (limit !== null) {
      affected = compareVersions(version, limit) < 0;
    }
  }
  return affected ? fixedIn : false;
}

/**
 * Whether the advisory concerns this version of the library (OSV's
 * "IsVulnerable"), and if so the first version without it, or null.
 */
export function affects(
  advisory: Advisory,
  name: string,
  version: string,
): { fixedIn: string | null } | null {
  let found: { fixedIn: string | null } | null = null;
  for (const affected of list<OsvAffected>(advisory.affected)) {
    if (affected.package?.ecosystem !== "npm" || affected.package.name !== name) continue;
    for (const range of list<{ type?: unknown; events?: unknown }>(affected.ranges)) {
      const fixedIn = inRange(version, range);
      if (fixedIn === false) continue;
      if (fixedIn !== null) return { fixedIn };
      found = { fixedIn: null };
    }
    if (!found && list<unknown>(affected.versions).includes(version)) found = { fixedIn: null };
  }
  return found;
}

const SEVERITIES: Record<string, VulnerabilitySeverity> = {
  CRITICAL: "critical",
  HIGH: "high",
  MODERATE: "moderate",
  MEDIUM: "moderate",
  LOW: "low",
};

/**
 * The advisory's own word. A report of malicious code ("MAL-") has none and is
 * critical: the library itself is the attack. Anything else without a word is
 * `unknown`, which is treated as serious.
 */
export function severityOf(advisory: Advisory): VulnerabilitySeverity {
  const word = text(advisory.database_specific?.severity);
  const known = word === null ? undefined : SEVERITIES[word.toUpperCase()];
  if (known) return known;
  return text(advisory.id)?.startsWith("MAL-") ? "critical" : "unknown";
}

// --- The look ------------------------------------------------------------------

export interface Finding {
  advisory: string;
  aliases: string[];
  library: string;
  version: string;
  severity: VulnerabilitySeverity;
  places: LibraryPlace[];
  summary: string | null;
  fixedIn: string | null;
  /** What we have judged (`osv-scanner.toml`), by the advisory's name or one of its other names. */
  judgement: { reason: string; until: string | null } | null;
}

export class VulnerabilityListError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VulnerabilityListError";
  }
}

const NAME_KEY = Buffer.from('"name"');
const SPACE = new Set([0x20, 0x09, 0x0a, 0x0d]);

/**
 * Whether an advisory's file names one of the libraries, before it is read as
 * JSON: nearly all of the list is about libraries nobody here has, and reading
 * them all would fill the memory with what is thrown away at once. A name
 * written with an escape is read to be sure.
 */
function names(data: Buffer, libraries: ReadonlyMap<string, unknown>): boolean {
  for (let at = data.indexOf(NAME_KEY); at !== -1; at = data.indexOf(NAME_KEY, at + 6)) {
    let i = at + NAME_KEY.length;
    while (SPACE.has(data[i]!)) i += 1;
    if (data[i] !== 0x3a) continue;
    i += 1;
    while (SPACE.has(data[i]!)) i += 1;
    if (data[i] !== 0x22) continue;
    const end = data.indexOf(0x22, i + 1);
    // npm's longest name is 214 characters.
    if (end === -1 || end - i > 300) continue;
    const name = data.toString("latin1", i + 1, end);
    if (libraries.has(name) || name.includes("\\")) return true;
  }
  return false;
}

/** The advisories of the list that concern a library of ours, with what we have judged of each. */
export class VulnerabilityLook {
  readonly findings: Finding[] = [];
  advisories = 0;
  private readonly libraries = new Map<string, { version: string; places: LibraryPlace[] }[]>();
  private readonly exceptions: Map<string, { reason: string; until: string | null }>;

  constructor(libraries: LibraryList) {
    for (const { name, version, places } of libraries.libraries) {
      const versions = this.libraries.get(name);
      if (versions) versions.push({ version, places });
      else this.libraries.set(name, [{ version, places }]);
    }
    this.exceptions = new Map(libraries.exceptions.map((e) => [e.id, e]));
  }

  get librariesCompared(): number {
    let count = 0;
    for (const versions of this.libraries.values()) count += versions.length;
    return count;
  }

  /** One file of the list. Throws when it is not an advisory. */
  read(entry: ZipEntry): void {
    if (!entry.name.endsWith(".json")) return;
    this.advisories += 1;
    if (!names(entry.data, this.libraries)) return;
    let advisory: Advisory;
    try {
      advisory = JSON.parse(entry.data.toString("utf8")) as Advisory;
    } catch {
      throw new VulnerabilityListError("a file of the list is not JSON");
    }
    const id = text(advisory.id);
    if (advisory === null || typeof advisory !== "object" || id === null || id.length > 100) {
      throw new VulnerabilityListError("a file of the list is not an advisory");
    }
    if (advisory.withdrawn !== undefined && advisory.withdrawn !== null) return;

    const concerned = new Set<string>();
    for (const affected of list<OsvAffected>(advisory.affected)) {
      const name = affected.package?.ecosystem === "npm" ? text(affected.package.name) : null;
      if (name !== null && this.libraries.has(name)) concerned.add(name);
    }
    if (concerned.size === 0) return;

    const aliases = list<unknown>(advisory.aliases)
      .filter((a): a is string => typeof a === "string" && a.length <= 100)
      .slice(0, 20);
    const exception = [id, ...aliases].map((name) => this.exceptions.get(name)).find(Boolean);
    const severity = severityOf(advisory);
    const summary = text(advisory.summary)?.slice(0, 300) ?? null;
    for (const library of concerned) {
      for (const { version, places } of this.libraries.get(library)!) {
        const affected = affects(advisory, library, version);
        if (!affected) continue;
        if (this.findings.length >= VULNERABILITY_LIST_LIMITS.maxFindings) {
          throw new VulnerabilityListError("the list finds more than can be right");
        }
        this.findings.push({
          advisory: id,
          aliases,
          library,
          version,
          severity,
          places,
          summary,
          fixedIn: affected.fixedIn?.slice(0, 100) ?? null,
          judgement: exception ? { reason: exception.reason, until: exception.until } : null,
        });
      }
    }
  }
}

/** Gives the list to `consume` as it arrives; the request lasts until it returns. */
export type VulnerabilityListSource = <T>(
  consume: (body: AsyncIterable<Buffer>) => Promise<T>,
) => Promise<T>;

/**
 * OSV's list through the safe fetch. Nothing about this server is in the
 * request: the same address and the same few headers from everybody, and no
 * name or version of the product in them.
 */
export const fetchVulnerabilityList: VulnerabilityListSource = (consume) =>
  safeFetchStream(
    VULNERABILITY_LIST_URL,
    {
      maxBytes: VULNERABILITY_LIST_LIMITS.maxBytes,
      timeoutMs: VULNERABILITY_LIST_LIMITS.timeoutMs,
      maxRedirects: 0,
      defaultPortOnly: true,
      userAgent: "vulnerability-list-reader",
    },
    (response, body) => {
      if (response.status !== 200) {
        throw new VulnerabilityListError(`the list answered ${response.status}`);
      }
      return consume(body);
    },
  );

/**
 * Reads the whole list and gives what it found. Throws (SafeFetchError,
 * ZipError, VulnerabilityListError) when the list did not arrive whole and
 * right: then nothing is known, and what was known before stays.
 */
export async function lookForVulnerabilities(
  libraries: LibraryList,
  source: VulnerabilityListSource = fetchVulnerabilityList,
): Promise<VulnerabilityLook> {
  const look = new VulnerabilityLook(libraries);
  await source(async (body) => {
    for await (const entry of readZip(body, VULNERABILITY_LIST_LIMITS)) look.read(entry);
  });
  // An archive with nothing in it is not the list.
  if (look.advisories === 0) throw new ZipError("format", "the list is empty");
  return look;
}
