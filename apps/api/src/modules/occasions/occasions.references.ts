// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const OCCASIONS_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.group_occasion_groups", column: "asked_by_person_id", clubScoped: true },
  { table: "public.group_occasion_groups", column: "answered_by_person_id", clubScoped: true },
];
