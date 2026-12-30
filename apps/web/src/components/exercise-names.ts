// SPDX-License-Identifier: AGPL-3.0-only
// What an exercise can be called, on the server. No components here: a page for
// writing a programme does not load the fields of a workout.
import { exerciseNameKey } from "@laganda/shared/training-forms";

import { getMyClubs, getMyExercises, getTrainingItems } from "../server/data.ts";
import type { ExerciseChoice } from "./exercise-fields.tsx";

/** The library's exercises in the clubs whose library one reads, or in one of them (`clubId`). */
export async function libraryChoices(clubId: string | null = null): Promise<ExerciseChoice[]> {
  const { clubs } = await getMyClubs();
  const lists = await Promise.all(
    clubs
      .filter(
        (c) =>
          c.permissions.includes("club.training_library.read") &&
          (clubId === null || c.club.id === clubId),
      )
      .map(async ({ club }) => {
        const { items } = await getTrainingItems(club.id, "kind=exercise&limit=100");
        return items.map((i) => ({ name: i.title, library: `${club.id}:${i.id}` }));
      }),
  );
  return lists.flat();
}

/** What an exercise can be called: one's own, and those of the libraries one reads (P3.38). */
export async function exerciseNames(
  personId: string,
  /** Only this club's library: what is given in it points at no other (P3.38 part B). */
  clubId: string | null = null,
): Promise<Omit<ExerciseChoice, "last">[]> {
  const [mine, library] = await Promise.all([getMyExercises(personId), libraryChoices(clubId)]);
  const names = new Map(library.map((c) => [exerciseNameKey(c.name), c]));
  for (const { name } of mine.items) {
    const key = exerciseNameKey(name);
    names.set(key, { ...names.get(key), name });
  }
  return [...names.values()];
}
