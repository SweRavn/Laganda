// SPDX-License-Identifier: AGPL-3.0-only
// The links of Administration: every address leads to a page, and what is a
// tab of another link's page is named below that link.
import { existsSync } from "node:fs";

import type { Permission } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { ADMINISTRATION, ADMINISTRATION_PERMISSIONS, administrationFor } from "./administration.ts";
import { sectionOf } from "./sections.ts";

const links = ADMINISTRATION.flatMap((s) => s.links);
/** Each row with how many tabs are named below it. */
const rows = (permissions: Permission[], features = true) =>
  Object.fromEntries(
    administrationFor(permissions, () => features).flatMap((s) =>
      s.links.map((l) => [l.key, l.tabs.length]),
    ),
  );

describe("the links of Administration", () => {
  it("lead to pages, once each", () => {
    const page = (path: string) =>
      new URL(
        `../app/(app)/clubs/%5BclubId%5D${path.split(/[?#]/, 1)[0]!}/page.tsx`,
        import.meta.url,
      );
    expect(links.filter((l) => !existsSync(page(l.path))).map((l) => l.path)).toEqual([]);
    expect(new Set(links.map((l) => l.key)).size).toBe(links.length);
  });

  it("make the tab show for whoever has one", () => {
    // Everyone in the club may read the privacy page: it alone makes no tab.
    const missing = links
      .flatMap((l) => l.show)
      .filter((p) => p !== "club.read" && !ADMINISTRATION_PERMISSIONS.has(p));
    expect(missing).toEqual([]);
  });

  it("name only the tabs of their own page", () => {
    const address = (path: string) => path.split(/[?#]/, 1)[0]!;
    for (const link of links.filter((l) => l.under)) {
      const row = links.find((l) => l.key === link.under)!;
      expect(row.under).toBeUndefined();
      const parts = sectionOf(row.path)!.section.parts.map((p) => p.path);
      expect(parts, link.key).toContain(address(link.path));
    }
  });

  it("have a row for what is a tab when the page it belongs to is not for the viewer", () => {
    expect(rows(["club.members.read", "club.join_requests.manage"])).toEqual({ register: 1 });
    expect(rows(["club.join_requests.manage"])).toEqual({ "join-requests": 0 });
    expect(rows(["club.roles.read"])).toEqual({ roles: 3 });
    expect(rows(["club.background_checks.verify"])).toEqual({ "background-checks": 0 });
  });

  it("leave out what the club does not have", () => {
    expect(rows(["club.budget.read", "club.public_pages.manage"], false)).toEqual({});
  });
});
