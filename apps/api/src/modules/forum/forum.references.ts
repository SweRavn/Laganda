// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people. A
// trigger on `people` (app.move_forum_at_merge, migration 0226) has moved the
// rows when these are asked: a club may merge its members, and must neither
// see that one of them is in the forum nor leave the posts behind. Two votes,
// two acceptances or two hidden authors that become the same are one.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const FORUM_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.forum_posts", column: "author_person_id", clubScoped: false },
  { table: "public.forum_pictures", column: "uploaded_by_person_id", clubScoped: false },
  { table: "public.forum_votes", column: "person_id", clubScoped: false },
  { table: "public.forum_muted_authors", column: "person_id", clubScoped: false },
  { table: "public.forum_muted_authors", column: "muted_person_id", clubScoped: false },
  { table: "public.forum_rule_acceptances", column: "person_id", clubScoped: false },
  // Forums on other subjects (part C1, app.move_forum_members_at_merge): two in
  // the same forum become one, which moderates if either did.
  { table: "public.forum_members", column: "person_id", clubScoped: false },
  // A place in a chat (part C2) follows the membership by its foreign key.
  { table: "public.forum_chat_members", column: "person_id", clubScoped: false },
  { table: "public.forum_requests", column: "person_id", clubScoped: false },
  { table: "public.forum_namings", column: "person_id", clubScoped: false },
  { table: "public.forum_reports", column: "about_person_id", clubScoped: false },
  { table: "public.forum_reports", column: "reporter_person_id", clubScoped: false },
  { table: "public.forum_reports", column: "closed_by_person_id", clubScoped: false },
  { table: "public.forum_decisions", column: "person_id", clubScoped: false },
  { table: "public.forum_decisions", column: "made_by_person_id", clubScoped: false },
  { table: "public.forum_decisions", column: "answered_by_person_id", clubScoped: false },
];
