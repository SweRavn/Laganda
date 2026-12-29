// SPDX-License-Identifier: AGPL-3.0-only
// The names beside shared workouts, comments and tips (P3.25 part D): each in
// the club it belongs to, through the presenter. Somebody whose name the
// caller may not see is not in the answer.
import type { PersonSummary } from "@laganda/shared";

import {
  type GroupResource,
  type PersonPresenter,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import type { PeopleService } from "../people/index.ts";

export class TrainingNames {
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(people: PeopleService, presenter: PersonPresenter) {
    this.people = people;
    this.presenter = presenter;
  }

  async inClub(
    authz: RequestAuthorization,
    clubId: string,
    personIds: readonly string[],
    group?: GroupResource,
  ): Promise<Map<string, PersonSummary>> {
    const ids = [...new Set(personIds)];
    if (ids.length === 0) return new Map();
    const rows = await this.people.summaries(tenantContext(authz, clubId), ids);
    const shown = await this.presenter.present(authz, clubId, rows, group ? { group } : {});
    return new Map(shown.map((p) => [p.id, p]));
  }

  /** Oneself or one's child, outside any club. */
  async ownOrWard(authz: RequestAuthorization, personId: string): Promise<PersonSummary | null> {
    const [row] = await this.people.summaries(authz.context, [personId]);
    return row ? this.presenter.presentOne(authz, null, row) : null;
  }

  /** Several clubs' people, by club: a person is in few clubs. */
  async inClubs(
    authz: RequestAuthorization,
    items: readonly { clubId: string; personIds: readonly string[] }[],
  ): Promise<(clubId: string, personId: string) => PersonSummary | null> {
    const wanted = new Map<string, string[]>();
    for (const { clubId, personIds } of items) {
      wanted.set(clubId, [...(wanted.get(clubId) ?? []), ...personIds]);
    }
    const found = new Map<string, Map<string, PersonSummary>>();
    for (const [clubId, ids] of wanted) found.set(clubId, await this.inClub(authz, clubId, ids));
    return (clubId, personId) => found.get(clubId)?.get(personId) ?? null;
  }
}
