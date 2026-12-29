// SPDX-License-Identifier: AGPL-3.0-only
// Whose training a page below "Min träning" is about: one's own or a child's
// (`?person=`), and with keepsTraining only once it is kept (ADR 0082); else
// back to where that is said.
import { isUuid } from "@laganda/shared";
import { redirect } from "next/navigation";

import { getMyTraining } from "./data.ts";

export async function trainingPerson(asked: string | string[] | undefined) {
  // A moment is enough: the people come with it.
  const now = new Date();
  const { people, personId } = await getMyTraining(
    now.toISOString(),
    new Date(now.getTime() + 60_000).toISOString(),
    typeof asked === "string" && isUuid(asked) ? asked : null,
  );
  const person = people.find((p) => p.person.id === personId);
  const home = `/me/training${person?.self === false ? `?person=${person.person.id}` : ""}`;
  if (!person) redirect(home);
  return { person, people, home };
}

export async function keepsTraining(asked: string | string[] | undefined) {
  const found = await trainingPerson(asked);
  if (!found.person.consentedAt) redirect(found.home);
  return found;
}
