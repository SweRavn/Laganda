// SPDX-License-Identifier: AGPL-3.0-only
// Reads exercises from a Markdown file (mall.md shows how it is written). Each
// main heading is an exercise: "#", or "##" in a file that has no "#". Lines
// such as "Kategori: Ben" right under it say more; the rest is the description.
// What stands before the first heading is not read.

const FACTS = {
  kategori: "category",
  set: "sets",
  omgångar: "sets",
  antal: "amount",
  reps: "amount",
  tid: "amount",
  "antal eller tid": "amount",
};
const FACT = /^\s*(?:[-*]\s+)?\**([a-zåäö ]+?)\**\s*:\s*\**\s*(.*?)\s*\**\s*$/i;
const plain = (s) =>
  s
    .replace(/\s+#+\s*$/, "")
    .replace(/\*\*|__/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** { exercises: [{ name, category, text, sets, amount }], problems: [text] } */
export function readExercises(source) {
  const lines = source
    .replace(/^\ufeff/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n");
  // A "#" inside a block of code is no heading.
  let code = false;
  const levels = lines.map((line) => {
    if (/^\s*(```|~~~)/.test(line)) code = !code;
    return code ? 0 : (/^(#{1,6})\s+\S/.exec(line)?.[1].length ?? 0);
  });
  const main = levels.includes(1) ? 1 : 2;

  const found = [];
  lines.forEach((line, i) => {
    if (levels[i] === main) found.push({ name: plain(line.replace(/^#+/, "")), lines: [] });
    // Only three levels are drawn.
    else found.at(-1)?.lines.push(levels[i] > 3 ? line.replace(/^#+/, "###") : line);
  });

  const exercises = [];
  const problems = [];
  const names = new Set();
  for (const { name, lines: rest } of found) {
    const x = { name, category: "", text: "", sets: null, amount: "" };
    while (rest.length) {
      const [, word, value] = FACT.exec(rest[0]) ?? [];
      const fact = FACTS[word?.trim().toLowerCase()];
      if (rest[0].trim() && !fact) break;
      rest.shift();
      if (fact === "sets") {
        const n = Number(value);
        if (Number.isInteger(n) && n >= 1 && n <= 20) x.sets = n;
        else problems.push(`${name}: antalet set ska vara 1 till 20.`);
      } else if (fact) x[fact] = plain(value);
    }
    x.text = rest.join("\n").trim();
    const same = name.toLocaleLowerCase("sv");
    if (names.has(same)) problems.push(`${name}: står två gånger. Bara den första tas med.`);
    else if (name.length > 80) problems.push(`${name.slice(0, 40)} …: namnet är för långt.`);
    else if (x.category.length > 40) problems.push(`${name}: kategorin är för lång.`);
    else if (x.amount.length > 40) problems.push(`${name}: antalet är för långt.`);
    else if (x.text.length > 5000) problems.push(`${name}: beskrivningen är för lång.`);
    else if (name) {
      names.add(same);
      exercises.push(x);
    }
  }
  return { exercises, problems };
}
