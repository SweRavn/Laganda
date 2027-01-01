// SPDX-License-Identifier: AGPL-3.0-only
// The three levels of notifications (P3.33, B9): every notice has its place,
// a level is read back from the choices, and nothing changes without a tap.
import { describe, expect, it } from "vitest";

import {
  CATEGORIES_SINCE_LEVELS,
  CATEGORY_DEFAULTS,
  CATEGORY_LEVELS,
  effectiveSettings,
  levelChoice,
  NOTICE_LEVELS,
  noticeLevelOf,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_TYPE_NAMES,
  type NotificationCategory,
  notificationTypeInfo,
  withNoticeLevel,
} from "./notifications.ts";

const choicesOf = (stored: unknown, since?: readonly NotificationCategory[]) =>
  Object.entries(effectiveSettings(stored, since).categories).map(([category, c]) => ({
    category,
    ...c,
  }));
const storedAs = (level: (typeof NOTICE_LEVELS)[number]) => ({
  categories: Object.fromEntries(
    withNoticeLevel(choicesOf({}), level).map(({ category, email, push }) => [
      category,
      { email, push },
    ]),
  ),
});
/** The types a level is silent about: neither email nor push. */
const silent = (level: (typeof NOTICE_LEVELS)[number]) =>
  NOTIFICATION_TYPE_NAMES.filter((type) => {
    const info = notificationTypeInfo(type);
    const choice = levelChoice(level, info.category);
    const email = info.mandatoryEmail || (choice.email !== "never" && !info.neverEmail);
    return !email && !choice.push && !info.mandatoryPush;
  });

/** The categories there were when the levels came: this list never changes. */
const AT_THE_START = [
  "schedule",
  "responses",
  "leader",
  "events",
  "membership",
  "club_admin",
  "family",
  "account",
  "waitlist",
  "chat",
  "documents",
  "announcements",
  "carpool",
  "duties",
  "club",
  "website",
  "platform_news",
];

describe("every notice has its place", () => {
  it.each(NOTIFICATION_TYPE_NAMES)("%s belongs to a level", (type) => {
    expect(NOTICE_LEVELS).toContain(CATEGORY_LEVELS[notificationTypeInfo(type).category]);
  });

  it("a category newer than the levels is listed as such", () => {
    expect([...AT_THE_START, ...CATEGORIES_SINCE_LEVELS]).toEqual([...NOTIFICATION_CATEGORIES]);
  });

  // A new type in one of these categories is not told at "the important": when
  // somebody has to do something about it, it belongs in another category.
  it("what 'the important' leaves out waits for nobody", () => {
    // That an update of the server, or other work on it, went well is in the app, for whoever looks.
    expect(silent("everything")).toEqual(["platform.server.updated", "platform.server.maintained"]);
    // An answer to a question in the forum is there when one looks.
    expect(silent("important")).toEqual([
      "forum.answered",
      // So is being let in to one, and an invitation to one's club.
      "forum.let_in",
      "forum.invited",
      // Asked for in one chat, and there when one looks.
      "forum.chat.written",
      "platform.message.news",
      "platform.server.updated",
      "platform.server.maintained",
      "chat.message",
      "chat.mention",
      "automation.message",
    ]);
  });

  it("what one would miss or turn up in vain for is told at every level", () => {
    for (const type of [
      "activity.cancelled",
      "activity.moved",
      "attendance.absent",
      "callup.added",
      "event.cancelled",
      "carpool.changed",
      "duty.assigned",
      "duty.reminder",
    ] as const) {
      expect(silent("necessary"), type).not.toContain(type);
    }
  });
});

describe("a level is read from the choices", () => {
  it("nothing chosen is everything", () => {
    expect(noticeLevelOf(choicesOf({}))).toBe("everything");
    for (const category of NOTIFICATION_CATEGORIES) {
      expect(levelChoice("everything", category)).toEqual(CATEGORY_DEFAULTS[category]);
    }
  });

  it.each(NOTICE_LEVELS)("%s, saved, is read back", (level) => {
    expect(noticeLevelOf(choicesOf(storedAs(level)))).toBe(level);
  });

  it("one choice of one's own is no level", () => {
    expect(noticeLevelOf(choicesOf({ categories: { events: { email: "never" } } }))).toBeNull();
    expect(noticeLevelOf([])).toBeNull();
  });

  it("an older server's fewer categories, and a newer one's unknown, are no hindrance", () => {
    const few = withNoticeLevel(
      choicesOf({}).filter((c) => c.category === "schedule" || c.category === "chat"),
      "important",
    );
    expect(few).toHaveLength(2);
    expect(noticeLevelOf(few)).toBe("important");
    const unknown = { category: "from_the_future", email: "always" as const, push: true };
    expect(withNoticeLevel([...few, unknown], "necessary")).toContainEqual(unknown);
    expect(noticeLevelOf([...few, unknown])).toBe("important");
  });
});

describe("a category that is added later", () => {
  // As if "chat" were new: nobody has chosen anything about it.
  const without = (stored: { categories: Record<string, unknown> }) => {
    const { chat: _new, ...categories } = stored.categories;
    return { categories };
  };
  const chat = (stored: unknown) => effectiveSettings(stored, ["chat"]).categories.chat;

  it("follows the level somebody chose", () => {
    expect(chat(without(storedAs("important")))).toEqual({ email: "never", push: false });
    expect(chat({})).toEqual(CATEGORY_DEFAULTS.chat);
  });

  it("is as usual for whoever chose one by one, and their own choice stands", () => {
    expect(chat({ categories: { events: { push: false } } })).toEqual(CATEGORY_DEFAULTS.chat);
    const own = without(storedAs("important"));
    expect(
      chat({ categories: { ...own.categories, chat: { email: "never", push: true } } }),
    ).toEqual({ email: "never", push: true });
  });
});
