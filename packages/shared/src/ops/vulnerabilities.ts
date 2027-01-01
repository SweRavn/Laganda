// SPDX-License-Identifier: AGPL-3.0-only
// Known vulnerabilities in the libraries a server runs (S.8, ADR 0111). The
// images carry a list of their libraries, made from the lock file when they are
// built; the worker compares it every night with the open database of
// vulnerabilities (OSV), at home, and the operators' console shows what it
// found. Nothing here is about a person or a club.
import { z } from "../zod.ts";

/** Where a library is used. A library can be in several. */
export const LIBRARY_PLACES = ["server", "app", "tools"] as const;
export type LibraryPlace = (typeof LIBRARY_PLACES)[number];

/**
 * How serious, in the advisory's own word. `unknown`: the advisory gives none;
 * treated as serious until somebody has looked.
 */
export const VULNERABILITY_SEVERITIES = ["critical", "high", "unknown", "moderate", "low"] as const;
export type VulnerabilitySeverity = (typeof VULNERABILITY_SEVERITIES)[number];

/** The file's name, beside `pnpm-workspace.yaml` in the images. */
export const LIBRARY_LIST_FILE = "libraries.json";

/**
 * What an image says it runs (`packages/config/scripts/libraries.ts` writes
 * it): every library of the lock file with where it is used, and what we have
 * judged about known vulnerabilities (`osv-scanner.toml`).
 */
export const LibraryListSchema = z.object({
  format: z.literal(1),
  libraries: z
    .array(
      z.object({
        name: z.string().min(1).max(214),
        version: z.string().min(1).max(100),
        places: z.array(z.enum(LIBRARY_PLACES)).min(1),
      }),
    )
    .max(20_000),
  exceptions: z
    .array(
      z.object({
        /** The advisory, or one of its other names. */
        id: z.string().min(1).max(100),
        reason: z.string().min(1).max(1000),
        /** The day the judgement stops holding (`ignoreUntil`); null: until it is changed. */
        until: z.iso.date().nullable(),
      }),
    )
    .max(2000),
});
export type LibraryList = z.infer<typeof LibraryListSchema>;

/** Why a look did not get through. What was known before stays. */
export const VULNERABILITY_LOOK_FAILURES = [
  /** The list could not be fetched. */
  "fetch",
  "timeout",
  "too_large",
  /** It ended before its end. */
  "cut_off",
  /** It is not what it should be. */
  "format",
] as const;
export type VulnerabilityLookFailure = (typeof VULNERABILITY_LOOK_FAILURES)[number];

/**
 * The order of the page: what is on the server first, then the app, then
 * tools, and the most serious first within each. Those that may matter are
 * then always at the start.
 */
export const vulnerabilityOrder = (
  severity: VulnerabilitySeverity,
  places: readonly LibraryPlace[],
): number =>
  LIBRARY_PLACES.findIndex((place) => places.includes(place)) * 10 +
  VULNERABILITY_SEVERITIES.indexOf(severity);

export const OpsVulnerabilitySchema = z
  .object({
    id: z.uuid(),
    /** The advisory's name in the database of vulnerabilities. */
    advisory: z.string().openapi({ example: "GHSA-xxxx-xxxx-xxxx" }),
    aliases: z.array(z.string()),
    library: z.string(),
    version: z.string(),
    severity: z.enum(VULNERABILITY_SEVERITIES),
    places: z.array(z.enum(LIBRARY_PLACES)),
    /** The advisory's own summary, in its language; null without one. */
    summary: z.string().nullable(),
    /** The first version without it; null when there is none yet. */
    fixedIn: z.string().nullable(),
    /** Where the advisory is read. */
    link: z.url(),
    /** What we have judged, with the reason; null when nobody has. */
    judgement: z
      .object({
        reason: z.string(),
        /** The day it stops holding; null: until it is changed. */
        until: z.iso.date().nullable(),
        /** That day has come: it is to be looked at again, and does not count. */
        lapsed: z.boolean(),
      })
      .nullable(),
    /**
     * Serious or critical (or without a word for it), in a library on the
     * server, and not judged harmless (ADR 0111, 4): what the operators are told of.
     */
    mayMatter: z.boolean(),
    firstSeenAt: z.iso.datetime(),
  })
  .openapi("OpsVulnerability");
export type OpsVulnerability = z.infer<typeof OpsVulnerabilitySchema>;

export const OpsVulnerabilitiesSchema = z
  .object({
    /** Whether the version that runs says which libraries it has; not in development. */
    hasList: z.boolean(),
    /** The last look; null before the first. */
    look: z
      .object({
        lookedAt: z.iso.datetime(),
        /** The last look that got through: what is shown is from then. */
        succeededAt: z.iso.datetime().nullable(),
        /** Why the last look did not get through; null when it did. */
        failure: z.enum(VULNERABILITY_LOOK_FAILURES).nullable(),
        /** How many advisories the list held, and how many libraries were compared. */
        advisories: z.int().nullable(),
        libraries: z.int().nullable(),
      })
      .nullable(),
    /** Of everything found, not only this page. */
    found: z.int(),
    matter: z.int(),
    /** Those that may matter first. */
    items: z.array(OpsVulnerabilitySchema),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("OpsVulnerabilities");
export type OpsVulnerabilities = z.infer<typeof OpsVulnerabilitiesSchema>;

/** Where an advisory is read, by its name. */
export const advisoryLink = (advisory: string): string =>
  `https://osv.dev/vulnerability/${encodeURIComponent(advisory)}`;
