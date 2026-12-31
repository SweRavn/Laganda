// SPDX-License-Identifier: AGPL-3.0-only
// Read-only copies of the small apps' data on the same machine, where the apps cannot
// reach them (../README.md, "Backup").
//
//   nightly             once a day, after 02 UTC (what the container does)
//   write               now
//   list                the copies there are
//   restore COPY [ID]   puts everything in a copy back, or one tournament or
//                       training bank; stop the server first
//
// A copy is a directory with the tournaments and training banks. Pictures never
// change, so one that the copy before has is linked and takes no more room.
// Feedback is left out: everything in it is gone after ten days, and so it stays.
import fs from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const DATA = process.env.DATA_DIR ?? "/data";
const COPIES = process.env.COPIES_DIR ?? "/copies";
const KEEP_DAYS = 28;
const COPY = /^\d{8}T\d{6}Z$/;

const log = (text) => console.log(`${new Date().toISOString()} ${text}`);
const names = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
const copies = () =>
  names(COPIES)
    .filter((x) => COPY.test(x))
    .sort();
const nameOf = (time) => new Date(time).toISOString().replace(/[-:]|\.\d+/g, "");

/** The tournaments, banks and pictures in a directory laid out as the server's. */
function filesIn(root) {
  const json = (dir) => names(join(root, dir)).filter((x) => x.endsWith(".json"));
  const banks = json("training");
  return [
    ...json("."),
    ...banks.map((x) => join("training", x)),
    ...banks.flatMap((x) => {
      const dir = join("training", x.slice(0, -5));
      return names(join(root, dir))
        .filter((y) => y.endsWith(".jpg"))
        .map((y) => join(dir, y));
    }),
  ];
}

/**
 * A new file of our own. Not copyFile, which hands it to the owner of the first
 * one, and then may not set its mode.
 */
function copy(from, to, mode) {
  const body = fs.readFileSync(from);
  fs.rmSync(to, { force: true });
  fs.writeFileSync(to, body, { mode });
}

/** Deleted since it was listed: false, and any other error is one. */
function there(act) {
  try {
    act();
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}

/** `keep`: a copy in use, however old. */
function write(keep) {
  const now = Date.now();
  const last = copies().at(-1);
  const name = nameOf(now);
  if (name === last) return;
  // Under another name until it is whole.
  const unfinished = join(COPIES, "unfinished");
  fs.rmSync(unfinished, { recursive: true, force: true });
  let files = 0;
  for (const file of filesIn(DATA)) {
    const to = join(unfinished, file);
    fs.mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    const before = last && join(COPIES, last, file);
    if (file.endsWith(".jpg") && before && fs.existsSync(before)) fs.linkSync(before, to);
    else if (!there(() => copy(join(DATA, file), to, 0o400))) continue;
    files++;
  }
  fs.mkdirSync(unfinished, { recursive: true, mode: 0o700 });
  fs.renameSync(unfinished, join(COPIES, name));
  const oldest = nameOf(now - KEEP_DAYS * 24 * 3600_000);
  for (const old of copies().filter((x) => x < oldest && x !== keep))
    fs.rmSync(join(COPIES, old), { recursive: true });
  // For the server's /healthz/backup.
  fs.mkdirSync(join(DATA, "backup"), { recursive: true });
  fs.writeFileSync(join(DATA, "backup/last.json"), JSON.stringify({ at: now }));
  log(`${name}: ${files} files`);
}

async function nightly() {
  for (;;) {
    const now = nameOf(Date.now());
    const last = copies().at(-1);
    if (!last || (last.slice(0, 8) < now.slice(0, 8) && now.slice(9, 11) >= "02")) {
      try {
        write();
      } catch (e) {
        log(`failed, trying again in ten minutes: ${e.message}`);
      }
    }
    await wait(600_000);
  }
}

function restore(name, id) {
  if (!copies().includes(name)) throw new Error("no such copy: see list");
  const files = filesIn(join(COPIES, name)).filter(
    (x) =>
      !id ||
      [`${id}.json`, join("training", `${id}.json`)].includes(x) ||
      dirname(x) === join("training", id),
  );
  if (!files.length) throw new Error("the copy does not have it");
  // What is there now, should this be the wrong copy.
  write(name);
  const { uid, gid } = fs.statSync(DATA);
  for (const file of files) {
    const to = join(DATA, file);
    for (const dir of new Set(["training", dirname(file)])) {
      fs.mkdirSync(join(DATA, dir), { recursive: true });
      fs.chownSync(join(DATA, dir), uid, gid);
    }
    copy(join(COPIES, name, file), to, 0o644);
    fs.chownSync(to, uid, gid);
  }
  log(`${files.length} files back from ${name}`);
}

const [command, name, id] = process.argv.slice(2);
process.umask(0o022);
fs.mkdirSync(COPIES, { recursive: true });
if (command === "nightly") {
  // As the first process of a container it gets no default for the signal.
  process.on("SIGTERM", () => process.exit(0));
  await nightly();
} else if (command === "write") write();
else if (command === "list") console.log(copies().join("\n"));
else if (command === "restore" && name) restore(name, id);
else {
  console.error("usage: nightly | write | list | restore COPY [ID]");
  process.exitCode = 1;
}
