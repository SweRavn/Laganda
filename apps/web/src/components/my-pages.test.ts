// SPDX-License-Identifier: AGPL-3.0-only
// The submenu about oneself: every address is a page, and the page one is on is marked.
import { existsSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { MY_PAGES, myPageOf, myPagesOf } from "./my-pages.ts";

describe("the pages about oneself", () => {
  it("exist", () => {
    const missing = MY_PAGES.flatMap((g) => g.pages)
      .map(([, path]) => path)
      .filter((path) => !existsSync(new URL(`../app/(app)/me/${path}/page.tsx`, import.meta.url)));
    expect(missing).toEqual([]);
  });

  it("have one's training only where the server has it switched on", () => {
    const keys = (me: { myTraining?: boolean }) =>
      myPagesOf(me).flatMap((g) => g.pages.map(([key]) => key));
    expect(keys({ myTraining: true })).toContain("training");
    expect(keys({ myTraining: false })).not.toContain("training");
    expect(keys({})).not.toContain("training");
  });

  it("have a plan for one's development only where there is something to show", () => {
    const keys = (development?: boolean) =>
      myPagesOf({}, development).flatMap((g) => g.pages.map(([key]) => key));
    expect(keys(true)).toContain("development");
    expect(keys(false)).not.toContain("development");
    expect(keys()).not.toContain("development");
  });

  it.each([
    ["/me/training/0199a000", "training"],
    ["/me/development/new", "development"],
    ["/me/profile", "profile"],
    ["/me/family/0199a000/chats", "family"],
    ["/me/notifications/settings", "notifications"],
    ["/me/notifications", undefined],
    ["/me/chats", undefined],
    ["/", undefined],
  ])("%s → %s", (pathname, key) => {
    expect(myPageOf(pathname)).toBe(key);
  });
});
