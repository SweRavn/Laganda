// SPDX-License-Identifier: AGPL-3.0-only
// Writes `libraries.json` beside the lock file (S.8, ADR 0111): what this
// version runs, for the nightly look for known vulnerabilities. The images
// run it when they are built (Dockerfile); by hand: `pnpm libraries:list`.
//   node packages/config/scripts/write-libraries.ts [<file>]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { libraryList } from "./libraries.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const out = process.argv[2] ?? `${root}/libraries.json`;
const list = libraryList(
  readFileSync(`${root}/pnpm-lock.yaml`, "utf8"),
  readFileSync(`${root}/osv-scanner.toml`, "utf8"),
);
writeFileSync(out, `${JSON.stringify(list)}\n`);
const count = (place: string) =>
  list.libraries.filter((l) => (l.places as string[]).includes(place)).length;
console.log(
  `${list.libraries.length} libraries (${count("server")} on the server, ${count("app")} in the app, ` +
    `${count("tools")} only in tools) and ${list.exceptions.length} exceptions: ${out}`,
);
