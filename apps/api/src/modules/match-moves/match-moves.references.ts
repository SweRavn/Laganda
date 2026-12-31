// SPDX-License-Identifier: AGPL-3.0-only
// Person references of match moves (P3.42 part D), for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const MATCH_MOVE_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.match_moves", column: "asked_by_person_id", clubScoped: true },
  { table: "public.match_moves", column: "chosen_by_person_id", clubScoped: true },
  // The answering leader, in the asking club's row.
  { table: "public.match_move_teams", column: "answered_by_person_id", clubScoped: true },
];
