// SPDX-License-Identifier: AGPL-3.0-only
// The budgets of the scheduled jobs (P3.26, docs/performance.md): SQL
// statements and pages read, measured as the endpoints' are, first with the
// demo clubs and then with many. Most jobs go through every club, so what is
// limited is the cost per club: a job whose cost grows faster than the clubs
// reads whole tables for each of them.
//
// Measured is the run with nothing left to do, which is most runs. Every job
// in the crontab is here, so a new one is measured from the start. The billing
// jobs are not (billing is off), nor is privacy:erase (run by the API), whose
// expensive part, privacy.erase_person, is measured on its own.

import { execFileSync } from "node:child_process";

import { createDatabase, type Database } from "@laganda/db";
import {
  cheapestCost,
  costDetails,
  createTestDatabase,
  type StatementCost,
  type TestDatabase,
} from "@laganda/db/testing";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import { inPieces, testAdvisory, testZip } from "@laganda/server-kit/testing/zip";
import { type JobHelpers, parseCrontab } from "graphile-worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { memoryMailProvider } from "./mail.ts";
import { createTaskList, crontab } from "./tasks/index.ts";

/** Clubs added to the demo data for the second measurement (200 members each). */
const LOAD_CLUBS = 40;

interface Budget {
  /** Whatever the number of clubs. */
  statements: number;
  pages: number;
  perClub: { statements: number; pages: number };
}

// What a job may cost without a reason: find the due rows through an index,
// or ask each club two or three times.
const DEFAULT: Budget = { statements: 12, pages: 60, perClub: { statements: 3, pages: 5 } };

const BUDGETS: Record<string, Partial<Budget> & { why: string }> = {
  "history:maintain_partitions": {
    pages: 400,
    why: "the catalogue, for each partitioned table (209)",
  },
  "ops:vulnerabilities": {
    perClub: { statements: 0, pages: 0 },
    why: "nothing of any club: what one version's libraries have, some tens of rows",
  },
  "ops:database_metrics": { pages: 200, why: "the statistics of every table (96)" },
  "ops:console_numbers": {
    perClub: { statements: 3, pages: 60 },
    why: "each club's members, managers, files and automations, once a night",
  },
  "ops:database_statistics": {
    statements: 30,
    pages: 45_000,
    why: "the catalogue, for each of some 1,500 tables and indexes, once a night (27,000–30,000, 0.15 s)",
  },
  "guardianships:flag_adult_wards": {
    perClub: { statements: 0, pages: 700 },
    why: "grows with the table: every open guardianship and its ward's birth date (120 a club, 4 pages each)",
  },
  "joining:retention": {
    perClub: { statements: 5, pages: 10 },
    why: "four deletions in each club",
  },
  "attendance:retention": {
    perClub: { statements: 3, pages: 80 },
    why: "eleven deletions in each club, each through activities_club_starts_idx (60)",
  },
  "notifications:response_reminders": {
    pages: 150,
    why: "the reminders of an activity about to start are found again until it does (97)",
  },
  "administrators:daily": {
    perClub: { statements: 4, pages: 25 },
    why: "the administrators of each club in a grace period (16)",
  },
  "chat:maintenance": {
    statements: 40,
    pages: 1_500,
    perClub: { statements: 3, pages: 120 },
    why: "for each chat with children, whether every child's guardians are in it (190 a chat)",
  },
  "clubs:nearby": {
    perClub: { statements: 3, pages: 90 },
    why: "each club's groups with what they do, and where its last year of activities was, once a night (86)",
  },
  "forum:memberships": {
    pages: 100,
    perClub: { statements: 3, pages: 160 },
    why: "each member of a forum on another subject and their club, once a night (3 a member, 50 members a club)",
  },
  "notifications:size_checks": {
    statements: 20,
    pages: 120,
    why: "the members to remind, in each club that asks for sizes (57)",
  },
};

let t: TestDatabase;
let db: Database;
let retention: Database;
const cost = { small: new Map<string, StatementCost>(), large: new Map<string, StatementCost>() };
const clubs = { small: 0, large: 0 };

/** The API's own demo and load data; apps do not import each other. */
function seed(...args: string[]) {
  const admin = new URL(process.env.DATABASE_ADMIN_URL!);
  admin.pathname = `/${t.name}`;
  execFileSync("pnpm", ["--silent", "--filter", "@laganda/api", "run", "seed", ...args], {
    env: { ...process.env, DATABASE_ADMIN_URL: admin.toString(), DATABASE_URL: t.url("app") },
    stdio: ["ignore", "ignore", "inherit"],
  });
}

const tasksOf = () =>
  createTaskList({
    db,
    outboxHandlers: [],
    historyRetentionMonths: 24,
    historyPartitionsAhead: 3,
    // Files are deleted in the first run; the storage only has to accept it.
    storage: new Proxy({}, { get: () => () => Promise.resolve(undefined) }) as ObjectStorage,
    delivery: {
      mail: memoryMailProvider(),
      push: null,
      tokenKey: "k".repeat(40),
      webUrl: "https://laganda.test",
      mailOptions: { webUrl: "https://laganda.test", invitationTokenKey: "k".repeat(40) },
      pushPerHour: 10,
    },
    privacy: {
      retentionDb: retention,
      orphanRetentionMonths: 36,
      auditRetentionMonths: 24,
    },
    developmentPlans: true,
    // The list of known vulnerabilities is read in memory; what costs here is
    // writing what it found, some tens of rows whatever the installation holds.
    vulnerabilities: {
      on: true,
      libraries: () => ({ format: 1, libraries: LIBRARIES, exceptions: [] }),
      source: (consume) => consume(inPieces(VULNERABILITY_LIST)),
    },
  });

/** Forty libraries with a known vulnerability each, half of them on the server. */
const LIBRARIES = Array.from({ length: 40 }, (_, i) => ({
  name: `library-${i}`,
  version: "1.0.0",
  places: [i % 2 ? ("server" as const) : ("app" as const)],
}));
const VULNERABILITY_LIST = testZip(
  LIBRARIES.map((l, i) => testAdvisory(`GHSA-budget-${i}`, l.name, [{ introduced: "0" }])),
);

const nothing = () => undefined;
const helpers = {
  logger: { info: nothing, warn: nothing, debug: nothing, error: nothing },
  job: { id: "1", run_at: new Date() },
  addJob: () => Promise.resolve(),
} as unknown as JobHelpers;

const jobs = [...new Set(parseCrontab(crontab).map((item) => item.task))];
/** Erasing one person, rolled back; a member of a demo club, so the same person both times. */
const ERASE = "privacy.erase_person";
const DAYS = "development_plans:followup_days";

async function measure(size: "small" | "large") {
  await t.query("admin", "VACUUM (ANALYZE)");
  clubs[size] = (
    await t.query<{ n: number }>("admin", "SELECT count(*)::int AS n FROM public.clubs")
  ).rows[0]!.n;
  const tasks = tasksOf();
  const add = async (name: string, run: () => Promise<void>) => {
    cost[size].set(name, await cheapestCost(t, name, run));
    if (process.env.BUDGET_DEBUG) {
      // eslint-disable-next-line no-console -- BUDGET_DEBUG only
      console.log(`### ${name}, ${clubs[size]} clubs\n${await costDetails(t)}`);
    }
  };
  const all = size === "large" ? [...jobs.filter((job) => job !== DAYS), DAYS] : jobs;
  for (const job of all) {
    if (size === "large" && job === DAYS) await addDevelopmentPlans();
    const run = async () => void (await tasks[job]!({}, helpers));
    // What the data has due, and what that leaves for the next run.
    await run();
    await run();
    await add(job, run);
  }
  const session = await t.connect("retention");
  try {
    const { rows } = await t.query<{ id: string }>(
      "admin",
      `SELECT person_id AS id FROM public.club_memberships ORDER BY created_at, id LIMIT 1`,
    );
    const erase = async () => {
      await session.query("BEGIN");
      await session.query("SELECT privacy.erase_person($1, 'budget')", [rows[0]!.id]);
      await session.query("ROLLBACK");
    };
    await erase();
    await add(ERASE, erase);
  } finally {
    await session.end();
  }
}

/**
 * Everybody in every team has a plan (P3.41), with a next follow-up some other
 * day. Before the job that looks for the day, and after the others:
 * development_plans:clean_up reads every plan, some five pages each a night,
 * and its budget is per club.
 */
async function addDevelopmentPlans() {
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO development_plans (club_id, person_id, person_yes_at, person_yes_text,
         guardian_yes_at, guardian_yes_text, guardian_yes_by_person_id, opened_at, next_chosen_on,
         next_on)
       SELECT club_id, person_id, now(), 1, now(), 1, person_id, now(), current_date,
         current_date + 2 + (row_number() OVER ())::int % 60
       FROM (SELECT DISTINCT club_id, person_id FROM group_memberships
         WHERE valid_to IS NULL AND participates) m
       ON CONFLICT DO NOTHING;
     COMMIT`,
  );
  await t.query("admin", "VACUUM (ANALYZE) development_plans");
}

/** Forums on other subjects (P3.42 part C1): fifty, with up to fifty members from each club. */
async function addForums() {
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO forums (kind, name, description, entry, opened_at, created_at, members, moderators)
       SELECT 'subject', 'Forum ' || n, 'Budget', 'open', now(), now() - interval '9 days', 50, 2
       FROM generate_series(1, 50) n;
     INSERT INTO forum_members (forum_id, person_id, from_club_id, moderator)
       SELECT f.id, m.person_id, m.club_id, m.n <= 2
       FROM (SELECT person_id, club_id, row_number() OVER (PARTITION BY club_id ORDER BY person_id) AS n
         FROM club_memberships WHERE status = 'active' AND valid_to IS NULL) m
       JOIN (SELECT id, row_number() OVER (ORDER BY id) AS n FROM forums WHERE kind = 'subject') f
         ON f.n = 1 + m.n % 50
       WHERE m.n <= 50 ON CONFLICT DO NOTHING;
     COMMIT`,
  );
  await t.query("admin", "VACUUM (ANALYZE) forums, forum_members");
}

/** Requests to move a match (P3.42 part D): one for every activity, a fifth of them open. */
async function addMatchMoves() {
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO match_moves (club_id, activity_id, reason, from_starts_at, from_ends_at,
         match_ends_at, expires_at, remind_at, state, closed_at)
       SELECT club_id, id, 'place', starts_at, ends_at, now() + interval '30 days',
         now() + interval '9 days', now() + interval '5 days',
         CASE WHEN n % 5 = 0 THEN 'open' ELSE 'withdrawn' END, CASE WHEN n % 5 = 0 THEN NULL ELSE now() END
       FROM (SELECT *, row_number() OVER () AS n FROM activities) a ON CONFLICT DO NOTHING;
     COMMIT`,
  );
  await t.query("admin", "VACUUM (ANALYZE) match_moves");
}

beforeAll(async () => {
  t = await createTestDatabase();
  await t.query("admin", "CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
  db = createDatabase({ url: t.url("app"), max: 1 });
  retention = createDatabase({ url: t.url("retention"), max: 1 });
  seed("--scenario", "demo");
  await measure("small");
  seed("--scenario", "load", "--size", String(LOAD_CLUBS), "--add");
  await addForums();
  await addMatchMoves();
  await measure("large");
}, 900_000);

afterAll(async () => {
  await db?.close();
  await retention?.close();
  await t?.drop();
});

describe("the scheduled jobs' budgets", () => {
  it("has no budget for a job that does not exist", () => {
    expect(Object.keys(BUDGETS).filter((job) => !jobs.includes(job))).toEqual([]);
  });

  it.each(jobs)("%s", (job) => {
    const budget = { ...DEFAULT, ...BUDGETS[job] };
    for (const size of ["small", "large"] as const) {
      const measured = cost[size].get(job)!;
      const what = `${job}, ${clubs[size]} clubs: ${JSON.stringify(measured)}`;
      expect(measured.statements, `statements of ${what}`).toBeLessThanOrEqual(
        budget.statements + budget.perClub.statements * clubs[size],
      );
      expect(measured.pages, `pages of ${what}`).toBeLessThanOrEqual(
        budget.pages + budget.perClub.pages * clubs[size],
      );
    }
  });

  // One person's rows, whatever the installation holds: found through indexes (0125).
  it("erases a person without reading whole tables", () => {
    const small = cost.small.get(ERASE)!;
    const large = cost.large.get(ERASE)!;
    expect(large.pages, `${small.pages} → ${large.pages} pages`).toBeLessThanOrEqual(
      small.pages * 1.5,
    );
  });
});
