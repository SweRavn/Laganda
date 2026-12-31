// SPDX-License-Identifier: AGPL-3.0-only
// Expo's Metro transformer, with the message catalogues of @laganda/i18n
// trimmed: namespaces only the web app, emails or the server use
// (src/i18n/web-only-namespaces.json), and the short help texts of pages only
// the web has (web-only-help-topics.json), are left out of the app bundle, so
// they do not count against its size budget (ADR 0028). A test keeps the
// app from using what is on the lists.
// Imports from "@laganda/shared" go to the files that have the names
// (shared-imports.js), so that Home does not make every schema there is.
/* eslint-disable @typescript-eslint/no-require-imports -- Metro loads transformers as CommonJS */
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");

const upstreamPath = process.env.LAGANDA_UPSTREAM_TRANSFORMER;
if (!upstreamPath) throw new Error("metro.config.js sets LAGANDA_UPSTREAM_TRANSFORMER");
const upstream = require(upstreamPath);

const { rewriteSharedImports, sharedFiles } = require("./shared-imports.js");

const listFile = path.join(__dirname, "src", "i18n", "web-only-namespaces.json");
const listText = readFileSync(listFile, "utf8");
const webOnly = new Set(JSON.parse(listText));
const topicsText = readFileSync(
  path.join(__dirname, "src", "i18n", "web-only-help-topics.json"),
  "utf8",
);
const webOnlyTopics = JSON.parse(topicsText);
const CATALOGUE = /[\\/]packages[\\/]i18n[\\/]messages[\\/][a-z]{2}\.json$/;

module.exports = {
  ...upstream,
  transform(config, projectRoot, filename, data, options) {
    if (CATALOGUE.test(filename)) {
      const catalogue = JSON.parse(data.toString("utf8"));
      for (const namespace of webOnly) {
        // "facilities.setup": only that part of the namespace.
        const [name, part] = namespace.split(".");
        if (part) delete catalogue[name]?.[part];
        else delete catalogue[name];
      }
      for (const topic of webOnlyTopics) {
        const [area, name] = topic.split(".");
        delete catalogue.helpTopics?.[area]?.[name];
      }
      data = Buffer.from(JSON.stringify(catalogue), "utf8");
    } else if (/\.tsx?$/.test(filename)) {
      const source = data.toString("utf8");
      const rewritten = rewriteSharedImports(source, path.resolve(projectRoot, filename));
      if (rewritten !== source) data = Buffer.from(rewritten, "utf8");
    }
    return upstream.transform(config, projectRoot, filename, data, options);
  },
  getCacheKey(config) {
    const own = createHash("sha256")
      .update(readFileSync(__filename))
      .update(listText)
      .update(topicsText)
      .update(readFileSync(require.resolve("./shared-imports.js")))
      .update(JSON.stringify([...sharedFiles()]))
      .digest("hex");
    return `${upstream.getCacheKey(config)}-${own}`;
  },
};
