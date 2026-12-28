// SPDX-License-Identifier: AGPL-3.0-only
// The club's own look in the app (P3.32, ADR 0092): the theme follows the
// chosen club's look from what is kept on the phone, text can be read in both
// modes whatever the club chose, and what warns keeps its colours.
import type { HEADER_PATTERNS } from "@laganda/shared";
import {
  contrast,
  HEADER_STYLES,
  LOOK_BACKGROUNDS,
  LOOK_TEXT,
  LOOK_VARIANTS,
  type LookBase,
  mixColours,
  PRODUCT_LOOK,
} from "@laganda/shared";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";

import { clubColours, clubHeader, themeFor, ThemeProvider, useTheme } from "../theme.ts";
import { ClubHeaderBackground } from "./club-header.tsx";
import { ClubMark, type Look } from "./club-mark.tsx";
import { Banner } from "./ui.tsx";

const look = (over: Partial<Look> = {}): Look => ({
  variant: "general",
  primaryColour: null,
  accentColour: null,
  logo: null,
  ...over,
});
const LOGO = {
  id: "0199a000-0000-7000-8011-000000000021",
  small: "https://files.example/s.webp",
  large: "https://files.example/l.webp",
};

/** The same 200 pairs every time. */
function pairs(): LookBase[] {
  let state = 326;
  const colour = () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return `#${(state >>> 7).toString(16).padStart(6, "0").slice(-6)}`;
  };
  return [
    ...Array.from({ length: 200 }, () => look({ primaryColour: colour(), accentColour: colour() })),
    ...["#000000", "#ffffff", "#ffff00", "#ff0000"].map((c) => look({ primaryColour: c })),
    ...LOOK_VARIANTS.map((variant) => look({ variant })),
  ];
}

describe("the theme with a club's look", () => {
  it("can be read in both modes for 200 pairs of colours", () => {
    const problems: string[] = [];
    for (const club of pairs()) {
      for (const mode of ["light", "dark"] as const) {
        const { colors: c, clubLine } = themeFor(mode, null, "compact", clubColours(club));
        const need = (a: string, b: string, ratio: number) => {
          if (contrast(a, b) < ratio)
            problems.push(`${club.primaryColour} ${club.variant} ${mode}: ${a} on ${b}`);
        };
        need(c.accentFg, c.accent, 4.5);
        for (const b of [c.bg, c.surface, c.accentSoft]) need(c.accent, b, 4.5);
        for (const text of [c.fg, c.muted]) need(text, c.accentSoft, 4.5);
        if (clubLine) need(clubLine, c.surface, 3);
      }
    }
    expect(problems).toEqual([]);
  });

  it("has the backgrounds and text that the colours are computed for", () => {
    for (const mode of ["light", "dark"] as const) {
      const { colors } = themeFor(mode, null);
      expect(LOOK_BACKGROUNDS[mode]).toEqual(expect.arrayContaining([colors.bg, colors.surface]));
      expect(LOOK_TEXT[mode]).toEqual([colors.fg, colors.muted]);
      expect(colors).toMatchObject(PRODUCT_LOOK[mode]);
    }
  });

  it("changes nothing but the accents and the line", () => {
    const own = themeFor("dark", null);
    const club = themeFor("dark", null, "compact", clubColours(look({ primaryColour: "#d01010" })));
    const { accent, accentFg, accentSoft, ...rest } = club.colors;
    expect([accent, accentSoft]).not.toContain(own.colors.accent);
    expect(accentFg).toBe(PRODUCT_LOOK.dark.accentFg);
    expect(own.colors).toMatchObject(rest);
    expect(own.clubLine).toBeNull();
  });

  it("is the product's without a look, from an older server or with a colour it cannot read", () => {
    expect(clubColours(undefined)).toBeNull();
    expect(clubColours(look())).toBeNull();
    expect(clubColours(look({ primaryColour: "teal" }))).toBeNull();
  });

  it("follows the chosen club at once, and what is 'viewing as' keeps its colour", () => {
    function Probe() {
      const theme = useTheme();
      return <Text testID="accent">{theme.colors.accent}</Text>;
    }
    const app = (club: Look | null) => (
      <ThemeProvider preference="light" look={club}>
        <Probe />
        <Banner tone="viewingAs" testID="banner">
          x
        </Banner>
      </ThemeProvider>
    );
    render(app(look({ primaryColour: "#0b4f9c" })));
    const colour = () =>
      (screen.getByTestId("banner").props as { style: { backgroundColor: string } }).style
        .backgroundColor;
    expect(screen.getByTestId("accent").props.children).toBe("#0b4f9c");
    expect(colour()).toBe(PRODUCT_LOOK.light.accentSoft);
    screen.rerender(app(look({ primaryColour: "#116644" })));
    expect(screen.getByTestId("accent").props.children).toBe("#116644");
    expect(colour()).toBe(PRODUCT_LOOK.light.accentSoft);
    // "Same colours in all clubs", or no club.
    screen.rerender(app(null));
    expect(screen.getByTestId("accent").props.children).toBe(PRODUCT_LOOK.light.accent);
  });
});

describe("the club's header", () => {
  const hidden = { includeHiddenElements: true };
  const PICTURE = { ...LOGO, id: "0199a000-0000-7000-8011-000000000022" };

  it("has a title that can be read in every style, on a pattern and on any picture", () => {
    const problems: string[] = [];
    for (const club of pairs()) {
      for (const headerStyle of HEADER_STYLES) {
        for (const over of [{}, { headerPattern: "waves" as const }, { headerPicture: PICTURE }]) {
          const own = { ...club, headerStyle, ...over };
          for (const mode of ["light", "dark"] as const) {
            const { header } = themeFor(mode, null, "compact", clubColours(own), clubHeader(own));
            const behind = header.club?.picture
              ? ["#000000", "#ffffff"].map((s) => mixColours(s, header.bg, header.club!.picture))
              : [header.bg, header.club?.pattern ?? header.bg];
            for (const b of behind)
              if (contrast(header.fg, b) < 4.5)
                problems.push(`${own.primaryColour} ${headerStyle} ${mode}: ${header.fg} on ${b}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("is the surface with its text without one, also from an older server", () => {
    const { header, colors } = themeFor("light", null);
    expect(header).toEqual({ bg: colors.surface, fg: colors.fg, whiteText: false, club: null });
    expect(themeFor("dark", null).header.whiteText).toBe(true);
    expect(clubHeader(look({ primaryColour: "#0b4f9c" }))).toBeNull();
    expect(clubHeader(look({ primaryColour: "teal", headerStyle: "bold" }))).toBeNull();
  });

  it("draws the pattern, or the picture that is kept on the phone", () => {
    const app = (club: Look) => (
      <ThemeProvider preference="light" look={club}>
        <ClubHeaderBackground picture={club.headerPicture} />
      </ThemeProvider>
    );
    render(app(look({ headerStyle: "bold", headerPattern: "waves" })));
    expect(screen.getByTestId("header-pattern-waves", hidden)).toBeTruthy();
    screen.rerender(app(look({ headerPicture: PICTURE })));
    expect(screen.getByTestId(`club-header-picture-${PICTURE.id}`, hidden)).toBeTruthy();
    screen.rerender(app(look({ headerPattern: "rockets" as (typeof HEADER_PATTERNS)[number] })));
    expect(screen.queryByTestId("header-pattern-rockets", hidden)).toBeNull();
    expect(screen.getByTestId("club-header", hidden)).toBeTruthy();
    screen.rerender(app(look()));
    expect(screen.queryByTestId("club-header", hidden)).toBeNull();
  });
});

describe("ClubMark", () => {
  const hidden = { includeHiddenElements: true };
  it("is the variant's mark, and the product's for a variant this version does not know", () => {
    render(<ClubMark look={look({ variant: "music" })} />);
    expect(screen.getByTestId("brand-mark-music", hidden)).toBeTruthy();
    screen.rerender(<ClubMark look={look({ variant: "space" as Look["variant"] })} />);
    expect(screen.getByTestId("brand-mark-space", hidden)).toBeTruthy();
    screen.rerender(<ClubMark look={undefined} />);
    expect(screen.getByTestId("brand-mark-general", hidden)).toBeTruthy();
  });

  it("is the logo, kept on the phone by its ID, else the mark when it cannot be shown", () => {
    render(<ClubMark look={look({ variant: "sport", logo: LOGO })} />);
    const image = screen.getByTestId(`club-logo-${LOGO.id}`, hidden);
    fireEvent(image, "error", { nativeEvent: {} });
    expect(screen.getByTestId("brand-mark-sport", hidden)).toBeTruthy();
  });
});
