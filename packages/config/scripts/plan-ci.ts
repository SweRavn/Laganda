// SPDX-License-Identifier: AGPL-3.0-only
// Usage (ci.yml, job "plan"): node packages/config/scripts/plan-ci.ts
// Reads CI's runs of the last week from GitHub, says which long jobs this
// commit needs (ci-plan.ts) and writes them to $GITHUB_OUTPUT. If anything
// about it fails, everything runs. EVERYTHING=true runs everything.

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

import {
  type Earlier,
  type Job,
  JOBS,
  outputs,
  plan,
  WORKFLOW,
  workflowChanges,
} from "./ci-plan.ts";

const { GITHUB_REPOSITORY, GITHUB_TOKEN, GITHUB_API_URL, EVERYTHING } = process.env;
/** Runners and what they fetch change; a result is not used for longer. */
const DAYS = 7;
const RUNS = 40;

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

async function github<T>(path: string): Promise<T> {
  const answer = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`, {
    headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: "application/vnd.github+json" },
  });
  if (!answer.ok) throw new Error(`${path}: HTTP ${answer.status}`);
  return (await answer.json()) as T;
}

function changedSince(sha: string): string[] | null {
  try {
    // A branch that was pushed over is not in the clone, but often still on GitHub.
    try {
      git("cat-file", "-e", `${sha}^{commit}`);
    } catch {
      git("fetch", "--quiet", "--depth=1", "origin", sha);
    }
    // Without renames, so that a moved file counts where it was too.
    return git("diff", "--name-only", "--no-renames", "-z", sha, "HEAD")
      .split("\0")
      .filter(Boolean)
      .flatMap((path) =>
        path === WORKFLOW
          ? workflowChanges(git("show", `${sha}:${path}`), git("show", `HEAD:${path}`))
          : [path],
      );
  } catch {
    return null;
  }
}

async function earlier(): Promise<Earlier[]> {
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString().slice(0, 10);
  const { workflow_runs: runs } = await github<{
    workflow_runs: {
      id: number;
      head_sha: string;
      head_repository: { full_name: string } | null;
    }[];
  }>(`actions/workflows/ci.yml/runs?per_page=${RUNS}&created=%3E%3D${since}`);
  const names: readonly string[] = Object.values(JOBS);
  const results = await Promise.all(
    runs
      // Results from a fork are its own.
      .filter((run) => run.head_repository?.full_name === GITHUB_REPOSITORY)
      .map(async (run) => {
        const { jobs } = await github<{ jobs: { name: string; conclusion: string | null }[] }>(
          `actions/runs/${run.id}/jobs?per_page=100`,
        );
        const passed = jobs.filter((j) => j.conclusion === "success").map((j) => j.name);
        return { sha: run.head_sha, passed };
      }),
  );
  return results
    .filter(({ passed }) => passed.some((name) => names.includes(name)))
    .map((result) => ({ ...result, changed: changedSince(result.sha) }));
}

let commits: Earlier[] = [];
if (EVERYTHING !== "true") {
  try {
    commits = await earlier();
  } catch (error) {
    console.log(`::warning::Everything runs: ${error instanceof Error ? error.message : "failed"}`);
  }
}
const planned = plan(commits);
const lines = (Object.keys(JOBS) as Job[]).map(
  (job) => `| ${JOBS[job]} | ${planned[job] ? `passed on ${planned[job].slice(0, 7)}` : "runs"} |`,
);
console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `| Job | |\n| --- | --- |\n${lines.join("\n")}\n`,
  );
}
const output = Object.entries(outputs(planned)).map(([key, value]) => `${key}=${value}\n`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output.join(""));
