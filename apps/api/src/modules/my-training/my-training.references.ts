// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people.
// A trigger on `people` has moved the rows when these are asked (migration
// 0187): a club may merge its members, and must neither see that there are
// workouts nor leave them behind. What stays with the duplicate is what the
// kept person has too. A workout's exercises (`workout_exercises.person_id`)
// follow it through their foreign key (ON UPDATE CASCADE, migration 0200).
// A picture or film goes with its programme (migration 0202): one that is left
// is in a programme that the kept person has too.
import type { PersonReference } from "../../platform/domain/person-references.ts";

const one = { where: "true", end: null, restore: [] } as const;

export const MY_TRAINING_PERSON_REFERENCES: readonly PersonReference[] = [
  {
    table: "public.workouts",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: ["client_id"] },
  },
  {
    table: "public.training_programmes",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: ["client_id"] },
  },
  {
    table: "public.training_media",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: [] },
  },
  {
    table: "public.training_consents",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: [] },
  },
  { table: "public.training_consents", column: "consented_by_person_id", clubScoped: false },
];
