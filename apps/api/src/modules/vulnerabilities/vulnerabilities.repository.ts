// SPDX-License-Identifier: AGPL-3.0-only
// What the page of known vulnerabilities reads (migration 0243). The table
// holds what one version's libraries have: as many rows as the lock file
// gives, whatever the installation holds.
import { sql, type Tx } from "@laganda/db";
import type {
  LibraryPlace,
  VulnerabilityLookFailure,
  VulnerabilitySeverity,
} from "@laganda/shared";

export interface LookRow extends Record<string, unknown> {
  lookedAt: string | null;
  succeededAt: string | null;
  failure: VulnerabilityLookFailure | null;
  advisories: number | null;
  libraries: number | null;
  found: number;
  matter: number;
}

/** The last look, and how much it found: everything, and what may matter. */
export async function look(tx: Tx): Promise<LookRow> {
  const { rows } = await tx.execute<LookRow>(sql`
    SELECT l.looked_at AS "lookedAt", l.succeeded_at AS "succeededAt", l.failure,
      l.advisories, l.libraries, n.found, n.matter
    FROM (SELECT count(*)::int AS found, (count(*) FILTER (WHERE
        ops.vulnerability_matters(severity, places, judgement, judged_until)))::int AS matter
      FROM ops.vulnerabilities) n
    LEFT JOIN ops.vulnerability_look l ON true`);
  return rows[0]!;
}

export interface VulnerabilityRow extends Record<string, unknown> {
  id: string;
  advisory: string;
  aliases: string[];
  library: string;
  version: string;
  severity: VulnerabilitySeverity;
  places: LibraryPlace[];
  summary: string | null;
  fixedIn: string | null;
  judgement: string | null;
  judgedUntil: string | null;
  lapsed: boolean;
  matters: boolean;
  firstSeenAt: string;
}

/**
 * In the page's order (`sort`: on the server first, the most serious first),
 * then by ID; after `cursor`, the last row of the page before.
 */
export async function page(
  tx: Tx,
  cursor: string | null,
  limit: number,
): Promise<VulnerabilityRow[]> {
  const after = cursor
    ? sql`WHERE (v.sort, v.id) > (SELECT c.sort, c.id FROM ops.vulnerabilities c WHERE c.id = ${cursor}::uuid)`
    : sql``;
  const { rows } = await tx.execute<VulnerabilityRow>(sql`
    SELECT v.id, v.advisory, v.aliases, v.library, v.version, v.severity, v.places, v.summary,
      v.fixed_in AS "fixedIn", v.judgement, v.judged_until::text AS "judgedUntil",
      coalesce(v.judged_until <= (now() AT TIME ZONE 'UTC')::date, false) AS lapsed,
      ops.vulnerability_matters(v.severity, v.places, v.judgement, v.judged_until) AS matters,
      v.first_seen_at AS "firstSeenAt"
    FROM ops.vulnerabilities v ${after}
    ORDER BY v.sort, v.id LIMIT ${limit}`);
  return rows;
}
