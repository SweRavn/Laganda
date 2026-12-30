// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people.
// A trigger on `people` has moved a plan and the offers when these are asked
// (migration 0210): a club may merge its members, and must neither see that
// there is a plan nor leave it behind. One in a club where the kept person has
// a plan stays with the duplicate, and is deleted with it. A plan's teams
// follow it through their foreign key, and so does its conversation. How far
// the duplicate had read stays with it: the club may not see that either. Who
// wrote something stays as it was.
import type { PersonReference } from "../../platform/domain/person-references.ts";

const one = { where: "true", end: null, restore: [] } as const;

export const DEVELOPMENT_PLAN_PERSON_REFERENCES: readonly PersonReference[] = [
  {
    table: "public.development_plans",
    column: "person_id",
    clubScoped: true,
    open: { ...one, key: ["club_id"] },
  },
  { table: "public.development_plans", column: "guardian_yes_by_person_id", clubScoped: true },
  {
    table: "public.development_plan_offers",
    column: "person_id",
    clubScoped: true,
    open: { ...one, key: ["group_id", "offered_by_person_id"] },
  },
  {
    table: "public.development_plan_offers",
    column: "offered_by_person_id",
    clubScoped: true,
    open: { ...one, key: ["group_id", "person_id"] },
  },
  { table: "public.development_plan_groups", column: "chosen_by_person_id", clubScoped: true },
  { table: "public.development_goals", column: "proposed_by_person_id", clubScoped: true },
  { table: "public.development_goals", column: "agreed_by_person_id", clubScoped: true },
  { table: "public.development_followups", column: "author_person_id", clubScoped: true },
  {
    table: "public.development_drafts",
    column: "author_person_id",
    clubScoped: true,
    open: { ...one, key: ["plan_id"] },
  },
  {
    table: "public.development_plan_reads",
    column: "person_id",
    clubScoped: true,
    open: { ...one, key: ["plan_id"] },
  },
];
