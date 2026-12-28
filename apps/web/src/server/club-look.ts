// SPDX-License-Identifier: AGPL-3.0-only
// A club's colours for the pages for members as a small style sheet (P3.32,
// ADR 0092): its address says the one or two colours, its class carries them,
// as for the public pages (public-theme.ts). It replaces the accents, the
// focus ring and the club's line of tokens.css and nothing else, in the light
// and the dark theme. A header with a style or something behind its text has
// its rules in the same sheet, and its class says which: a club without one
// gets nothing of it. The page's own style sheet may come after this one:
// a rule here wins by being more specific, or over a layer, never by its place.
// The mark in the header has an address of its own too: drawn in the page it
// was sent twice, as HTML and as data (docs/performance.md).

import {
  HEADER_BACKDROPS,
  HEADER_BASES,
  HEADER_PATTERNS,
  HEADER_STYLES,
  type HeaderBase,
  headerColours,
  headerOf,
  type HeaderShape,
  HEX_COLOUR,
  isProductLook,
  LOOK_VARIANTS,
  lookAccent,
  type LookBase,
  type LookColours,
  type LookHeader,
  lookPrimary,
  lookTheme,
  markSvg,
  patternSvg,
} from "@laganda/shared";

/** What the style sheet is computed from; no accent: the first colour's own line. */
export interface ColourPair {
  primary: string;
  accent: string | null;
  header: HeaderShape | null;
}
export const colourPair = (look: LookBase & LookHeader): ColourPair => ({
  primary: lookPrimary(look),
  accent: lookAccent(look),
  header: headerOf(look),
});
/** The product's own look without a header of the club's needs no style sheet. */
export const isPlainLook = (look: LookBase & LookHeader): boolean =>
  isProductLook(look) && !headerOf(look);

const shapeName = ({ style, backdrop }: HeaderShape): string =>
  [style, backdrop].filter(Boolean).join("-");
/** The class of a header (and of the previews'), whose rules are in the club's sheet. */
export const headerClass = (look: LookHeader | null | undefined): string => {
  const shape = look ? headerOf(look) : null;
  return shape ? `hd-${shapeName(shape)}` : "";
};
const nameOf = ({ primary, accent, header }: ColourPair): string =>
  [
    ...[primary, accent].flatMap((c) => (c ? [c.slice(1)] : [])),
    ...(header ? [shapeName(header)] : []),
  ].join("-");
export const lookClass = (colours: ColourPair): string => `cl-${nameOf(colours)}`;
export const lookHref = (colours: ColourPair): string => `/club-look/${nameOf(colours)}.css`;

/** What a header is computed to be, as variables: the nearest theme's apply (a preview in a page). */
export function headerVariables(
  { primary, accent, header }: ColourPair,
  base: HeaderBase,
): Record<string, string> {
  if (!header) return {};
  const c = headerColours({ primary, accent }, header.style, header.backdrop, base);
  return {
    "--hd-bg": c.bg,
    "--hd-fg": c.fg,
    "--hd-muted": c.muted,
    "--hd-border": c.border,
    "--hd-chosen": c.chosen,
    ...(header.backdrop === "picture"
      ? { "--hd-share": String(c.picture) }
      : header.backdrop
        ? { "--hd-pattern": c.pattern }
        : {}),
  };
}

/** What stands in the header itself. What opens from it keeps the page's colours. */
const ON_HEADER = ":is(.hd-item,.topbar>a,.tb-club>button,.tb-as>button,.tb-me>button,.i-bell)";
const ITEM =
  "{color:var(--hd-fg);--ca-fg:var(--hd-fg);--ca-muted:var(--hd-muted);--ca-border:var(--hd-border);" +
  "--ca-surface:var(--hd-chosen);--ca-accent-soft:var(--hd-chosen);--ca-accent:var(--hd-fg);" +
  "--ca-accent-fg:var(--hd-bg);--ca-focus:var(--hd-fg)}";

/**
 * The rules of a header, the same whatever the colours are. The pattern is a
 * mask in a file of its own: the browser opens it after the first paint, and
 * neither it nor a picture moves anything (docs/performance.md).
 */
export function headerRules(header: HeaderShape): string {
  const h = `.hd-${shapeName(header)}`;
  const { style, backdrop } = header;
  return [
    `${h}{position:relative;background:var(--hd-bg)}`,
    `${h} :is(.topbar,.hd-item){position:relative}`,
    `${h} ${ON_HEADER}${ITEM}`,
    // The menu's rows stand in the header on a computer; on a phone it is a sheet of its own.
    `@media (width>=40rem){${h} .mainmenu${ITEM}${h} .findbox>input{--ca-focus:var(--hd-fg)}}`,
    `@supports not selector(:popover-open){${h} .mainmenu${ITEM}}`,
    // The phone's button for search, until it is opened over the row.
    `@media (width<40rem){${h} .findbox:not(:has(>input:focus,>div)){color:var(--hd-fg);--ca-focus:var(--hd-fg)}}`,
    ...(style === "classic"
      ? [
          `${h}{border-bottom-style:double}`,
          `${h} :is(.hd-name,.tb-club>button){font-family:ui-serif,Georgia,"Times New Roman",serif}`,
        ]
      : []),
    ...(backdrop === "picture"
      ? [
          `${h}>.hd-pic{position:absolute;inset:0;width:100%;height:100%;max-width:none;object-fit:cover;opacity:var(--hd-share)}`,
          `@media (forced-colors:active){${h}>.hd-pic{display:none}}`,
        ]
      : backdrop
        ? [
            `${h}::before{content:"";position:absolute;inset:0;background:var(--hd-pattern);mask:url(/club-look/pattern-${backdrop}.svg)}`,
            `@media (forced-colors:active){${h}::before{display:none}}`,
          ]
        : []),
  ].join("\n");
}

const variables = (c: LookColours, header: Record<string, string>): string =>
  Object.entries({
    ...header,
    "--ca-accent": c.accent,
    "--ca-accent-fg": c.accentFg,
    "--ca-accent-soft": c.accentSoft,
    "--ca-focus": c.accent,
    "--ca-club-line": c.line,
  })
    .map(([key, value]) => `${key}:${value}`)
    .join(";");

/** The header that the rest of an address names: "", "-bold", "-clear-waves"; undefined: none such. */
export function headerInName(rest: string): HeaderShape | null | undefined {
  if (!rest) return null;
  const [, styleName, backdropName, more] = rest.split("-");
  const style = HEADER_STYLES.find((s) => s === styleName);
  const backdrop = HEADER_BACKDROPS.find((b) => b === backdropName) ?? null;
  if (!style || more !== undefined || (backdropName !== undefined && !backdrop)) return undefined;
  return { style, backdrop };
}

/** The style sheet for an address, or null if it does not name one or two colours. */
export function lookStylesheet(name: string): string | null {
  const [, first, second, rest = ""] =
    /^([0-9a-f]{6})(?:-([0-9a-f]{6}))?((?:-[a-z]+){0,2})\.css$/.exec(name) ?? [];
  const header = headerInName(rest);
  if (!first || header === undefined) return null;
  const pair: ColourPair = {
    primary: `#${first}`,
    accent: second ? `#${second}` : null,
    header,
  };
  if (!HEX_COLOUR.test(pair.primary) || (pair.accent && !HEX_COLOUR.test(pair.accent))) return null;
  const { light, dark } = lookTheme(pair.primary, pair.accent);
  const c = `.${lookClass(pair)}`;
  const onLight = variables(light, headerVariables(pair, HEADER_BASES.light));
  const onDark = variables(dark, headerVariables(pair, HEADER_BASES.dark));
  // The page's theme as tokens.css decides it; [data-preview] is the settings' preview.
  return `:root${c},${c}[data-preview="light"]{${onLight}}
@media (prefers-color-scheme:dark){:root${c}:not([data-theme="light"]){${onDark}}}
:root${c}[data-theme="dark"],${c}[data-preview="dark"]{${onDark}}
${header ? `${headerRules(header)}\n` : ""}`;
}

/** The mark of a look: its variant, and the club's own first colour if it has one; the product's without a look. */
export const markHref = (look: LookBase | null | undefined): string =>
  `/club-look/${look?.variant ?? "general"}${look?.primaryColour ? `-${look.primaryColour.slice(1)}` : ""}.svg`;

/** The mark or the pattern for an address, or null if it names neither. */
export function markFile(name: string): string | null {
  const pattern = HEADER_PATTERNS.find((p) => name === `pattern-${p}.svg`);
  if (pattern) return patternSvg(pattern);
  const [, found, colour] = /^([a-z]+)(?:-([0-9a-f]{6}))?\.svg$/.exec(name) ?? [];
  const variant = LOOK_VARIANTS.find((v) => v === found);
  if (!variant) return null;
  return markSvg({ variant, primaryColour: colour ? `#${colour}` : null, accentColour: null });
}
