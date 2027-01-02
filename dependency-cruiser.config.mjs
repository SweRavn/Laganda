// SPDX-License-Identifier: AGPL-3.0-only
// Module boundaries (docs/architecture.md, CLAUDE.md). Checked by `pnpm lint`.

/** @type {import("dependency-cruiser").IConfiguration} */
export default {
  forbidden: [
    {
      name: "module-internals",
      comment:
        "An API module may use another module only through its public index.ts (its exported service), never its internals.",
      severity: "error",
      from: { path: "^apps/api/src/modules/([^/]+)/" },
      to: {
        path: "^apps/api/src/modules/[^/]+/",
        pathNot: ["^apps/api/src/modules/$1/", "^apps/api/src/modules/[^/]+/index\\.ts$"],
      },
    },
    {
      name: "packages-import-apps",
      comment: "Shared packages must not depend on applications.",
      severity: "error",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
    {
      name: "apps-import-other-apps",
      comment: "Applications are deployed separately; share code through packages/ instead.",
      severity: "error",
      from: { path: "^apps/([^/]+)/" },
      to: { path: "^apps/", pathNot: "^apps/$1/" },
    },
    {
      name: "editor-stands-alone",
      comment:
        "The text editor runs on the web and in the app's web view, whatever draws the page around it (ADR 0088).",
      severity: "error",
      from: { path: "^packages/editor/src/" },
      to: {
        path: "(^|/)(react|react-dom|react-native|next|next-intl|use-intl)(/|$)|^packages/ui/",
      },
    },
    {
      name: "app-without-the-editor",
      comment:
        "The app has the editor only as its built page (@laganda/editor/page): its code runs in the web view.",
      severity: "error",
      from: { path: "^apps/mobile/src/" },
      to: { path: "^(@laganda/editor|packages/editor/src)/(editor|document)|^prosemirror-" },
    },
    {
      name: "raw-database-access",
      comment:
        "Only packages/db talks to PostgreSQL directly. Everything else uses withTenant/withActor/withSystem (CLAUDE.md rule 1).",
      severity: "error",
      from: { pathNot: "^packages/db/" },
      to: { path: "(^|node_modules/)(pg|pg-pool|drizzle-orm/node-postgres)(/|$)" },
    },
    {
      name: "db-internals",
      comment: "The connection pool is internal to packages/db.",
      severity: "error",
      from: {
        path: "^packages/db/",
        pathNot: ["^packages/db/src/database\\.ts$", "^packages/db/src/internal/"],
      },
      to: { path: "^packages/db/src/internal/" },
    },
    {
      name: "production-imports-tests",
      comment: "Production code must not import tests or test helpers.",
      severity: "error",
      from: { pathNot: ["\\.test\\.ts$", "/testing/"] },
      to: { path: ["\\.test\\.ts$", "/src/testing/"] },
    },
    {
      name: "no-circular",
      comment:
        "Circular imports make module boundaries meaningless and break initialisation order.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    // The database drivers are kept in what is looked at: raw-database-access is about them.
    exclude: {
      path: "(^|/)(node_modules(?!/(\\.pnpm/)?(pg|drizzle-orm))|dist|coverage|\\.next|\\.turbo|fixtures)/",
    },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    enhancedResolveOptions: {
      extensions: [".ts", ".tsx", ".js", ".mjs", ".json"],
      conditionNames: ["import", "default"],
    },
  },
};
