// SPDX-License-Identifier: AGPL-3.0-only
// Who reaches a person's training (P3.25, ADR 0082 decision 12): the person,
// and a child's parents and legal guardians. No role at a club and no
// capability of an operator is asked about here, and none may be added.
// The same rule as row-level security's app.training_people(); a test
// compares them.

import { ageOn } from "@laganda/country-packs";

/**
 * The ages ADR 0082 names: from `consent` the person decides, from `adult`
 * the guardians see nothing. The same in every country pack (tested).
 */
export const TRAINING_AGES = { consent: 13, adult: 18 } as const;

export interface TrainingRights {
  read: boolean;
  /** Add, change and remove workouts. */
  manage: boolean;
  /** Say yes to the tool, or take it back, which deletes everything. */
  consent: boolean;
  /** Read how it felt, the pulse and the note one writes for oneself. */
  personal: boolean;
}

const NOTHING: TrainingRights = { read: false, manage: false, consent: false, personal: false };

/**
 * The age for these rules. Without a birth date nobody can say yes to anything
 * here (`birthDateMissing`); what a yes from before holds stays the person's own.
 */
export const trainingAge = (birthDate: string | null, now: Date = new Date()): number | null =>
  // The UTC day, as app.training_age() and app.training_people() in the database
  // count it: the row-level policies and this must give the same age (a test
  // compares them). Both move to the person's own day together, in a migration.
  // eslint-disable-next-line laganda/no-utc-today -- UTC as the database functions count this age, see above
  birthDate === null ? null : ageOn(birthDate, now.toISOString().slice(0, 10));

export const guardiansSeeTraining = (age: number | null): boolean =>
  age !== null && age < TRAINING_AGES.adult;

export function trainingRights(viewer: {
  self: boolean;
  /** Parent or legal guardian of the person, now. */
  guardian: boolean;
  age: number | null;
}): TrainingRights {
  const decides = viewer.age === null || viewer.age >= TRAINING_AGES.consent;
  if (viewer.self) return { read: true, manage: true, consent: decides, personal: true };
  if (!viewer.guardian || !guardiansSeeTraining(viewer.age)) return NOTHING;
  return { read: true, manage: !decides, consent: !decides, personal: !decides };
}
