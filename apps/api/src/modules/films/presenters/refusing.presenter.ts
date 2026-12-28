// SPDX-License-Identifier: AGPL-3.0-only
// Who "ska inte filmas", for a leader (P4.1): names and nothing else. Never an
// ID, a picture or the mark of a protected identity, which would tell it from
// an ordinary no. Somebody who may see every member of the group sees the
// names; everybody else sees only how many, for both alike.

import type { PersonSummary } from "@laganda/shared";

import type {
  GroupRef,
  PersonPresenter,
  PresentablePerson,
  RequestAuthorization,
} from "../../authorization/index.ts";

export interface RefusingName {
  displayName: string | null;
}

/** The caller sees all members of every one of the groups, protected ones too. */
export const namesRefusing = (authz: RequestAuthorization, groups: readonly GroupRef[]): boolean =>
  groups.length > 0 &&
  groups.every(
    (g) =>
      authz.actor.holds("club.people.protected", g.clubId) ||
      authz.actor.ownsGroup(g) ||
      authz.actor.holds("group.people.details", g),
  );

export async function refusingNames(
  presenter: PersonPresenter,
  authz: RequestAuthorization,
  clubId: string,
  groups: readonly GroupRef[],
  personIds: readonly string[],
  load: (ids: readonly string[]) => Promise<readonly PresentablePerson[]>,
): Promise<Map<string, RefusingName>> {
  const names = new Map<string, RefusingName>(personIds.map((id) => [id, { displayName: null }]));
  if (!namesRefusing(authz, groups) || personIds.length === 0) return names;
  const shown: PersonSummary[] = await presenter.present(authz, clubId, await load(personIds), {
    alsoVisible: new Set(personIds),
  });
  for (const person of shown) names.set(person.id, { displayName: person.displayName });
  return names;
}
