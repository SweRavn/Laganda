// SPDX-License-Identifier: AGPL-3.0-only
// Whose administrators an error page points to (P3.33, W21): the club the
// menu shows, which the reader belongs to (or their child). Nothing is read
// for it, and it is decided from the address and the reader's own clubs only,
// never from the thing that was asked for: that must not be told apart from
// one that does not exist.
import { clubRule } from "./club-of-page.ts";
import { getCurrentClub } from "./context.ts";
import { currentPath } from "./data.ts";

export async function errorClub(): Promise<{ id: string; name: string } | null> {
  try {
    const path = new URL(await currentPath(), "https://internal.invalid").pathname;
    const about = clubRule(path);
    // One's own pages and the operator's are not a club's to help with.
    if (!about) return null;
    const club = await getCurrentClub();
    // The address of another club: the reader's own cannot help there.
    if (!club || (about.rule === "club" && about.id !== club.id)) return null;
    return { id: club.id, name: club.name };
  } catch {
    // An error page must not fail itself.
    return null;
  }
}
