// SPDX-License-Identifier: AGPL-3.0-only
// Row-level security policies that look something up for every row they are
// asked about (docs/performance.md). Read from the migrations, without a
// database, so that it runs before any test (`pnpm check:policies`).
//
// A policy that calls app.f(some_column) calls it once a row: a list of
// thirty then reads the same index thirty times, and each join adds as many.
// Ask once instead, and compare the column with the answer:
//   person_id = ANY ((SELECT app.self_and_wards())::uuid[])
//   club_id = ANY ((SELECT app.related_club_ids())::uuid[])
//
// Only node's own modules here: CI runs it before anything is installed.

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface Policy {
  table: string;
  name: string;
  /** What rows it is asked about; a WITH CHECK only sees the rows written. */
  using: string;
  /** The migration that last said so. */
  file: string;
}

/**
 * Those that do so today, "table.policy". The list only gets shorter: a new
 * one needs a reason that holds however many rows are read.
 */
export const LOOKS_UP_EACH_ROW: ReadonlySet<string> = new Set([
  // One person at a time, or a handful: found by the person first.
  "public.account_invitations.invitation_access",
  "public.club_profiles.own_relationships",
  "public.club_role_assignments.own_relationships",
  "public.consents.own_relationships",
  "public.erasure_requests.concerned_access",
  "public.group_waitlist_entries.own_relationships",
  "public.guardian_invitations.invitation_access",
  "public.guardianships.guardianship_access",
  "public.join_requests.own_relationships",
  "public.people_merges.merge_access",
  "public.person_clothing_sizes.family_or_club",
  "public.person_dietary_needs.family_or_club",
  "public.person_pictures.own_or_club",
  // Whether somebody may be seen depends on the person, not on a set of them.
  "public.people.person_read",
  "public.people.person_update",
  // These compare what the row itself says (state, licence, reach).
  "public.applets.applets_read",
  "public.shared_training_items.shared_training_items_read",
  "public.shared_training_versions.shared_training_versions_read",
  "public.public_posts.reach_read",
  // They grow, and are found by the place and the time or by the request. With
  // the answer as an array PostgreSQL read all of the club's instead (a
  // calendar went from 31 pages to 199): the function's cost keeps it away.
  "public.booking_requests.insider_read",
  "public.bookings.insider_read",
  // Public posts, read by their own index.
  "public.public_picture_people.own_appearances",
  "public.public_post_mentions.own_appearances",
  "public.public_posts.insider_read",
  "public.public_posts.own_appearances",
  // Only for deleting, one forum by its ID: the answer for a set of them read
  // the threads of every forum that the person moderates.
  "public.forums.own_moderators_delete",
]);

const MIGRATIONS = fileURLToPath(new URL("../migrations/", import.meta.url));

export function readMigrations(directory = MIGRATIONS): { name: string; sql: string }[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => ({ name, sql: readFileSync(`${directory}/${name}`, "utf8") }));
}

/** The text between the parenthesis at `open` and the one that closes it. */
function parenthesised(sql: string, open: number): string {
  let depth = 0;
  let quoted = false;
  for (let i = open; i < sql.length; i += 1) {
    const c = sql[i];
    if (c === "'") quoted = !quoted;
    if (quoted) continue;
    if (c === "(") depth += 1;
    if (c === ")" && (depth -= 1) === 0) return sql.slice(open + 1, i);
  }
  throw new Error("a parenthesis is not closed");
}

const nameOf = (name: string) => name.replaceAll('"', "").toLowerCase();
const tableOf = (name: string) => (name.includes(".") ? nameOf(name) : `public.${nameOf(name)}`);

/** The policies as they are after all migrations, those written out in them. */
export function policiesOf(migrations: readonly { name: string; sql: string }[]): Policy[] {
  const policies = new Map<string, Policy>();
  const statement =
    /\b(CREATE|ALTER|DROP)\s+POLICY\s+(?:IF\s+EXISTS\s+)?([\w"]+)\s+ON\s+([\w".]+)([^;]*);|\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([^;]+);/gi;
  for (const { name: file, sql } of migrations) {
    for (const match of sql.replace(/--.*$/gm, "").matchAll(statement)) {
      const [, verb, policy, on, rest = "", dropped] = match;
      // Made in a loop with format(): the integration test reads those.
      if (rest.startsWith("%")) continue;
      if (dropped !== undefined) {
        for (const table of dropped.replace(/\b(CASCADE|RESTRICT)\b/gi, "").split(",")) {
          for (const [key, p] of policies) {
            if (p.table === tableOf(table.trim())) policies.delete(key);
          }
        }
        continue;
      }
      const table = tableOf(on!);
      const key = `${table}.${nameOf(policy!)}`;
      if (verb!.toUpperCase() === "DROP") {
        policies.delete(key);
        continue;
      }
      const renamed = /\bRENAME\s+TO\s+([\w"]+)/i.exec(rest);
      if (renamed) {
        const before = policies.get(key);
        policies.delete(key);
        const name = nameOf(renamed[1]!);
        if (before) policies.set(`${table}.${name}`, { ...before, name });
        continue;
      }
      const using = /\bUSING\s*\(/i.exec(rest);
      policies.set(key, {
        table,
        name: nameOf(policy!),
        using: using
          ? parenthesised(rest, using.index + using[0].length - 1)
          : (policies.get(key)?.using ?? ""),
        file,
      });
    }
  }
  return [...policies.values()];
}

/** The app.* functions a policy calls with something of the row. */
export function perRowCalls(using: string): string[] {
  const found: string[] = [];
  for (const match of using.matchAll(/\bapp\.\w+\s*\(/gi)) {
    const args = parenthesised(using, match.index + match[0].length - 1);
    const own = args
      .replace(/'[^']*'/g, "")
      .replace(/::\s*[\w.]+(\[\])?/g, "")
      .replace(/\b[\w.]+\s*\(/g, "")
      .replace(/\b(NULL|TRUE|FALSE)\b/gi, "");
    if (/[a-z_]/i.test(own)) found.push(`${match[0]}${args})`.replace(/\s+/g, " "));
  }
  return found;
}

export interface PolicyProblem {
  file: string;
  message: string;
}

export function policyProblems(
  policies: readonly Policy[],
  allowed: ReadonlySet<string> = LOOKS_UP_EACH_ROW,
): PolicyProblem[] {
  const problems: PolicyProblem[] = [];
  const left = new Set(allowed);
  for (const { table, name, using, file } of policies) {
    const key = `${table}.${name}`;
    const calls = perRowCalls(using);
    if (calls.length === 0) continue;
    if (left.delete(key)) continue;
    problems.push({
      file,
      message:
        `the policy ${name} on ${table} looks up ${calls.join(", ")} for every row: ` +
        "ask once with (SELECT app.…()) and compare the column with the answer " +
        "(packages/db/src/policy-checks.ts)",
    });
  }
  for (const key of left) {
    problems.push({
      file: "",
      message: `${key} no longer looks anything up for each row: take it off LOOKS_UP_EACH_ROW`,
    });
  }
  return problems;
}

/** Stops a test run before it starts (the integration tests' global setup). */
export function assertPolicies(): void {
  const problems = policyProblems(policiesOf(readMigrations()));
  if (problems.length > 0) {
    throw new Error(problems.map((p) => [p.file, p.message].filter(Boolean).join(": ")).join("\n"));
  }
}

if (import.meta.main) {
  const policies = policiesOf(readMigrations());
  const problems = policyProblems(policies);
  for (const { file, message } of problems) {
    const where = file ? ` file=packages/db/migrations/${file}` : "";
    console.error(
      process.env.GITHUB_ACTIONS
        ? `::error${where}::${message}`
        : `error: ${[file, message].filter(Boolean).join(": ")}`,
    );
  }
  if (problems.length > 0) process.exitCode = 1;
  else console.log(`${policies.length} policies: no new one looks something up for every row.`);
}
