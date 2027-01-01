// SPDX-License-Identifier: AGPL-3.0-only
// The nightly look for known vulnerabilities in what this server runs (S.8,
// ADR 0111). The image carries a list of its libraries; the open database of
// vulnerabilities publishes all it knows as one archive. The archive is
// fetched as a stream, compared here and not kept, so nobody outside learns
// what runs on this server.
//
// A look that got through replaces what was known: what the version that runs
// no longer has is gone. A look that did not (no answer, an archive that is
// cut off, too large or wrong) changes nothing but the row that says so, and
// the page shows when it last worked. The operators with `maintenance` are
// told once of each advisory that may matter, and of nothing else.
//
// It informs and does not act: no version is changed here.

import { type Database, outbox, sql } from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import { SafeFetchError } from "@laganda/server-kit/safe-fetch";
import {
  type Finding,
  lookForVulnerabilities,
  VulnerabilityListError,
  type VulnerabilityListSource,
} from "@laganda/server-kit/vulnerabilities";
import { ZipError } from "@laganda/server-kit/zip-stream";
import {
  type LibraryList,
  type VulnerabilityLookFailure,
  vulnerabilityOrder,
} from "@laganda/shared";
import type { Task } from "graphile-worker";

const JOB = "ops:vulnerabilities";

export interface VulnerabilityWatchOptions {
  /** FEATURE_VULNERABILITY_WATCH, asked when the job runs (ADR 0107). */
  on: Switch;
  /** What the image says it runs; null outside an image. */
  libraries: () => LibraryList | null;
  /** Tests: the list from somewhere else than the network. */
  source?: VulnerabilityListSource;
}

export type VulnerabilityLookResult =
  | { result: "off" | "no_list" }
  | { result: "failed"; failure: VulnerabilityLookFailure }
  | { result: "looked"; advisories: number; found: number; told: string[] };

/** Why the list did not arrive whole and right, in the page's words. */
export function lookFailure(error: unknown): VulnerabilityLookFailure | null {
  if (error instanceof ZipError) return error.code;
  if (error instanceof VulnerabilityListError) return "format";
  if (error instanceof SafeFetchError) {
    return error.code === "timeout" || error.code === "too_large" ? error.code : "fetch";
  }
  return null;
}

const row = (f: Finding) => ({
  advisory: f.advisory,
  aliases: f.aliases,
  library: f.library,
  version: f.version,
  severity: f.severity,
  places: f.places,
  summary: f.summary,
  fixed_in: f.fixedIn,
  judgement: f.judgement?.reason ?? null,
  judged_until: f.judgement?.until ?? null,
  sort: vulnerabilityOrder(f.severity, f.places),
});

export async function lookAtVulnerabilities(
  db: Database,
  options: VulnerabilityWatchOptions,
): Promise<VulnerabilityLookResult> {
  if (!isSwitchedOn(options.on)) return { result: "off" };
  const libraries = options.libraries();
  if (!libraries) return { result: "no_list" };

  let look;
  try {
    look = await lookForVulnerabilities(libraries, options.source);
  } catch (error) {
    const failure = lookFailure(error);
    if (!failure) throw error;
    // What was known stays; only that this look failed, and when, is written.
    await db.withSystem(JOB, {}, (tx) =>
      tx.execute(sql`
        INSERT INTO ops.vulnerability_look AS l (one, looked_at, failure)
        VALUES (true, now(), ${failure})
        ON CONFLICT (one) DO UPDATE SET looked_at = excluded.looked_at, failure = excluded.failure`),
    );
    return { result: "failed", failure };
  }

  const found = JSON.stringify(look.findings.map(row));
  const told = await db.withSystem(JOB, {}, async (tx) => {
    // One statement whatever was found: what is no longer there goes, and what
    // is new or has changed is written. A row that is as it was is left alone,
    // so a night when nothing has happened writes nothing; and the table is
    // read as a whole (some tens of rows), not once for each finding.
    await tx.execute(sql`
      WITH found AS (
        SELECT * FROM jsonb_to_recordset(${found}::jsonb) AS f(advisory text, aliases text[],
          library text, version text, severity text, places text[], summary text, fixed_in text,
          judgement text, judged_until date, sort smallint)
      ), gone AS (
        DELETE FROM ops.vulnerabilities v WHERE NOT EXISTS (SELECT 1 FROM found f
          WHERE f.advisory = v.advisory AND f.library = v.library AND f.version = v.version)
      ), told AS (
        -- Told of already, also for the version that ran before: not once more.
        SELECT advisory, min(notified_at) AS notified_at FROM ops.vulnerabilities GROUP BY advisory
      )
      INSERT INTO ops.vulnerabilities AS v (advisory, aliases, library, version, severity, places,
        summary, fixed_in, judgement, judged_until, sort, notified_at)
      SELECT f.advisory, f.aliases, f.library, f.version, f.severity, f.places, f.summary,
        f.fixed_in, f.judgement, f.judged_until, f.sort, told.notified_at
      FROM found f LEFT JOIN told ON told.advisory = f.advisory
      WHERE NOT EXISTS (SELECT 1 FROM ops.vulnerabilities o
        WHERE o.advisory = f.advisory AND o.library = f.library AND o.version = f.version
          AND (o.aliases, o.severity, o.places, o.summary, o.fixed_in, o.judgement, o.judged_until,
            o.sort) IS NOT DISTINCT FROM (f.aliases, f.severity, f.places, f.summary, f.fixed_in,
            f.judgement, f.judged_until, f.sort))
      ON CONFLICT (advisory, library, version) DO UPDATE SET aliases = excluded.aliases,
        severity = excluded.severity, places = excluded.places, summary = excluded.summary,
        fixed_in = excluded.fixed_in, judgement = excluded.judgement,
        judged_until = excluded.judged_until, sort = excluded.sort`);
    // Once for each advisory that may matter, whichever of its rows it is about.
    const { rows } = await tx.execute<{ advisory: string }>(sql`
      WITH due AS (
        SELECT DISTINCT v.advisory FROM ops.vulnerabilities v
        WHERE ops.vulnerability_matters(v.severity, v.places, v.judgement, v.judged_until)
          AND NOT EXISTS (SELECT 1 FROM ops.vulnerabilities o
            WHERE o.advisory = v.advisory AND o.notified_at IS NOT NULL)
      ), marked AS (
        UPDATE ops.vulnerabilities v SET notified_at = now() FROM due
        WHERE v.advisory = due.advisory RETURNING v.advisory
      )
      SELECT DISTINCT advisory FROM marked ORDER BY advisory`);
    await outbox.publishMany(
      tx,
      "ops.vulnerability.found",
      rows.map(({ advisory }) => ({ advisory })),
    );
    await tx.execute(sql`
      INSERT INTO ops.vulnerability_look AS l (one, looked_at, succeeded_at, failure, advisories, libraries)
      VALUES (true, now(), now(), NULL, ${look.advisories}, ${look.librariesCompared})
      ON CONFLICT (one) DO UPDATE SET looked_at = excluded.looked_at,
        succeeded_at = excluded.succeeded_at, failure = NULL, advisories = excluded.advisories,
        libraries = excluded.libraries`);
    return rows.map((r) => r.advisory);
  });
  return { result: "looked", advisories: look.advisories, found: look.findings.length, told };
}

export function vulnerabilitiesTask(db: Database, options: VulnerabilityWatchOptions): Task {
  return async (_payload, helpers) => {
    const started = Date.now();
    const result = await lookAtVulnerabilities(db, options);
    // Names of advisories and numbers; nothing about anybody.
    helpers.logger.info("looked for known vulnerabilities", {
      ...result,
      seconds: Math.round((Date.now() - started) / 1000),
    });
  };
}
