// SPDX-License-Identifier: AGPL-3.0-only
// The build step (P3.14): writes dist/help.json, which the web serves page
// by page, and dist/solutions.json (P3.45). Its next.config.ts runs this before `next dev` and `next build`,
// so there is nothing to remember; while writing texts, `pnpm dev` (the
// package's `dev` script) runs it again on every change.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import {
  buildHelp,
  buildSolutions,
  helpProblems,
  readHelp,
  readSolutions,
  solutionProblems,
} from "./build.ts";
import { readManifesto } from "./manifesto.ts";
import { newsProblems, readNews } from "./news.ts";
import { pictureSize } from "./pictures.ts";

const DIST = new URL("../dist/", import.meta.url);

/** Only when something changed, and never half a file: a server may be reading it. */
function write(name: string, value: unknown): void {
  const file = new URL(name, DIST);
  const json = JSON.stringify(value);
  try {
    if (readFileSync(file, "utf8") === json) return;
  } catch {
    // Not written yet.
  }
  mkdirSync(DIST, { recursive: true });
  const partial = new URL(`${name}.${process.pid}`, DIST);
  writeFileSync(partial, json);
  renameSync(partial, file);
}

/** Returns the problems found; no help is written then, except by `force`. */
export function writeHelp({ force = false }: { force?: boolean } = {}): string[] {
  // The About page's manifesto.
  write("manifesto.json", readManifesto());
  const sources = readHelp();
  const solutionSources = readSolutions();
  const problems = [
    ...helpProblems(sources),
    ...solutionProblems(solutionSources, sources),
    // Nothing is written of the news (the API reads the files), but the same build checks them.
    ...newsProblems(readNews(), sources),
  ];
  if (problems.length > 0 && !force) return problems;
  const solutions = buildSolutions(solutionSources, sources);
  write("solutions.json", solutions);
  write("help.json", buildHelp(sources, { picture: pictureSize, solutions }));
  return problems;
}
