// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25 parts A and C, ADR 0082): the overview, the consent, one's
// own workouts and the exercises in them. Every address answers 404 while FEATURE_MY_TRAINING is off.
import {
  type AddWorkoutInput,
  AddWorkoutSchema,
  ExerciseParamsSchema,
  type ExerciseProgress,
  ExerciseProgressSchema,
  type GiveTrainingConsentInput,
  GiveTrainingConsentSchema,
  type MyExercises,
  MyExercisesSchema,
  type MyTraining,
  MyTrainingSchema,
  type TrainingQuery,
  TrainingQuerySchema,
  type TrainingSubjectQuery,
  TrainingSubjectQuerySchema,
  type UpdateWorkoutInput,
  UpdateWorkoutSchema,
  type Workout,
  type WorkoutListQuery,
  WorkoutListQuerySchema,
  type WorkoutPage,
  WorkoutPageSchema,
  WorkoutParamsSchema,
  WorkoutSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  permits,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
  workoutRights,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { TrainingLibraryService } from "../training-library/index.ts";
import {
  type ExerciseTimeView,
  type LibraryTitles,
  MyTrainingService,
  type WorkoutView,
} from "./my-training.service.ts";

const TAGS = ["my-training"];

const toWorkout = (w: WorkoutView): Workout => ({ ...w, startedAt: w.startedAt.toISOString() });
const toTime = (e: ExerciseTimeView) => ({ ...e, startedAt: e.startedAt.toISOString() });

@Controller("me")
export class MyTrainingController {
  private readonly service: MyTrainingService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;
  private readonly library: TrainingLibraryService;

  constructor(
    training: MyTrainingService,
    people: PeopleService,
    presenter: PersonPresenter,
    library: TrainingLibraryService,
  ) {
    this.service = training;
    this.people = people;
    this.presenter = presenter;
    this.library = library;
  }

  @Endpoint({
    method: "GET",
    path: "training",
    summary: "My (or my child's) workouts and the clubs' sessions of a week or month",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: TrainingQuerySchema },
    response: MyTrainingSchema,
  })
  async overview(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: TrainingQuery,
  ): Promise<MyTraining> {
    const view = await this.training.overview(authz.context, query);
    const shown = new Map(
      (
        await this.presenter.present(
          authz,
          null,
          await this.people.summaries(
            authz.context,
            view.people.map((p) => p.personId),
          ),
        )
      ).map((p) => [p.id, p]),
    );
    return {
      people: view.people.flatMap((p) => {
        const person = shown.get(p.personId);
        return person
          ? [
              {
                person,
                self: p.self,
                consentedAt: p.consentedAt?.toISOString() ?? null,
                canConsent: p.rights.consent,
                birthDateMissing: p.birthDateMissing,
                canManage: p.rights.manage,
                audience: p.audience,
              },
            ]
          : [];
      }),
      personId: view.personId,
      workouts: view.workouts.map(toWorkout),
      more: view.more,
      sessions: view.sessions.map((s) => ({
        ...s,
        startsAt: s.startsAt.toISOString(),
        endsAt: s.endsAt.toISOString(),
      })),
      sums: view.sums,
      development: view.development,
    };
  }

  @Endpoint({
    method: "PUT",
    path: "training/consent",
    summary: "Say yes to keeping workouts, for myself or my child below the consent age",
    tags: TAGS,
    access: { authenticated: true },
    request: { body: GiveTrainingConsentSchema },
    response: z.null(),
    status: 204,
  })
  async giveConsent(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: GiveTrainingConsentInput,
  ): Promise<null> {
    await this.training.giveConsent(authz.context, body);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: "training/consent",
    summary: "Take the consent back: every workout is deleted",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: TrainingSubjectQuerySchema },
    response: z.null(),
    status: 204,
  })
  async withdraw(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: TrainingSubjectQuery,
  ): Promise<null> {
    await this.training.withdraw(authz.context, query.personId);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "workouts",
    summary: "My (or my child's) workouts, newest first",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: WorkoutListQuerySchema },
    response: WorkoutPageSchema,
  })
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: WorkoutListQuery,
  ): Promise<WorkoutPage> {
    const page = await this.training.list(authz.context, query);
    return { items: page.items.map(toWorkout), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "POST",
    path: "workouts",
    summary: "Add a workout by hand (the same clientId again: the workout already saved)",
    tags: TAGS,
    access: { authenticated: true },
    request: { body: AddWorkoutSchema },
    response: WorkoutSchema,
    status: 200,
  })
  async add(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: AddWorkoutInput,
  ): Promise<Workout> {
    const { training } = this;
    return toWorkout(await training.add(authz.context, body, await this.titlesOf(authz, body)));
  }

  @Endpoint({
    method: "GET",
    path: "workouts/:workoutId",
    summary: "One workout",
    tags: TAGS,
    access: { permission: "workout.read", resource: "workout" },
    request: { params: WorkoutParamsSchema },
    response: WorkoutSchema,
  })
  async get(@CurrentAuthorization() authz: RequestAuthorization): Promise<Workout> {
    const workout = resourceOf(authz, "workout");
    const rights = workoutRights(authz.actor, workout);
    return toWorkout(
      await this.training.get(authz.context, workout.workoutId, { rights, age: workout.age }),
    );
  }

  @Endpoint({
    method: "PATCH",
    path: "workouts/:workoutId",
    summary: "Change a workout (what is left out is removed)",
    tags: TAGS,
    access: { permission: "workout.manage", resource: "workout" },
    request: { params: WorkoutParamsSchema, body: UpdateWorkoutSchema },
    response: WorkoutSchema,
  })
  async update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateWorkoutInput,
  ): Promise<Workout> {
    const workout = resourceOf(authz, "workout");
    const rights = workoutRights(authz.actor, workout);
    const { training } = this;
    return toWorkout(
      await training.update(
        authz.context,
        workout.workoutId,
        body,
        { rights, age: workout.age },
        await this.titlesOf(authz, body),
      ),
    );
  }

  @Endpoint({
    method: "DELETE",
    path: "workouts/:workoutId",
    summary: "Delete a workout",
    tags: TAGS,
    access: { permission: "workout.manage", resource: "workout" },
    request: { params: WorkoutParamsSchema },
    response: z.null(),
    status: 204,
  })
  async remove(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    await this.training.remove(authz.context, resourceOf(authz, "workout").workoutId);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "exercises",
    summary: "The exercises I (or my child) have done at the gym, with the last time",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: TrainingSubjectQuerySchema },
    response: MyExercisesSchema,
  })
  async exercises(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: TrainingSubjectQuery,
  ): Promise<MyExercises> {
    const { personId, items } = await this.training.exercises(authz.context, query.personId);
    return {
      personId,
      items: items.map(({ last, ...e }) => {
        const { id: _, ...time } = toTime(last);
        return { ...e, last: time };
      }),
    };
  }

  @Endpoint({
    method: "GET",
    path: "exercises/:exerciseId/progress",
    summary: "The times one exercise was done, newest first",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: ExerciseParamsSchema, query: WorkoutListQuerySchema },
    response: ExerciseProgressSchema,
  })
  async progress(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ExerciseParamsSchema>,
    @Query() query: WorkoutListQuery,
  ): Promise<ExerciseProgress> {
    const view = await this.training.progress(authz.context, params.exerciseId, query);
    return { ...view, items: view.items.map(toTime) };
  }

  /**
   * What the exercises picked in a training library are called there, club by
   * club, where the caller may read it. The rest keep the name that was sent.
   */
  private async titlesOf(
    authz: RequestAuthorization,
    body: Pick<UpdateWorkoutInput, "exercises">,
  ): Promise<LibraryTitles> {
    const picked = new Map<string, string[]>();
    for (const { library } of body.exercises ?? []) {
      if (!library) continue;
      picked.set(library.clubId, [...(picked.get(library.clubId) ?? []), library.itemId]);
    }
    const titles = new Map<string, string>();
    for (const [clubId, itemIds] of picked) {
      if (!permits(authz.actor, "club.training_library.read", { kind: "club", clubId })) continue;
      const found = await this.library.exerciseTitles(tenantContext(authz, clubId), itemIds);
      for (const [itemId, title] of found) titles.set(itemId, title);
    }
    return titles;
  }

  /** The service while the tool is on; else its addresses do not exist. */
  private get training(): MyTrainingService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
