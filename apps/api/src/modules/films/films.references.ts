// SPDX-License-Identifier: AGPL-3.0-only
// Person references of films (P4.1), for merging duplicate people. A no of
// either row stays: the kept person has it afterwards.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const FILM_PERSON_REFERENCES: readonly PersonReference[] = [
  {
    table: "public.film_objections",
    column: "person_id",
    clubScoped: true,
    open: { where: "true", key: [], end: null, restore: [] },
  },
  {
    table: "public.video_makers",
    column: "person_id",
    clubScoped: true,
    open: { where: "true", key: ["group_id"], end: null, restore: [] },
  },
  { table: "public.films", column: "made_by_person_id", clubScoped: true },
  { table: "public.films", column: "taken_over_by_person_id", clubScoped: true },
  {
    table: "public.film_clearances",
    column: "person_id",
    clubScoped: true,
    open: { where: "true", key: ["film_id"], end: null, restore: [] },
  },
  { table: "public.film_clearances", column: "cleared_by_person_id", clubScoped: true },
  { table: "public.film_agreements", column: "asked_by_person_id", clubScoped: true },
  { table: "public.film_agreements", column: "answered_by_person_id", clubScoped: true },
  { table: "public.film_removal_requests", column: "asked_by_person_id", clubScoped: true },
  { table: "public.film_removal_requests", column: "closed_by_person_id", clubScoped: true },
];
