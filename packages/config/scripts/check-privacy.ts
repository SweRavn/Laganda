// SPDX-License-Identifier: AGPL-3.0-only
// Is there something about people that the privacy notice does not know of?
//   node packages/config/scripts/check-privacy.ts
//   node packages/config/scripts/check-privacy.ts --manifest <AndroidManifest.xml> [--development]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { foundIn, manifestProblems, noticeProblems, sectionsIn } from "./privacy-notice.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const [option, manifest, variant] = process.argv.slice(2);
if (option && (option !== "--manifest" || !manifest || (variant && variant !== "--development"))) {
  throw new Error("usage: check-privacy.ts [--manifest <AndroidManifest.xml> [--development]]");
}
const problems = manifest
  ? manifestProblems(readFileSync(manifest, "utf8"), variant === "--development")
  : noticeProblems(foundIn(root), sectionsIn(root));
for (const problem of problems) {
  console.error(process.env.GITHUB_ACTIONS ? `::error::${problem}` : `error: ${problem}`);
}
if (problems.length > 0) process.exitCode = 1;
else console.log("The privacy notice has thought of everything that is here.");
