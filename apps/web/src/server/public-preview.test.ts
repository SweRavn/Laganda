// SPDX-License-Identifier: AGPL-3.0-only
import type { PublicSiteSettings } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { previewAddress, previewVersion } from "./public-preview.ts";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const GROUP = "0199a000-0000-7000-8002-000000000001";
const settings = (changes: Partial<PublicSiteSettings> = {}): PublicSiteSettings =>
  ({
    clubId: CLUB,
    slug: "strandvikens-vk",
    on: true,
    theme: "bold",
    colours: { primary: "#0b4f9c" },
    about: "Vi spelar volleyboll.",
    aboutPictures: [],
    blocks: [{ key: "about", shown: true }],
    groupItems: ["squad"],
    squads: "adults",
    logo: null,
    logoUrl: "https://files.example/logo?signed=1",
    indexed: true,
    postApproval: "team",
    groups: [{ id: GROUP, name: "F2017", slug: "f2017", shown: true }],
    ...changes,
  }) as unknown as PublicSiteSettings;

describe("the preview of a club's public page", () => {
  it("has a new address when something that it shows is chosen, and only then", () => {
    const before = previewVersion(settings(), []);
    expect(before).toMatch(/^[\w-]{12}$/);
    expect(previewVersion(settings(), [])).toBe(before);
    // Not shown: whether it is on, search engines, who reads posts first, a link that differs each time.
    for (const same of [
      { on: false },
      { indexed: false },
      { postApproval: "club" as const },
      { logoUrl: "https://files.example/logo?signed=2" },
    ])
      expect(previewVersion(settings(same), []), JSON.stringify(same)).toBe(before);
    for (const other of [
      { about: "Vi spelar volleyboll vid havet." },
      { blocks: [{ key: "about" as const, shown: false }] },
      { groupItems: [] },
      { squads: "none" as const },
      { groups: [{ ...settings().groups[0]!, shown: false }] },
    ])
      expect(previewVersion(settings(other), []), JSON.stringify(other)).not.toBe(before);
    expect(previewVersion(settings(), [{ id: GROUP }])).not.toBe(before);
  });

  it("says nothing of the texts or of anybody in its address", () => {
    const address = previewAddress(settings({ about: "Ring Maja" }), [{ id: GROUP }]);
    expect(address).toMatch(new RegExp(`^/clubs/${CLUB}/public-site/preview\\?v=[\\w-]{12}$`));
    expect(address).not.toContain("Maja");
    expect(address).not.toContain(GROUP);
  });
});
