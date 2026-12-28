// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { type Job, JOBS, jobsFor, outputs, plan, workflowChanges } from "./ci-plan.ts";

const ALL = Object.keys(JOBS) as Job[];
const everyName = Object.values(JOBS);
const needed = (planned: Record<Job, string | null>) => ALL.filter((job) => !planned[job]);

describe("what a file counts for", () => {
  it.each([
    ["apps/mobile/src/app/help/help.test.tsx", []],
    ["docs/roadmap.md", []],
    ["README.md", []],
    ["experiments/tournament/server.mjs", []],
    ["apps/mobile/maestro/42-budget.yaml", ["mobile"]],
    ["apps/api/src/request-budgets.integration.test.ts", ["integration-off", "integration-on"]],
    ["apps/web/e2e/production.spec.ts", ["production"]],
  ])("%s", (path, jobs) => {
    expect(jobsFor(path)).toEqual(jobs);
  });

  it("counts for every job unless a rule says otherwise", () => {
    for (const path of [
      ".github/workflows/ci.yml",
      ".github/workflows/ci.yml#",
      ".github/workflows/ci.yml#a-new-job",
      "docs/demodata/clubs.yaml",
      "packages/db/migrations/0001_init.sql",
      "packages/help/texts/sv/start.md",
      "apps/api/src/main.ts",
      "pnpm-lock.yaml",
      "something/new",
    ]) {
      expect(jobsFor(path), path).toEqual(ALL);
    }
  });
});

describe("the plan", () => {
  it("runs everything without an earlier result", () => {
    expect(needed(plan([]))).toEqual(ALL);
  });

  it("does not run again what a corrected test did not touch", () => {
    const passed = everyName.filter((name) => name !== JOBS.mobile);
    const planned = plan([{ sha: "a", passed, changed: ["apps/mobile/maestro/42-budget.yaml"] }]);
    expect(needed(planned)).toEqual(["mobile"]);
    expect(planned.backup).toBe("a");
  });

  it("runs what failed again, also when nothing it depends on changed", () => {
    const passed = everyName.filter((name) => name !== JOBS["browser-2"]);
    expect(needed(plan([{ sha: "a", passed, changed: [] }]))).toEqual(["browser-2"]);
  });

  it("takes each job's result from the commit that has it", () => {
    const planned = plan([
      { sha: "b", passed: [JOBS.mobile], changed: ["docs/roadmap.md"] },
      { sha: "a", passed: everyName, changed: ["apps/mobile/src/app/index.tsx"] },
    ]);
    expect(planned.mobile).toBe("b");
    expect(planned.production).toBe("a");
    expect(needed(planned)).toEqual(["integration-off", "integration-on"]);
  });

  it("does not use a commit it cannot compare with", () => {
    expect(needed(plan([{ sha: "a", passed: everyName, changed: null }]))).toEqual(ALL);
  });
});

describe("ci.yml", () => {
  const workflow = readFileSync(
    new URL("../../../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );

  it("counts a change in one job for that job", () => {
    const changed = workflowChanges(
      workflow,
      workflow.replace("            apps/web/.lighthouseci/\n", ""),
    );
    expect(changed).toEqual([".github/workflows/ci.yml#production"]);
    expect(changed.flatMap(jobsFor)).toEqual(["production"]);
  });

  it("counts a change around the jobs for all, and a comment for none", () => {
    const around = workflow.replace("cancel-in-progress: true", "cancel-in-progress: false");
    expect(workflowChanges(workflow, around)).toEqual([".github/workflows/ci.yml#"]);
    expect(workflowChanges(workflow, `# More\n${workflow}`)).toEqual([]);
  });

  it("has the jobs under the names the plan looks for", () => {
    for (const name of [
      "Integration tests (${{ matrix.name }})",
      "Browser tests (part ${{ matrix.part }})",
      JOBS.production,
      JOBS.backup,
      JOBS.mobile,
    ]) {
      expect(workflow).toContain(`name: ${name}\n`);
    }
  });

  it("reads what the plan writes", () => {
    const written = outputs(plan([]));
    for (const key of Object.keys(written)) {
      expect(workflow).toContain(`${key}: \${{ steps.plan.outputs.${key} }}`);
    }
    expect(JSON.parse(written.browser!)).toEqual([1, 2, 3, 4]);
    const integration = JSON.parse(written.integration!) as { name: string }[];
    expect(integration.map((m) => m.name)).toEqual(["billing off", "billing on"]);
  });
});
