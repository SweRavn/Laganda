// SPDX-License-Identifier: AGPL-3.0-only
// @laganda/shared has one entry with every schema of the product. Importing
// one name from it makes them all, which took the app a quarter of its start
// and grew with every new function. In the bundle each import goes to the file
// that has the name instead; the source keeps the one entry (metro-transformer.js).
/* eslint-disable @typescript-eslint/no-require-imports -- Metro loads transformers as CommonJS */
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");

// The one that compiles the app.
const babel = createRequire(require.resolve("expo/package.json"))("@babel/core");

const ENTRY = path.join(__dirname, "..", "..", "packages", "shared", "src", "index.ts");

const parse = (source, filename) =>
  babel.parseSync(source, {
    filename,
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ["typescript", ...(filename.endsWith("x") ? ["jsx"] : [])] },
  }).program.body;

const nameOf = (node) => node.name ?? node.value;

/** The names a file exports as values, each with the file that has it. */
function valuesOf(file, found) {
  for (const node of parse(readFileSync(file, "utf8"), file)) {
    if (node.exportKind === "type") continue;
    const from = node.source && path.resolve(path.dirname(file), node.source.value);
    if (node.type === "ExportAllDeclaration") {
      valuesOf(from, found);
    } else if (node.type === "ExportNamedDeclaration") {
      for (const s of node.specifiers) {
        if (s.exportKind === "type") continue;
        // A renamed one stays with the file that renames it.
        const name = nameOf(s.exported);
        const further = from && name === nameOf(s.local) && valuesOf(from, new Map()).get(name);
        found.set(name, further || file);
      }
      const made = node.declaration;
      if (made?.id) found.set(made.id.name, file);
      for (const d of made?.declarations ?? []) {
        for (const name of Object.keys(babel.types.getBindingIdentifiers(d.id)))
          found.set(name, file);
      }
    }
  }
  return found;
}

let files;
const sharedFiles = () => (files ??= valuesOf(ENTRY, new Map()));

/** `source` with its imports from "@laganda/shared" going to the files, on the same lines. */
function rewriteSharedImports(source, filename) {
  if (!source.includes('"@laganda/shared"')) return source;
  let result = source;
  const imports = parse(source, filename)
    .filter((n) => n.type === "ImportDeclaration" && n.source.value === "@laganda/shared")
    .filter(
      (n) => n.importKind !== "type" && n.specifiers.every((s) => s.type === "ImportSpecifier"),
    );
  for (const node of imports.reverse()) {
    const byFile = new Map();
    const types = [];
    for (const s of node.specifiers) {
      const name = nameOf(s.imported);
      const file = sharedFiles().get(name);
      const local = name === s.local.name ? name : `${name} as ${s.local.name}`;
      // Not a value: a type, which the compiler leaves out.
      if (s.importKind === "type" || !file) {
        types.push(local);
        continue;
      }
      byFile.set(file, [...(byFile.get(file) ?? []), local]);
    }
    const lines = source.slice(node.start, node.end).split("\n").length - 1;
    const text = [...byFile].map(([file, names]) => {
      let to = path.relative(path.dirname(filename), file).split(path.sep).join("/");
      if (!to.startsWith(".")) to = `./${to}`;
      return `import { ${names.join(", ")} } from ${JSON.stringify(to)};`;
    });
    if (types.length > 0) text.push(`import type { ${types.join(", ")} } from "@laganda/shared";`);
    result =
      result.slice(0, node.start) + text.join(" ") + "\n".repeat(lines) + result.slice(node.end);
  }
  return result;
}

module.exports = { rewriteSharedImports, sharedFiles };
