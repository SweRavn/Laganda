// SPDX-License-Identifier: AGPL-3.0-only
// "Min utveckling över tid" (P3.38 part D, ADR 0100 decision 8;
// docs/dpia-my-training.md, section 15): figures over time about oneself, from
// 16, once one has turned it on. Everything is about the acting person; an
// answer never depends on somebody else, so nobody can learn whether it is on
// for another. The age is asked at every request, here and in the database.
// Nothing is logged, announced or stored but the choice.

import { type ActorContext, audit, type Database, type Tx } from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import {
  developmentMonths,
  type ExerciseDevelopment,
  type FormDevelopment,
  lastMonths,
  mayHaveDevelopment,
  shortestTimes,
  TRAINING_DETAIL_TEXT_VERSION,
  type TrainingDevelopment,
  trainingFigure,
  trainingForm,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import * as repo from "./training-development.repository.ts";
import { lockConsent } from "./training-programmes.repository.ts";

/** Whether this person may have it on: their consent, and 16 years by both counts. */
export const mayTurnOn = (state: repo.DevelopmentState): boolean =>
  state.consented && state.may && mayHaveDevelopment(state.birthDate, state.today);

export class TrainingDevelopmentService {
  private readonly db: Database;
  private readonly switch: Switch;

  constructor(db: Database, deps: { switchedOn: Switch }) {
    this.db = db;
    this.switch = deps.switchedOn;
  }

  get switchedOn(): boolean {
    return isSwitchedOn(this.switch);
  }

  get(context: ActorContext): Promise<TrainingDevelopment> {
    return this.db.withActor(context, async (tx) => {
      const state = await this.state(tx, context);
      if (!mayTurnOn(state)) throw new DomainError("not_found");
      const { choice } = state;
      return {
        on: choice !== null,
        chosenAt: choice?.chosenAt.toISOString() ?? null,
        textVersion: choice?.textVersion ?? null,
        ...(choice ? await repo.developmentForms(tx) : { forms: [], exercises: false }),
      };
    });
  }

  turnOn(context: ActorContext, textVersion: number): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      const state = await this.state(tx, context);
      if (!state.birthDate) throw new DomainError("training_birth_date");
      if (!mayHaveDevelopment(state.birthDate, state.today) || !state.may) {
        throw new DomainError("not_found");
      }
      if (!state.consented) throw new DomainError("training_consent_required");
      if (textVersion !== TRAINING_DETAIL_TEXT_VERSION) {
        throw new DomainError("training_consent_text");
      }
      if (state.choice) return;
      const personId = actorPersonId(context);
      // Withdrawing the consent at the same time is done first or after, never between.
      if (!(await lockConsent(tx, personId))) throw new DomainError("training_consent_required");
      // One from before the person was 16 is no yes: a new one takes its place.
      await repo.deleteChoice(tx, personId);
      const id = await repo.insertChoice(tx, personId, textVersion);
      if (id) await this.record(tx, "training_development.given", id);
    });
  }

  /** At once, and at any age: taking a yes back never needs one. */
  turnOff(context: ActorContext): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      if (context.onBehalfOf) throw new DomainError("not_found");
      const id = await repo.deleteChoice(tx, actorPersonId(context));
      if (id) await this.record(tx, "training_development.withdrawn", id);
    });
  }

  form(context: ActorContext, form: string): Promise<FormDevelopment> {
    return this.db.withActor(context, async (tx) => {
      const { today } = await this.requireOn(tx, context);
      const figure = trainingForm(form)?.figure;
      if (!figure) throw new DomainError("not_found");
      const { longest, timed } = await repo.bestOf(tx, form);
      const sums = await repo.monthSums(tx, form, `${lastMonths(today)[0]!}-01`);
      return {
        form,
        figure,
        longest,
        shortest: shortestTimes(form, timed),
        months: developmentMonths(sums, today).map((m) => ({
          month: m.month,
          distanceM: m.distanceM,
          value:
            trainingFigure(form, { distanceM: m.pacedDistanceM, durationS: m.pacedDurationS })
              ?.value ?? null,
          climbM: m.climbM,
        })),
      };
    });
  }

  exercise(context: ActorContext, exerciseId: string): Promise<ExerciseDevelopment> {
    return this.db.withActor(context, async (tx) => {
      await this.requireOn(tx, context);
      const best = await repo.exerciseBest(tx, exerciseId);
      if (!best) throw new DomainError("not_found");
      return { exerciseId, ...best };
    });
  }

  private async state(tx: Tx, context: ActorContext): Promise<repo.DevelopmentState> {
    // Somebody who acts for a child is not the child, whatever the child may do.
    if (context.onBehalfOf) throw new DomainError("not_found");
    const state = await repo.developmentState(tx);
    if (!state) throw new DomainError("not_found");
    return state;
  }

  private async requireOn(tx: Tx, context: ActorContext): Promise<repo.DevelopmentState> {
    const state = await this.state(tx, context);
    if (!mayTurnOn(state) || !state.choice) throw new DomainError("not_found");
    return state;
  }

  private record(
    tx: Tx,
    action: "training_development.given" | "training_development.withdrawn",
    id: string,
  ): Promise<void> {
    return audit.record(tx, {
      action,
      resourceType: "training_development_choice",
      resourceId: id,
    });
  }
}
