// SPDX-License-Identifier: AGPL-3.0-only
// What a piece of work costs the database, independently of the hardware: the
// number of SQL statements and the pages (8 KB blocks) they read, from
// pg_stat_statements (docs/performance.md, "Rules for every change"). Used by
// the request budgets (apps/api) and the job budgets (apps/worker).

/** A TestDatabase, as far as it is needed here. */
interface Queryable {
  query<R extends Record<string, unknown>>(role: "admin", text: string): Promise<{ rows: R[] }>;
}

export interface StatementCost {
  statements: number;
  pages: number;
}

// Sent by the application, without transaction control and context settings.
const COUNTED = `toplevel AND dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
  AND query !~* '^\\s*(BEGIN|COMMIT|ROLLBACK|SELECT set_config)' AND query !~* 'pg_stat_statements'`;

const cleared = new WeakSet<Queryable>();

/**
 * Forgets the statements of databases that are gone. pg_stat_statements keeps
 * what hundreds of deleted test databases ran, and every reading goes through
 * all of it: most of the time that the request budgets took.
 */
async function forgetDeletedDatabases(t: Queryable): Promise<void> {
  if (cleared.has(t)) return;
  cleared.add(t);
  await t.query(
    "admin",
    `SELECT count(pg_stat_statements_reset(0, s.dbid, 0))
     FROM (SELECT DISTINCT dbid FROM pg_stat_statements(false)) s
     WHERE NOT EXISTS (SELECT FROM pg_database d WHERE d.oid = s.dbid)`,
  );
}

/**
 * The cheapest of three runs: a cache that expires during one of them (slower
 * CI machines) is not the work's own cost. pg_stat_statements is shared by
 * every test database on the server: when other test files fill it, it evicts
 * entries (dealloc), possibly this run's. Such a run measures nothing and is
 * repeated.
 */
export async function cheapestCost(
  t: Queryable,
  what: string,
  run: () => Promise<void>,
  prepare?: () => Promise<void>,
): Promise<StatementCost> {
  const dealloc = async () =>
    (
      await t.query<{ n: string }>(
        "admin",
        "SELECT dealloc::text AS n FROM pg_stat_statements_info",
      )
    ).rows[0]!.n;
  await forgetDeletedDatabases(t);
  let best: StatementCost | null = null;
  for (let attempt = 0, valid = 0; valid < 3; attempt++) {
    if (attempt >= 20) throw new Error(`${what}: pg_stat_statements kept evicting entries`);
    await prepare?.();
    const before = await dealloc();
    await t.query(
      "admin",
      "SELECT pg_stat_statements_reset(0, (SELECT oid FROM pg_database WHERE datname = current_database()), 0)",
    );
    await run();
    const { rows } = await t.query<{ statements: number; pages: number }>(
      "admin",
      `SELECT coalesce(sum(calls), 0)::int AS statements,
              coalesce(sum(shared_blks_hit + shared_blks_read), 0)::int AS pages
       FROM pg_stat_statements WHERE ${COUNTED}`,
    );
    const cost = rows[0]!;
    if ((await dealloc()) !== before) continue;
    valid++;
    if (
      !best ||
      cost.statements < best.statements ||
      (cost.statements === best.statements && cost.pages < best.pages)
    ) {
      best = cost;
    }
  }
  return best!;
}

/**
 * The last run's statements, the dearest first, and after them those inside
 * SQL functions, whose pages are part of the first ones' (BUDGET_DEBUG, and
 * when a budget is exceeded).
 */
export async function costDetails(t: Queryable): Promise<string> {
  const { rows } = await t.query<{
    calls: number;
    pages: number;
    query: string;
    toplevel: boolean;
  }>(
    "admin",
    `SELECT calls::int, (shared_blks_hit + shared_blks_read)::int AS pages, toplevel,
       left(regexp_replace(query, '\\s+', ' ', 'g'), 220) AS query
     FROM pg_stat_statements
     WHERE (${COUNTED}) OR (NOT toplevel AND shared_blks_hit + shared_blks_read > 0
       AND dbid = (SELECT oid FROM pg_database WHERE datname = current_database()))
     ORDER BY toplevel DESC, pages DESC`,
  );
  return rows
    .map((r) => `${r.toplevel ? "" : "  inside: "}${r.calls}x ${r.pages}p ${r.query}`)
    .join("\n");
}
