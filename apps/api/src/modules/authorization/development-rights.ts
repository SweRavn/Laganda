// SPDX-License-Identifier: AGPL-3.0-only
// Who reads a plan for one person's development, and what they may do with it
// (P3.41, ADR 0103; docs/dpia-development-plan.md): the person; a parent or
// legal guardian until the person is 18; and those who lead a team that the
// person has chosen, through a role in that very team. No role of the club, no
// section above, no owner of the group and no operator. Reading is the same
// rule as app.development_plans_readable(); a test compares them.

import {
  DEVELOPMENT_PLAN_AGES,
  developmentPlanWaitsFor,
  type DevelopmentRole,
} from "@laganda/shared";

import type { DevelopmentPlanResource } from "./policy.ts";
import type { Actor } from "./relationship-set.ts";

/** Whether the caller leads plans in this very team; never for a child one acts for. */
export const leadsDevelopmentPlans = (
  actor: Actor,
  team: { clubId: string; groupId: string },
): boolean =>
  actor.onBehalfOf === null &&
  actor.relationships.groups.some(
    (g) =>
      g.clubId === team.clubId &&
      g.groupId === team.groupId &&
      g.permissions.includes("group.development_plans.lead"),
  );

export interface DevelopmentRights {
  /** Null: the plan does not exist for the caller. */
  as: DevelopmentRole | null;
  /** The teams of the plan that the caller leads, while its leaders read it. */
  leads: readonly string[];
  /** Give a yes that the plan needs, or needed again. */
  consent: boolean;
  /** Would perhaps, but has to have the birth date filled in first. */
  needsBirthDate: boolean;
  /** Say yes to a goal, reach or close one: the person, a guardian under 13. */
  decide: boolean;
  /** Choose teams: the same, also when the team it is with has turned plans off. */
  teams: boolean;
  propose: boolean;
  /** As whom the caller writes a follow-up; null: not at all. */
  writes: DevelopmentRole | null;
  end: boolean;
  download: boolean;
}

const NOTHING: DevelopmentRights = {
  as: null,
  leads: [],
  consent: false,
  needsBirthDate: false,
  decide: false,
  teams: false,
  propose: false,
  writes: null,
  end: false,
  download: false,
};

export function developmentRights(actor: Actor, plan: DevelopmentPlanResource): DevelopmentRights {
  // Whoever is logged in counts, also when they act for this child.
  if (actor.onBehalfOf !== null && actor.onBehalfOf !== plan.personId) return NOTHING;
  const me = actor.principalPersonId;
  const { age } = plan;
  const person = me === plan.personId;
  // Without a birth date the person may be a child: the guardians read.
  const guardian =
    !person && (age === null || age < DEVELOPMENT_PLAN_AGES.adult) && plan.guardianIds.includes(me);
  const agreed = developmentPlanWaitsFor(age, plan.yes).length === 0;
  const leads =
    person || plan.ended || !agreed
      ? []
      : plan.teams
          .filter((t) => t.on && t.participates)
          .filter((t) => leadsDevelopmentPlans(actor, { clubId: plan.clubId, groupId: t.groupId }))
          .map((t) => t.groupId);
  if (!person && !guardian && leads.length === 0) return NOTHING;
  const known = age !== null;
  const own = known && age >= DEVELOPMENT_PLAN_AGES.own;
  const open = agreed && !plan.closed;
  const decides = (person && own) || (guardian && known && !own);
  const says = (person && own) || (guardian && known && age < DEVELOPMENT_PLAN_AGES.alone);
  const leader = leads.length > 0;
  return {
    as: person ? "person" : guardian ? "guardian" : "leader",
    leads,
    // One that is ended is started again (POST /me/development-plans).
    consent: says && !plan.closed,
    needsBirthDate: !known && !plan.closed,
    decide: decides && open,
    teams: decides && agreed && !plan.ended,
    propose: open,
    writes: !open
      ? null
      : person
        ? "person"
        : guardian && !own
          ? "guardian"
          : leader
            ? "leader"
            : null,
    // Whoever it was that said yes may take it back, also when the age is not known.
    end: (says || !known) && !plan.ended,
    download: person || guardian,
  };
}
