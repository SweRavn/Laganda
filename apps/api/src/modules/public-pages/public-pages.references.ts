// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const PUBLIC_PAGES_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.club_public_sites", column: "turned_on_by_person_id", clubScoped: true },
  { table: "public.public_marks", column: "marked_by_person_id", clubScoped: true },
  { table: "public.public_pictures", column: "uploaded_by_person_id", clubScoped: true },
  { table: "public.public_pictures", column: "reviewed_by_person_id", clubScoped: true },
  { table: "public.public_posts", column: "author_person_id", clubScoped: true },
  { table: "public.public_posts", column: "approved_by_person_id", clubScoped: true },
  { table: "public.public_post_mentions", column: "person_id", clubScoped: true },
  { table: "public.public_picture_people", column: "person_id", clubScoped: true },
  {
    table: "public.post_follows",
    column: "person_id",
    clubScoped: true,
    // Bookmarks: where the kept person has their own of the group, the duplicate's stay behind.
    open: { where: "true", key: ["group_id"], end: null, restore: [] },
  },
  { table: "public.public_reports", column: "handled_by_person_id", clubScoped: true },
];
