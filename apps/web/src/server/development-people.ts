// SPDX-License-Identifier: AGPL-3.0-only
// Whose plan can be shown to the viewer (P3.41): one's own and one's
// children's, only where there is something. Nothing for anybody: the page
// does not exist, and the profile has no row for it.
import type { MyDevelopmentPlans, PersonSummary } from "@laganda/shared";
import { cache } from "react";

import { getMe, getMyDevelopmentPlans, getMyWards } from "./data.ts";

export interface DevelopmentPerson {
  person: PersonSummary;
  self: boolean;
  plans: MyDevelopmentPlans;
}

export const developmentPeople = cache(async (): Promise<DevelopmentPerson[]> => {
  const me = await getMe();
  if (me.developmentPlans !== true) return [];
  const { wards } = await getMyWards();
  const people = [
    { person: me.person, self: true },
    ...wards.map((w) => ({ person: w.person, self: false })),
  ];
  const found = await Promise.all(
    people.map(async (p) => ({
      ...p,
      plans: await getMyDevelopmentPlans(p.self ? null : p.person.id),
    })),
  );
  return found.flatMap(({ plans, ...p }) =>
    plans && plans.items.length > 0 ? [{ ...p, plans }] : [],
  );
});
