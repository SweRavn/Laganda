// SPDX-License-Identifier: AGPL-3.0-only
import { loadEnvFiles } from "@laganda/server-kit/env";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_SERVER } from "next/constants.js";

import { SITE_PREVIEW_SOURCE } from "./src/server/public-path.ts";
import { FRAMED_HEADERS, SECURITY_HEADERS } from "./src/server/security-headers.ts";

// Development: the repository's .env.local (pnpm dev). In production the
// environment comes from the deployment.
loadEnvFiles();

/**
 * With `inlineCss`, Next.js 16.4 writes the sheet's own addresses (typefaces,
 * icons) without `/_next`, and they answer 404. This puts it back, and stops
 * the build when there is nothing left to correct.
 */
function correctSheetAddresses(rules: unknown): number {
  if (Array.isArray(rules)) return rules.reduce((n: number, r) => n + correctSheetAddresses(r), 0);
  if (typeof rules !== "object" || rules === null) return 0;
  const rule = rules as Record<string, unknown>;
  let corrected = ["rules", "oneOf", "use"].reduce((n, k) => n + correctSheetAddresses(rule[k]), 0);
  const options = rule.options as { publicPath?: unknown } | undefined;
  if (/mini-css-extract-plugin/.test(String(rule.loader)) && options?.publicPath === "/") {
    options.publicPath = "/_next/";
    corrected += 1;
  }
  return corrected;
}

/** Four digits hold ten thousand modules; near that, finding a free number never ends. */
const MOST_MODULES = 9000;

interface Compilation {
  modules: { size: number };
  hooks: { beforeModuleIds: { tap(name: string, check: () => void): void } };
}
interface Compiler {
  hooks: { compilation: { tap(name: string, each: (compilation: Compilation) => void): void } };
}
interface Webpack {
  ids: { DeterministicModuleIdsPlugin: new (options: object) => unknown };
}
interface WebpackConfig {
  module: { rules: unknown };
  optimization: { moduleIds?: unknown };
  plugins: unknown[];
}

/**
 * Module numbers of four digits. webpack goes over to five digits for all of
 * them when there are more than 5,000, and that alone made every page 1.6 KB
 * heavier (docs/performance.md).
 */
function shortModuleNumbers(webpackConfig: WebpackConfig, webpack: Webpack): void {
  webpackConfig.optimization.moduleIds = false;
  webpackConfig.plugins.push(
    {
      apply: (compiler: Compiler) => {
        compiler.hooks.compilation.tap("MostModules", (compilation) => {
          compilation.hooks.beforeModuleIds.tap("MostModules", () => {
            if (compilation.modules.size > MOST_MODULES)
              throw new Error("Too many modules for shortModuleNumbers (next.config.ts)");
          });
        });
      },
    },
    new webpack.ids.DeterministicModuleIdsPlugin({ maxLength: 4, fixedLength: true }),
  );
}

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Workspace packages are TypeScript source.
  transpilePackages: [
    "@laganda/shared",
    "@laganda/editor",
    "@laganda/help",
    "@laganda/i18n",
    "@laganda/server-kit",
    "@laganda/ui",
    "@laganda/api-client",
  ],
  serverExternalPackages: ["ioredis"],
  typedRoutes: false,
  // Do not write an AGENTS.md into the app directory.
  agentRules: false,
  // The style sheet inside the document: the first paint waits for it
  // (docs/performance.md; allowed by its checksum, src/server/page-sheets.ts).
  // forbidden() for API 403s (the forbidden page).
  // @laganda/ui is imported from its parts: from the index, every page loads
  // the menu and the club switcher again.
  experimental: { inlineCss: true, authInterrupts: true, optimizePackageImports: ["@laganda/ui"] },
  // A help page and the index as JSON beside the page itself (P3.14): one
  // address cannot be both a page and a file, so the files have a route of their own.
  webpack(webpackConfig: WebpackConfig, { dev, isServer, webpack }) {
    if (!dev && !isServer) shortModuleNumbers(webpackConfig, webpack as Webpack);
    if (correctSheetAddresses(webpackConfig.module.rules) === 0 && !dev && !isServer)
      throw new Error("inlineCss: no address to correct; is correctSheetAddresses still needed?");
    return webpackConfig;
  },
  rewrites() {
    return Promise.resolve([
      { source: "/help/:locale/:file.json", destination: "/help-files/:locale/:file" },
      {
        source: "/help/:locale/pictures/:file.webp",
        destination: "/help-files/:locale/pictures/:file",
      },
    ]);
  },
  headers() {
    // The last that matches decides: one page may be framed, by this site only.
    return Promise.resolve([
      { source: "/:path*", headers: [...SECURITY_HEADERS] },
      { source: SITE_PREVIEW_SOURCE, headers: [...FRAMED_HEADERS] },
    ]);
  },
};

// next-intl's plugin only sets up the build. It also loads a compiler that
// unpacks native code to disk, which the production container's read-only
// file system refuses (S.3), so the production server starts without it.
export default async function nextConfig(phase: string): Promise<NextConfig> {
  if (phase === PHASE_PRODUCTION_SERVER) return config;
  // The help pages from their Markdown files (P3.14), so that `next dev` and
  // `next build` always have them. Texts with mistakes stop a build only.
  const { writeHelp } = await import("@laganda/help/write");
  const force = phase === PHASE_DEVELOPMENT_SERVER;
  const problems = writeHelp({ force });
  if (problems.length > 0) {
    if (!force) throw new Error(`Help texts:\n${problems.join("\n")}`);
    console.warn(problems.join("\n"));
  }
  const { default: createNextIntlPlugin } = await import("next-intl/plugin");
  return createNextIntlPlugin("./src/i18n/request.ts")(config);
}
