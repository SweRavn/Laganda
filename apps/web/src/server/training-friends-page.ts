// SPDX-License-Identifier: AGPL-3.0-only
// What the pages about friends in "Min träning" begin with (P3.25 part E):
// they exist only where the server has them, and are one's own or, to read,
// a child's (`?person=`).
import { notFound } from "next/navigation";

import { getMe, getTrainingFriends } from "./data.ts";
import { trainingPerson } from "./training-person.ts";

export async function friendsPage(asked: string | string[] | undefined) {
  if ((await getMe()).trainingFriends !== true) notFound();
  const found = await trainingPerson(asked);
  const { person } = found;
  /** The child it is about; null: one's own. */
  const other = person.self ? null : person.person.id;
  return {
    ...found,
    other,
    // Under 13 nobody has friends here: no choice between people for them.
    people: found.people.filter((p) => p === person || p.audience !== "guardians"),
    friends: await getTrainingFriends(other),
  };
}
