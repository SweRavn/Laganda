// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

/**
 * What both have for the same activity or series stays with each: a person is
 * called up once. The duplicate, in no group any more, loses theirs
 * (app.callups_follow_member), and an exception that says the opposite of the
 * kept person's call-up goes (app.callup_exception_moved).
 */
const once = (key: string) => ({ where: "true", key: [key], end: null, restore: [] });

export const ACTIVITY_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.activity_series", column: "created_by_person_id", clubScoped: true },
  { table: "public.activities", column: "created_by_person_id", clubScoped: true },
  { table: "public.activity_responses", column: "person_id", clubScoped: true },
  { table: "public.activity_responses", column: "responded_by_person_id", clubScoped: true },
  { table: "public.attendance_records", column: "person_id", clubScoped: true },
  { table: "public.attendance_records", column: "recorded_by_person_id", clubScoped: true },
  {
    table: "public.activity_invitees",
    column: "person_id",
    clubScoped: true,
    open: once("activity_id"),
  },
  { table: "public.activity_invitees", column: "invited_by_person_id", clubScoped: true },
  // Call-ups across groups (P2.10).
  {
    table: "public.activity_series_invitees",
    column: "person_id",
    clubScoped: true,
    open: once("series_id"),
  },
  { table: "public.activity_series_invitees", column: "added_by_person_id", clubScoped: true },
  {
    table: "public.activity_invitee_overrides",
    column: "person_id",
    clubScoped: true,
    open: once("activity_id"),
  },
  { table: "public.activity_invitee_overrides", column: "set_by_person_id", clubScoped: true },
  {
    table: "public.activity_callup_revocations",
    column: "person_id",
    clubScoped: true,
    open: once("activity_id"),
  },
  { table: "public.activity_callup_revocations", column: "revoked_by_person_id", clubScoped: true },
];
