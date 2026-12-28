// SPDX-License-Identifier: AGPL-3.0-only
// Which of CI's long jobs a commit needs (docs/development.md, "When a check
// fails"). A job is left out when it has passed on another commit and nothing
// it depends on is different there. What is not listed below counts for every
// job: a new kind of file makes CI slower, never blind.

/** The long jobs of ci.yml, by the name GitHub shows. The first job (lint, unit tests) always runs. */
export const JOBS = {
  "integration-off": "Integration tests (billing off)",
  "integration-on": "Integration tests (billing on)",
  "browser-1": "Browser tests (part 1)",
  "browser-2": "Browser tests (part 2)",
  "browser-3": "Browser tests (part 3)",
  "browser-4": "Browser tests (part 4)",
  production: "Production build, budgets and Lighthouse",
  backup: "Backup, restore and verification drill",
  mobile: "Mobile app (Android build, Maestro)",
} as const;
export type Job = keyof typeof JOBS;

const ALL = Object.keys(JOBS) as Job[];
const INTEGRATION: Job[] = ["integration-off", "integration-on"];
const BROWSER: Job[] = ["browser-1", "browser-2", "browser-3", "browser-4"];
const WEB: Job[] = [...BROWSER, "production"];

/** The first that matches decides. */
const RULES: [RegExp, readonly Job[]][] = [
  // The demo data every job starts from.
  [/^docs\/demodata\//, ALL],
  [/^(docs|experiments)\//, []],
  [/^[^/]+\.md$/, []],
  [/^\.github\/workflows\/(?!ci\.yml)/, []],
  // The jobs of ci.yml that differ (workflowChanges); what is around them counts for all.
  [/^\.github\/workflows\/ci\.yml#(plan|checks)$/, []],
  [/^\.github\/workflows\/ci\.yml#integration$/, INTEGRATION],
  [/^\.github\/workflows\/ci\.yml#browser$/, BROWSER],
  [/^\.github\/workflows\/ci\.yml#production$/, ["production"]],
  [/^\.github\/workflows\/ci\.yml#backup$/, ["backup"]],
  [/^\.github\/workflows\/ci\.yml#mobile$/, ["mobile"]],
  [/^\.github\/actions\/web-stack\//, WEB],
  // Decides what runs, not how; its test is in the first job.
  [/^packages\/config\/scripts\/(ci-plan|plan-ci)\.ts$/, []],
  [/\.integration\.test\.ts$/, INTEGRATION],
  // Unit tests, which the first job runs.
  [/\.test\.tsx?$/, []],
  [/^apps\/web\/e2e\/production\.spec\.ts$/, ["production"]],
  [/^apps\/web\/e2e\//, WEB],
  [/^apps\/web\/(scripts\/|lighthouserc)/, ["production"]],
  [/^(apps\/web|packages\/ui)\//, WEB],
  [/^apps\/mobile\/maestro\//, ["mobile"]],
  // The request budgets read which endpoints the app calls.
  [/^apps\/mobile\/src\//, ["mobile", ...INTEGRATION]],
  [/^apps\/mobile\//, ["mobile"]],
  [/^apps\/updates\//, INTEGRATION],
];

export function jobsFor(path: string): readonly Job[] {
  return RULES.find(([pattern]) => pattern.test(path))?.[1] ?? ALL;
}

export const WORKFLOW = ".github/workflows/ci.yml";

/** The jobs of ci.yml that differ between two versions, as `<file>#<job>`; `#` is what is around them. */
export function workflowChanges(before: string, after: string): string[] {
  const parts = (text: string) => {
    const found = new Map<string, string>();
    let job = "";
    let inJobs = false;
    for (const line of text.split("\n")) {
      if (/^\s*(#|$)/.test(line)) continue;
      if (/^\S/.test(line)) {
        inJobs = line === "jobs:";
        job = "";
      } else if (inJobs) job = /^ {2}([\w-]+):$/.exec(line)?.[1] ?? job;
      found.set(job, `${found.get(job) ?? ""}${line}\n`);
    }
    return found;
  };
  const [old, now] = [parts(before), parts(after)];
  return [...new Set([...old.keys(), ...now.keys()])]
    .filter((job) => old.get(job) !== now.get(job))
    .map((job) => `${WORKFLOW}#${job}`);
}

/** A commit CI has run on: what passed there, and what differs from the commit to be checked. */
export interface Earlier {
  sha: string;
  passed: readonly string[];
  /** Null when the commit is not in this clone. */
  changed: readonly string[] | null;
}

/** Per job, the commit whose result holds for this one too, or null: it must run. */
export function plan(earlier: readonly Earlier[]): Record<Job, string | null> {
  const result = Object.fromEntries(ALL.map((job) => [job, null])) as Record<Job, string | null>;
  for (const { sha, passed, changed } of earlier) {
    if (!changed) continue;
    const touched = new Set(changed.flatMap(jobsFor));
    for (const job of ALL) {
      if (!result[job] && passed.includes(JOBS[job]) && !touched.has(job)) result[job] = sha;
    }
  }
  return result;
}

/** What ci.yml reads: the parts to run as lists for its matrices, the others as true or false. */
export function outputs(planned: Record<Job, string | null>): Record<string, string> {
  const run = (job: Job) => planned[job] === null;
  return {
    integration: JSON.stringify(
      INTEGRATION.filter(run).map((job) =>
        job === "integration-off"
          ? // The API, the worker and the packages.
            { name: "billing off", billing: "false", command: "pnpm test:integration" }
          : {
              name: "billing on",
              billing: "true",
              command: "pnpm --filter @laganda/api test:integration",
            },
      ),
    ),
    browser: JSON.stringify(BROWSER.filter(run).map((job) => Number(job.slice(-1)))),
    production: String(run("production")),
    backup: String(run("backup")),
    mobile: String(run("mobile")),
  };
}
