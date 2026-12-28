// SPDX-License-Identifier: AGPL-3.0-only
// The colours of a club's page as a small stylesheet (P3.11, ADR 0077,
// decision 20): its address says the two colours, its class carries every
// colour of the page. A file and not a style in the page, so the same markup
// works in the settings' preview under the member pages' CSP.

import {
  HEADER_BASES,
  type HeaderShape,
  HEX_COLOUR,
  type PublicSite,
  themeColours,
} from "@laganda/shared";

import { headerClass, headerInName, headerRules, headerVariables } from "./club-look.ts";

const plain = (hex: string) => hex.slice(1);

/** A header with something behind its text (ADR 0092); the styles themselves are the page's classes. */
interface Themed {
  colours: { primary: string; accent: string };
  theme?: HeaderShape["style"];
  header?: PublicSite["header"];
}
const lookHeader = (site: Themed) =>
  site.header
    ? {
        headerStyle: site.theme,
        headerPattern: site.header.pattern,
        headerPicture: site.header.picture,
      }
    : null;
export const siteHeaderClass = (site: Themed): string => headerClass(lookHeader(site));
const nameOf = (site: Themed): string =>
  `${plain(site.colours.primary)}-${plain(site.colours.accent)}${siteHeaderClass(site).replace(/^hd/, "")}`;
export const themeClass = (site: Themed): string => `pp-${nameOf(site)}`;
export const themeHref = (site: Themed): string => `/public-theme/${nameOf(site)}.css`;

/** The stylesheet for an address, or null if it does not name two colours. */
export function themeStylesheet(name: string): string | null {
  const [, primary, accent, rest = ""] =
    /^([0-9a-f]{6})-([0-9a-f]{6})((?:-[a-z]+){0,2})\.css$/.exec(name) ?? [];
  const header = headerInName(rest);
  if (!primary || !accent || header === undefined) return null;
  const [a, b] = [`#${primary}`, `#${accent}`];
  if (!HEX_COLOUR.test(a) || !HEX_COLOUR.test(b)) return null;
  const c = themeColours(a, b);
  const variables: Record<string, string> = {
    // The page is light whatever the visitor's device prefers: the colours are computed for it.
    "color-scheme": "light",
    "--ca-bg": "#ffffff",
    "--ca-surface": "#f3f4f6",
    "--ca-surface-raised": "#ffffff",
    "--ca-fg": "#161a22",
    "--ca-muted": "#4b5362",
    "--ca-border": "#d6dae2",
    "--ca-accent": c.text,
    "--ca-accent-fg": "#ffffff",
    "--ca-focus": c.text,
    "--pp-primary": c.primary,
    "--pp-on-primary": c.onPrimary,
    "--pp-line": c.accent,
    "--pp-on-line": c.onAccent,
    ...headerVariables({ primary: c.primary, accent: c.accent, header }, HEADER_BASES.publicPage),
  };
  return `.pp-${name.slice(0, -".css".length)}{${Object.entries(variables)
    .map(([key, value]) => `${key}:${value}`)
    .join(";")}}\n${header ? `${headerRules(header)}\n` : ""}`;
}
