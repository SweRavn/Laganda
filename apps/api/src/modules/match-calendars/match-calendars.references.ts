// SPDX-License-Identifier: AGPL-3.0-only
// Person references of the match calendars' tables (P3.43), for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const MATCH_CALENDAR_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.group_match_calendars", column: "created_by_person_id", clubScoped: true },
];
