// SPDX-License-Identifier: AGPL-3.0-only
// Vitest globalSetup for integration tests: builds the template database once
// per run (or reuses it when the migrations have not changed). The check of the
// policies needs no database, so it stops a run before it starts.
import { assertPolicies } from "../policy-checks.ts";
import { ensureTemplate } from "./template.ts";

export async function setup(): Promise<void> {
  assertPolicies();
  await ensureTemplate();
}
