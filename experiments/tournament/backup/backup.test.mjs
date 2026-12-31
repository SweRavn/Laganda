// SPDX-License-Identifier: AGPL-3.0-only
// The small apps' copies: what is in them, how long they stay, and putting one back.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fs.mkdtempSync(join(tmpdir(), "copies-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const data = join(root, "data");
const store = join(root, "copies");
const put = (file, text) => {
  fs.mkdirSync(dirname(join(data, file)), { recursive: true });
  fs.writeFileSync(join(data, file), text);
};
const has = (dir, file) => fs.existsSync(join(dir, file));
const run = (...args) =>
  spawnSync(process.execPath, [fileURLToPath(new URL("backup.mjs", import.meta.url)), ...args], {
    env: { ...process.env, DATA_DIR: data, COPIES_DIR: store },
    encoding: "utf8",
  });
const copies = () => run("list").stdout.trim().split("\n");

test("copies tournaments, banks and pictures, not feedback, and puts them back", () => {
  put("cup.json", "1");
  put("training/bank.json", "1");
  put("training/bank/a.jpg", "a");
  put("training/other.json", "1");
  put("feedback/secret.json", "1");
  assert.equal(run("write").status, 0);
  const [made] = copies();
  // As if made last night.
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().replace(/[-:]|\.\d+/g, "");
  const first = day(1);
  fs.renameSync(join(store, made), join(store, first));
  fs.cpSync(join(store, first), join(store, day(29)), { recursive: true });
  assert.equal(fs.statSync(join(store, first, "cup.json")).mode & 0o777, 0o400, "read-only");
  assert.ok(!has(join(store, first), "feedback") && !has(join(store, first), "backup"));

  put("training/bank.json", "2");
  put("training/bank/b.jpg", "b");
  fs.rmSync(join(data, "cup.json"));
  assert.equal(run("write").status, 0);
  assert.equal(copies().length, 2, "the one from 29 days ago is gone");
  const second = copies()[1];
  assert.ok(!has(join(store, second), "cup.json"));
  const inode = (copy) => fs.statSync(join(store, copy, "training/bank/a.jpg")).ino;
  assert.equal(inode(first), inode(second), "a picture is kept once");
  assert.ok(JSON.parse(fs.readFileSync(join(data, "backup/last.json"), "utf8")).at > 0);

  // One bank, and nothing else.
  fs.rmSync(join(data, "training/bank"), { recursive: true });
  put("training/other.json", "3");
  assert.equal(run("restore", first, "bank").status, 0);
  const read = (file) => fs.readFileSync(join(data, file), "utf8");
  assert.deepEqual([read("training/bank.json"), read("training/bank/a.jpg")], ["1", "a"]);
  assert.ok(read("training/other.json") === "3" && !has(data, "cup.json"));

  // Everything, on an empty server.
  fs.rmSync(data, { recursive: true });
  fs.mkdirSync(data);
  assert.equal(run("restore", first).status, 0);
  assert.equal(read("cup.json") + read("training/other.json") + read("training/bank/a.jpg"), "11a");
  assert.equal(run("restore", "../data").status, 1);
  assert.equal(run("restore", first, "nobody").status, 1);
});
