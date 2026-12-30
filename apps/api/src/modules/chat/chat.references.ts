// SPDX-License-Identifier: AGPL-3.0-only
// Person references of the chat tables (P2.1), for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const CHAT_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.chats", column: "created_by_person_id", clubScoped: true },
  { table: "public.chats", column: "archived_by_person_id", clubScoped: true },
  {
    table: "public.chat_members",
    column: "person_id",
    clubScoped: true,
    // One row per chat and person: the duplicate leaves when both are or were in the chat.
    open: {
      where: "true",
      key: ["chat_id"],
      end: { status: "'left'", left_at: "coalesce(d.left_at, now())" },
      stays: true,
      restore: ["status", "left_at"],
    },
  },
  { table: "public.chat_members", column: "added_by_person_id", clubScoped: true },
  { table: "public.chat_members", column: "removed_by_person_id", clubScoped: true },
  { table: "public.chat_messages", column: "sender_person_id", clubScoped: true },
  { table: "public.chat_messages", column: "hidden_by_person_id", clubScoped: true },
  { table: "public.chat_message_mentions", column: "person_id", clubScoped: true },
  {
    table: "public.chat_reactions",
    column: "person_id",
    clubScoped: true,
    // The same reaction of both is one.
    open: { where: "true", key: ["message_id", "emoji"], end: null, restore: [] },
  },
  // Child safety (P2.1 part B).
  { table: "public.chat_reports", column: "reporter_person_id", clubScoped: true },
  { table: "public.chat_reports", column: "reported_person_id", clubScoped: true },
  { table: "public.chat_reports", column: "closed_by_person_id", clubScoped: true },
  { table: "public.chat_report_reads", column: "requested_by_person_id", clubScoped: true },
  { table: "public.chat_report_reads", column: "confirmed_by_person_id", clubScoped: true },
  { table: "public.chat_mutes", column: "person_id", clubScoped: true },
  { table: "public.chat_mutes", column: "muted_by_person_id", clubScoped: true },
  { table: "public.chat_mutes", column: "lifted_by_person_id", clubScoped: true },
];
