// SPDX-License-Identifier: AGPL-3.0-only
// The colours of a club's header (P3.32 part B, ADR 0092, decision 3): the
// club chooses a style and what is behind the text; the text's colour, the
// pattern's and how much of a picture is seen are computed, so that all text
// has at least 4.5:1 on whatever is behind it, also on the whitest and the
// blackest spot of a picture.

import { contrast } from "../public-pages/colours.ts";
import { DARK_FG, LOOK_BACKGROUNDS, LOOK_TEXT, mixColours, soft, until } from "./colours.ts";
import { HEADER_PATTERNS, type HeaderPattern } from "./patterns.ts";

/** As the public page's three themes (PUBLIC_THEMES), which this has become. */
export const HEADER_STYLES = ["clear", "bold", "classic"] as const;
export type HeaderStyle = (typeof HEADER_STYLES)[number];

/** Behind the header's text: nothing, a ready-made pattern, or the club's own picture. */
export const HEADER_BACKDROPS = [...HEADER_PATTERNS, "picture"] as const;
export type HeaderBackdrop = HeaderPattern | "picture";

export interface HeaderShape {
  style: HeaderStyle;
  backdrop: HeaderBackdrop | null;
}
/** The club's choices as they come with its look; absent from older servers. */
export interface LookHeader {
  headerStyle?: HeaderStyle | undefined;
  headerPattern?: HeaderPattern | null | undefined;
  headerPicture?: object | null | undefined;
}
/** The header of a look; null: the plain one, which needs nothing. */
export function headerOf(look: LookHeader): HeaderShape | null {
  const style = look.headerStyle ?? "clear";
  const backdrop = look.headerPicture ? "picture" : (look.headerPattern ?? null);
  return style === "clear" && !backdrop ? null : { style, backdrop };
}

/** What a header looks like without a style: the page's own surface and text. */
export interface HeaderBase {
  surface: string;
  text: string;
  muted: string;
  /** The page is dark: a strong colour is dimmed there. */
  dark: boolean;
}
export const HEADER_BASES = {
  light: {
    surface: LOOK_BACKGROUNDS.light[1],
    text: LOOK_TEXT.light[0],
    muted: LOOK_TEXT.light[1],
    dark: false,
  },
  dark: {
    surface: LOOK_BACKGROUNDS.dark[1],
    text: LOOK_TEXT.dark[0],
    muted: LOOK_TEXT.dark[1],
    dark: true,
  },
  /** The app's header is white in the light theme. */
  appLight: {
    surface: LOOK_BACKGROUNDS.light[0],
    text: LOOK_TEXT.light[0],
    muted: LOOK_TEXT.light[1],
    dark: false,
  },
  /** The public page is white whatever the visitor's device prefers (web, public-theme.ts). */
  publicPage: { surface: "#ffffff", text: "#161a22", muted: "#4b5362", dark: false },
} as const satisfies Record<string, HeaderBase>;

export interface HeaderColours {
  bg: string;
  fg: string;
  /** Explanations beside the names. */
  muted: string;
  /** Frames of buttons, and what is chosen or pointed at. */
  border: string;
  chosen: string;
  /** The pattern on `bg`. */
  pattern: string;
  /** How much of the picture is seen (0 to 1); the rest is `bg`. */
  picture: number;
  /** The text is white: the phone's clock above it too. */
  whiteText: boolean;
}

const WHITE = "#ffffff";
const BLACK = "#000000";
/** At least this much of a picture is seen: a strong colour gives way for it. */
const PICTURE_LEAST = 0.35;
const PICTURE_MOST = 0.6;
/** A pattern, and what is chosen, are seen from this contrast on. */
const SEEN_LEAST = 1.15;

/** How much of any picture can lie on the colour with the text still readable. */
function pictureShare(bg: string, fg: string): number {
  let share = 0;
  // From none and up: the text stays on the same side of what is behind it.
  while (share < PICTURE_MOST) {
    const next = Math.round((share + 0.01) * 100) / 100;
    if ([BLACK, WHITE].some((spot) => contrast(fg, mixColours(spot, bg, next)) < 4.5)) break;
    share = next;
  }
  return share;
}

export function headerColours(
  colours: { primary: string; accent: string | null },
  style: HeaderStyle,
  backdrop: HeaderBackdrop | null,
  base: HeaderBase,
): HeaderColours {
  const bold = style === "bold";
  let bg: string = base.surface;
  let fg: string = base.text;
  if (bold) {
    // In the dark theme a yellow header would blind: dimmed until white text is read on it.
    bg = base.dark ? until(colours.primary, BLACK, [WHITE], 4.5) : colours.primary;
    fg = contrast(bg, WHITE) >= 4.5 || base.dark ? WHITE : DARK_FG;
    if (contrast(fg, bg) < 4.5) fg = contrast(bg, WHITE) >= contrast(bg, BLACK) ? WHITE : BLACK;
  }
  let picture = 0;
  if (backdrop === "picture") {
    const away = contrast(fg, WHITE) > contrast(fg, BLACK) ? WHITE : BLACK;
    const chosen = bg;
    for (let step = 0; step <= 50; step++) {
      bg = mixColours(chosen, away, 1 - step / 50);
      picture = pictureShare(bg, fg);
      if (picture >= PICTURE_LEAST) break;
    }
  }
  // On a picture, and on a pattern in a strong colour, everything has the text's own colour.
  const muted =
    backdrop === "picture" || (bold && backdrop)
      ? fg
      : bold
        ? soft(bg, fg, [bg], 0.25)
        : base.muted;
  const second = colours.accent ?? (bold ? fg : colours.primary);
  const away = contrast(fg, WHITE) > contrast(fg, BLACK) ? WHITE : BLACK;
  // The club's second colour; where too little of it is left to be seen, away
  // from the text's colour, else towards it (a white header).
  const shades = [
    soft(second, bg, [fg, muted], 0.28),
    soft(away, bg, [fg, muted], 0.25),
    soft(fg, bg, [fg, muted], 0.16),
  ];
  const seen = (from: readonly string[]) =>
    from.find((shade) => contrast(shade, bg) >= SEEN_LEAST) ??
    from.reduce((a, b) => (contrast(b, bg) > contrast(a, bg) ? b : a));
  return {
    bg,
    fg,
    muted,
    border: mixColours(fg, bg, 0.5),
    chosen: seen([shades[2]!, shades[1]!]),
    pattern: seen(shades),
    picture,
    whiteText: contrast(fg, BLACK) > contrast(fg, WHITE),
  };
}
