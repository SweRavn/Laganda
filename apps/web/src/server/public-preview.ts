// SPDX-License-Identifier: AGPL-3.0-only
// The settings of a club's public page show the page as it will be in a frame
// (ADR 0077). The frame is fetched again when something it shows has been
// changed: its address says which choices it was made from.
import { createHash } from "node:crypto";

import type { PublicContactSetting, PublicSiteSettings } from "@laganda/shared";

import { sitePreviewPath } from "./public-path.ts";

/**
 * A short name for what the preview shows of the settings. Never the texts
 * themselves or anybody's address: only a checksum, and of the contacts
 * their IDs (they are added and removed, never changed). Links that live for
 * an hour are left out: they differ each time the settings are read.
 */
export function previewVersion(
  settings: PublicSiteSettings,
  contacts: readonly Pick<PublicContactSetting, "id">[],
): string {
  const shown = [
    settings.theme,
    settings.colours,
    settings.about,
    settings.aboutPictures.map((p) => p.id),
    settings.blocks,
    settings.groupItems,
    settings.squads,
    settings.logo?.id ?? null,
    settings.groups.map((g) => [g.id, g.shown]),
    contacts.map((c) => c.id),
  ];
  return createHash("sha256").update(JSON.stringify(shown)).digest("base64url").slice(0, 12);
}

/** The preview's address for these choices. */
export const previewAddress = (
  settings: PublicSiteSettings,
  contacts: readonly Pick<PublicContactSetting, "id">[],
): string => `${sitePreviewPath(settings.clubId)}?v=${previewVersion(settings, contacts)}`;
