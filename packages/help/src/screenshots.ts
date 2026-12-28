// SPDX-License-Identifier: AGPL-3.0-only
// The pictures of the help pages (P3.14 part D): what each shows and who is
// logged in. Taken by apps/web/e2e/help-screenshots.spec.ts into
// packages/help/screenshots/<locale>/<id>.webp and used in a page as
// `![what it shows](shot:<id>)`.
//
// Never a page about protected people, health, dietary needs, background
// checks or safeguarding, and never a group with a protected person
// (P3.14 decision 11). Prefer forms and choices to lists: they are the same
// next week, and nobody's name is in them.

import type { Locale } from "@laganda/i18n";

export interface HelpScreenshot {
  /** The demo persona (docs/demodata) who is logged in. */
  as: PerLocale;
  /** The page's address. */
  path: PerLocale;
  /** Test IDs to press first, in order. */
  open?: readonly string[];
  /** The test ID of the part to show. */
  show: string;
  /** The first such part with this text, where there are several. */
  withText?: PerLocale;
  /** Only the first so many pixels of a long form. */
  height?: number;
  /** The test ID of what the text is about: gets a frame. */
  mark?: string;
  /** Test IDs of what changes by itself: not looked at when comparing. */
  changing?: readonly string[];
  /** Logged in with two-step verification. */
  mfa?: boolean;
}
/** The same for every language, or Norwegian on its own (a Norwegian club). */
type PerLocale = string | { nb: string; other: string };

export const forLocale = (value: PerLocale, locale: Locale): string =>
  typeof value === "string" ? value : locale === "nb" ? value.nb : value.other;

const club = (path: string): PerLocale => ({
  other: `/clubs/0199a000-0000-7000-8001-000000000001${path}`,
  nb: `/clubs/0199a000-0000-7000-8001-000000000003${path}`,
});
const administrator: PerLocale = { other: "Sara Ahmed", nb: "Lars Haugen" };
const guardian: PerLocale = { other: "Anna Lindqvist", nb: "Lars Haugen" };

export const HELP_SCREENSHOTS: Record<string, HelpScreenshot> = {
  "add-child": {
    as: guardian,
    path: "/me/family",
    open: ["open-add-child"],
    show: "add-child",
    // The choices about protection are further down.
    height: 385,
  },
  announcement: {
    as: { other: "Erik Johansson", nb: "Lars Haugen" },
    path: club("/announcements/new"),
    show: "announcement-composer",
    height: 560,
    mark: "audience-fields",
  },
  answer: {
    as: guardian,
    path: "/",
    show: "agenda-item",
    withText: { other: "Extrapass i Norrbyhallen", nb: "J2014" },
    mark: "agenda-responses",
  },
  "create-club": { as: administrator, path: "/clubs/new", show: "create-club-form", height: 620 },
  "fee-settings": {
    as: { other: "Sara Ahmed", nb: "Kari Haugen" },
    path: club("/fees/settings"),
    show: "fee-settings-form",
    mfa: true,
  },
  "import-members": {
    as: { other: "Johan Nilsson", nb: "Lars Haugen" },
    path: club("/members/import"),
    show: "import-upload",
    mfa: true,
  },
  invitation: {
    as: { other: "Johan Nilsson", nb: "Lars Haugen" },
    path: club("/invitations"),
    show: "invitation-form",
    height: 420,
  },
  "new-activity": {
    as: { other: "Erik Johansson", nb: "Lars Haugen" },
    path: {
      other: "/groups/0199a000-0000-7000-8002-000000000001/activities/new",
      nb: "/groups/0199a000-0000-7000-8002-000000000009/activities/new",
    },
    show: "new-activity-form",
    mark: "activity-more",
  },
  "new-event": {
    as: administrator,
    path: club("/events/new"),
    show: "new-event-form",
    height: 520,
  },
  "new-group": {
    as: administrator,
    path: club("/groups/new"),
    show: "new-group-form",
    height: 440,
  },
  "notice-levels": { as: guardian, path: "/me/notifications/settings", show: "notice-levels" },
  voucher: {
    as: { other: "Sara Ahmed", nb: "Kari Haugen" },
    path: club("/accounting/vouchers/new"),
    show: "voucher-form",
    height: 600,
    mfa: true,
  },
};
