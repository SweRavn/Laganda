// SPDX-License-Identifier: AGPL-3.0-only
// The gym's exercises in "Min träning" (P3.25 part C), on the server: what was
// done in words, and the fields with what one may choose and did last time.
import type { ProgrammeExercise, Workout, WorkoutExercise } from "@laganda/shared";
import {
  EXERCISE_SETS_MAX,
  exerciseNameKey,
  type ExerciseSet,
  setsText,
  WORKOUT_EXERCISES_MAX,
} from "@laganda/shared/training-forms";
import { formatDateTime } from "@laganda/ui";
import { TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { getMyClubs, getMyExercises, getTrainingItems } from "../server/data.ts";
import { type ExerciseChoice, ExerciseFields } from "./exercise-fields.tsx";
import { plannedLabels } from "./programme-labels.ts";

/** "3 set om 5 × 60 kg" in the reader's language. */
export async function setLabels() {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return {
    t,
    locale,
    sets: (sets: readonly ExerciseSet[]) =>
      setsText(sets, locale, {
        weight: (value) => t("myTraining.exercises.units.weight", { value }),
        reps: (count) => t("myTraining.exercises.units.reps", { count }),
        seconds: (count) => t("myTraining.exercises.units.seconds", { count }),
        minutes: (clock) => t("myTraining.exercises.units.clock", { clock }),
        sets: (count, set) => t("myTraining.exercises.units.sets", { count, set }),
      }) || t("myTraining.exercises.noSets"),
  };
}

export const exercisesHref = (person: string | null, exerciseId?: string) =>
  `/me/training/exercises${exerciseId ? `/${exerciseId}` : ""}${person ? `?person=${person}` : ""}`;

/** What was done at one workout. `person`: whose, when it is not one's own. */
export async function WorkoutExercises({
  exercises,
  person,
}: {
  exercises: readonly WorkoutExercise[];
  person: string | null;
}) {
  const { t, sets } = await setLabels();
  return (
    <section className="space-y-2" aria-labelledby="workout-exercises">
      <h2 id="workout-exercises" className="text-xl font-semibold">
        {t("myTraining.exercises.title")}
      </h2>
      <ul className="space-y-3" data-testid="workout-exercises">
        {exercises.map((e, i) => (
          <li key={i} className="break-words">
            {e.exerciseId ? (
              <TextLink href={exercisesHref(person, e.exerciseId)}>{e.name}</TextLink>
            ) : (
              <span className="font-medium">{t("myTraining.exercises.hidden")}</span>
            )}
            <span className="block text-sm text-muted">{sets(e.sets)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The library's exercises in the clubs whose library one reads; none when it does not answer. */
async function libraryChoices(): Promise<ExerciseChoice[]> {
  const { clubs } = await getMyClubs();
  const lists = await Promise.all(
    clubs
      .filter((c) => c.permissions.includes("club.training_library.read"))
      .map(async ({ club }) => {
        const { items } = await getTrainingItems(club.id, "kind=exercise&limit=100");
        return items.map((i) => ({ name: i.title, library: `${club.id}:${i.id}` }));
      }),
  );
  return lists.flat();
}

/** What an exercise can be called: one's own, and those of the libraries one reads (P3.38). */
export async function exerciseNames(personId: string): Promise<Omit<ExerciseChoice, "last">[]> {
  const [mine, library] = await Promise.all([getMyExercises(personId), libraryChoices()]);
  const names = new Map(library.map((c) => [exerciseNameKey(c.name), c]));
  for (const { name } of mine.items) {
    const key = exerciseNameKey(name);
    names.set(key, { ...names.get(key), name });
  }
  return [...names.values()];
}

/** The fields for the exercises of a workout, new, `workout`, or as they are `planned`. */
export async function ExerciseSection({
  personId,
  timeZone,
  workout,
  planned,
}: {
  personId: string;
  timeZone: string;
  workout?: Workout | undefined;
  /** In the training programme's session that is begun (P3.38). */
  planned?: readonly ProgrammeExercise[] | undefined;
}) {
  const [{ t, locale, sets }, mine, library] = await Promise.all([
    setLabels(),
    getMyExercises(personId),
    libraryChoices(),
  ]);
  const choices = new Map<string, ExerciseChoice>();
  for (const e of mine.items) {
    choices.set(exerciseNameKey(e.name), {
      name: e.name,
      // The one that is being changed is not "last time".
      ...(e.last.workoutId === workout?.id
        ? {}
        : {
            last: t("myTraining.exercises.last", {
              day: formatDateTime(e.last.startedAt, { locale, timeZone, dateStyle: "medium" }),
              sets: sets(e.last.sets),
            }),
          }),
    });
  }
  for (const c of library) {
    const key = exerciseNameKey(c.name);
    choices.set(key, { ...c, ...choices.get(key) });
  }
  // Picked in a library that is not among the choices now: it is still that exercise.
  for (const { name, library: from } of planned ?? []) {
    const key = exerciseNameKey(name);
    const choice = choices.get(key);
    if (from && !choice?.library)
      choices.set(key, { name, ...choice, library: `${from.clubId}:${from.itemId}` });
  }
  const plannedSets = await plannedLabels();
  const typed = (value: number | null, by = 1) =>
    value === null
      ? ""
      : new Intl.NumberFormat(locale, { maximumFractionDigits: 3, useGrouping: false }).format(
          value / by,
        );
  const none = { reps: "", weight: "", seconds: "" };
  const typedSets = (list: readonly ExerciseSet[]) =>
    list.map((s) => ({
      reps: typed(s.reps),
      weight: typed(s.weightG, 1000),
      seconds: typed(s.seconds),
    }));
  const there = planned?.length
    ? planned.map((e) => ({
        name: e.name,
        sets: e.sets.length > 0 ? typedSets(e.sets) : [none],
        ...(e.sets.length > 0
          ? { planned: t("trainingProgrammes.web.planned", { sets: plannedSets(e.sets) }) }
          : {}),
      }))
    : (workout?.exercises ?? []).map((e) => ({ name: e.name ?? "", sets: typedSets(e.sets) }));
  return (
    <section className="space-y-2" aria-labelledby="exercises-title">
      <h2 id="exercises-title" className="text-lg font-semibold">
        {t("myTraining.exercises.title")}
      </h2>
      <p className="text-sm text-muted">{t("myTraining.exercises.hint")}</p>
      <ExerciseFields
        initial={
          !planned?.length && there.length < WORKOUT_EXERCISES_MAX
            ? [...there, { name: "", sets: [none, none, none] }]
            : there
        }
        choices={[...choices.values()]}
        max={WORKOUT_EXERCISES_MAX}
        maxSets={EXERCISE_SETS_MAX}
        texts={{
          name: t("myTraining.exercises.name"),
          set: t("myTraining.exercises.set", { set: "{set}" }),
          fields: {
            reps: t("myTraining.exercises.reps"),
            weight: t("myTraining.exercises.weight"),
            seconds: t("myTraining.exercises.seconds"),
          },
          add: t("myTraining.exercises.add"),
          addSet: t("myTraining.exercises.addSet"),
          remove: t("myTraining.exercises.remove"),
          removeSet: t("myTraining.exercises.removeSet", { set: "{set}" }),
        }}
      />
    </section>
  );
}
