// SPDX-License-Identifier: AGPL-3.0-only
// Whose training a caller reaches, and what they may do with it (P3.25,
// P3.38): the same for workouts and for programmes.

import type { ActorContext, Tx } from "@laganda/db";
import { mayHaveDevelopment, type WorkoutAudience } from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import {
  guardiansSeeTraining,
  trainingAge,
  type TrainingRights,
  trainingRights,
} from "../authorization/index.ts";
import { subjectsOf } from "./my-training.repository.ts";

/** What an endpoint's policy worked out about the caller and the person. */
export interface TrainingAccess {
  rights: TrainingRights;
  age: number | null;
}

export interface SubjectView {
  personId: string;
  self: boolean;
  consentedAt: Date | null;
  audience: WorkoutAudience;
  rights: TrainingRights;
  /** Nobody knows who decides: no yes is taken until it is filled in. */
  birthDateMissing: boolean;
  /**
   * Of the viewer alone, when it was asked for: whether they see their own
   * figures over time (P3.38 part D). Null when they cannot turn it on.
   */
  development?: { on: boolean } | null;
}

export const audienceOf = (age: number | null): WorkoutAudience =>
  !guardiansSeeTraining(age)
    ? "self"
    : trainingRights({ self: false, guardian: true, age }).personal
      ? "guardians"
      : "guardians_limited";

/** The viewer and the children whose training they reach. */
export async function trainingSubjects(
  tx: Tx,
  viewerId: string,
  now: Date,
  withDevelopment = false,
): Promise<SubjectView[]> {
  return (await subjectsOf(tx, viewerId, withDevelopment)).flatMap((subject) => {
    const { personId, self, birthDate, consentedAt, development } = subject;
    const age = trainingAge(birthDate, now);
    const rights = trainingRights({ self, guardian: !self, age });
    return rights.read
      ? [
          {
            personId,
            self,
            consentedAt,
            rights,
            audience: audienceOf(age),
            birthDateMissing: age === null,
            ...(self && development
              ? {
                  development:
                    consentedAt &&
                    development.may &&
                    mayHaveDevelopment(birthDate, development.today)
                      ? { on: development.on }
                      : null,
                }
              : {}),
          },
        ]
      : [];
  });
}

/** Whose training is asked for: the child one acts for, else as asked, else one's own. */
export function pickSubject(
  context: ActorContext,
  people: readonly SubjectView[],
  asked: string | undefined,
): SubjectView {
  const acting = context.onBehalfOf ?? null;
  if (acting && asked && asked !== acting) throw new DomainError("not_found");
  const personId = acting ?? asked ?? actorPersonId(context);
  const subject = people.find((p) => p.personId === personId);
  if (!subject) throw new DomainError("not_found");
  return subject;
}

/**
 * Only whoever decides may say yes, and without a birth date nobody knows who
 * that is. Taking a yes back never needs one.
 */
export function assertMaySayYes(subject: SubjectView): void {
  if (subject.birthDateMissing) throw new DomainError("training_birth_date");
  if (!subject.rights.consent) throw new DomainError("training_consent_age");
}
