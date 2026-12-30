// SPDX-License-Identifier: AGPL-3.0-only
// The gym in "Min träning" (P3.25 part C): the exercises of a workout while
// one does it. Each shows what one did last time; the next set is filled in
// from it, so that most sets are one tap on a large button. An exercise is
// chosen from those one has done, from the training library of a club one
// leads in, or written. Works without a connection but for the library.
import {
  EXERCISE_NAME_MAX,
  EXERCISE_SETS_MAX,
  exerciseNameKey,
  type ExerciseSet,
  kilograms,
  type PlannedSet,
  SET_MAX,
  setsText,
  setText,
  type SetWords,
  typedNumber,
  WORKOUT_EXERCISES_MAX,
} from "@laganda/shared";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { useMyExercises, type WorkoutDraft } from "../api/my-training.ts";
import { usePendingWrites } from "../api/outbox.ts";
import { type Schemas, useMyClubs } from "../api/queries.ts";
import { useTrainingItems } from "../api/training.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { Field, TextField, useOnline } from "./form.tsx";
import { usePlannedSets } from "./planned-sets.ts";
import { Text, TextInput } from "./text.tsx";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

const SET_FIELDS = ["reps", "weight", "seconds"] as const;
type SetField = (typeof SET_FIELDS)[number];
export type TypedSet = Record<SetField, string>;
const NOTHING: TypedSet = { reps: "", weight: "", seconds: "" };
/** What a tap on "more" or "less" is worth. */
const STEP: Record<SetField, number> = { reps: 1, weight: 2.5, seconds: 5 };
const MOST: Record<SetField, number> = {
  reps: SET_MAX.reps,
  weight: SET_MAX.weightG / 1000,
  seconds: SET_MAX.seconds,
};

type LibraryRef = { clubId: string; itemId: string };
export interface TypedExercise {
  name: string;
  library?: LibraryRef;
  sets: TypedSet[];
  /** The set being filled in; null while nobody has touched what is suggested. */
  next: TypedSet | null;
  /** From a training programme (P3.38): which of its exercises it is, and the sets planned. */
  programme?: { exerciseId: string; sets: PlannedSet[] };
}

const typedSet = (set: ExerciseSet, locale: string): TypedSet => ({
  reps: set.reps === null ? "" : String(set.reps),
  weight: set.weightG === null ? "" : kilograms(set.weightG, locale).replace(/\s/g, ""),
  seconds: set.seconds === null ? "" : String(set.seconds),
});

export const typedExercises = (
  exercises: Schemas["Workout"]["exercises"],
  locale: string,
): TypedExercise[] =>
  (exercises ?? []).map((e) => ({
    name: e.name ?? "",
    sets: e.sets.map((s) => typedSet(s, locale)),
    next: null,
  }));

/** A set as it is sent; null when it says nothing, "invalid" when it cannot be read. */
export function readSet(typed: TypedSet): ExerciseSet | null | "invalid" {
  let wrong = false;
  const read = (field: SetField, times = 1): number | null => {
    if (typed[field].trim() === "") return null;
    const value = typedNumber(typed[field]);
    const whole = value === null ? NaN : Math.round(value * times);
    if (!(whole >= 0 && whole <= MOST[field] * times) || (times === 1 && whole !== value)) {
      wrong = true;
    }
    // Nothing of it, such as 0 kg for one's own weight, is not a measure.
    return whole || null;
  };
  const set = { reps: read("reps"), weightG: read("weight", 1000), seconds: read("seconds") };
  if (wrong) return "invalid";
  return set.reps === null && set.weightG === null && set.seconds === null ? null : set;
}

/**
 * The exercises as they are sent, with the set that was typed but not marked as
 * done. One that a programme had and nothing was written for was not done.
 */
export function readExercises(
  exercises: readonly TypedExercise[],
  errors: Record<string, string>,
): NonNullable<WorkoutDraft["exercises"]> {
  return exercises.flatMap(({ name, library, sets, next, programme }, i) => {
    const read = [...sets, ...(next ? [next] : [])].map(readSet);
    if (read.includes("invalid")) errors[`exercise-${i}`] = "invalid";
    const done = read.filter((s) => s !== null && s !== "invalid").slice(0, EXERCISE_SETS_MAX);
    if (programme && done.length === 0) return [];
    return [{ name, ...(library ? { library } : {}), sets: done }];
  });
}

/** "3 set om 5 × 60 kg" in the reader's language. */
export function useSetLabels() {
  const t = useTranslations();
  const locale = useLocale();
  const words: SetWords = {
    weight: (value) => t("myTraining.exercises.units.weight", { value }),
    reps: (count) => t("myTraining.exercises.units.reps", { count }),
    seconds: (count) => t("myTraining.exercises.units.seconds", { count }),
    minutes: (clock) => t("myTraining.exercises.units.clock", { clock }),
    sets: (count, set) => t("myTraining.exercises.units.sets", { count, set }),
  };
  return {
    one: (set: ExerciseSet) => setText(set, locale, words),
    all: (sets: readonly ExerciseSet[]) =>
      setsText(sets, locale, words) || t("myTraining.exercises.noSets"),
  };
}

export interface KnownExercise {
  name: string;
  last: { workoutId: string | null; startedAt: string; sets: ExerciseSet[] };
}

/** What one has done, with the workouts that wait for the network; the latest first. */
export function knownExercises(
  items: Schemas["MyExercises"]["items"],
  waiting: readonly Pick<Schemas["AddWorkoutRequest"], "startedAt" | "exercises">[],
): KnownExercise[] {
  const known = new Map<string, KnownExercise>();
  const seen = (e: KnownExercise) => {
    const key = exerciseNameKey(e.name);
    const before = known.get(key);
    if (!before || Date.parse(before.last.startedAt) < Date.parse(e.last.startedAt)) {
      known.set(key, e);
    }
  };
  for (const { name, last } of items) seen({ name, last });
  for (const { startedAt, exercises } of waiting) {
    for (const { name, sets } of exercises ?? []) {
      const whole = sets.map((s) => ({
        reps: s.reps ?? null,
        weightG: s.weightG ?? null,
        seconds: s.seconds ?? null,
      }));
      seen({ name, last: { workoutId: null, startedAt, sets: whole } });
    }
  }
  return [...known.values()].sort(
    (a, b) => Date.parse(b.last.startedAt) - Date.parse(a.last.startedAt),
  );
}

/**
 * The set to fill in from the plan: what the plan leaves out, such as the
 * weight, is as in the set before or as last time.
 */
function plannedNext(
  plan: PlannedSet | undefined,
  before: TypedSet | null,
  locale: string,
): TypedSet | null {
  if (!plan || (plan.reps === null && plan.weightG === null && plan.seconds === null)) return null;
  const typed = typedSet(plan, locale);
  return { ...typed, weight: typed.weight || (before?.weight ?? "") };
}

/** `personId`: null for one's own. `workoutId`: the one being changed, which is not "last time". */
export function GymFields({
  exercises,
  onChange,
  personId,
  workoutId,
  errors,
  guide,
}: {
  exercises: readonly TypedExercise[];
  onChange: (exercises: TypedExercise[]) => void;
  personId: string | null;
  workoutId?: string | undefined;
  errors: Record<string, string>;
  /** How a programme's exercise is done; null when it says nothing about that. */
  guide?: ((exerciseId: string) => ReactNode) | undefined;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const mine = useMyExercises(personId);
  const waiting = usePendingWrites().flatMap((w) =>
    w.kind === "workout" && (w.workout.personId ?? mine.data?.personId) === mine.data?.personId
      ? [w.workout]
      : [],
  );
  const known = knownExercises(mine.data?.items ?? [], waiting);
  const [adding, setAdding] = useState(exercises.length === 0);
  // Which one is open: the last, or the one that was tapped.
  // From a programme: the first that has something left to do.
  const [open, setOpen] = useState(() => {
    const next = exercises.findIndex((e) => e.programme && e.sets.length < e.programme.sets.length);
    return next >= 0 ? next : exercises.length - 1;
  });
  return (
    <View style={{ gap: theme.space(3) }}>
      {exercises.map((exercise, i) => (
        <ExerciseCard
          key={i}
          exercise={exercise}
          guide={exercise.programme ? (guide?.(exercise.programme.exerciseId) ?? null) : null}
          open={open === i && !adding}
          onOpen={() => {
            setAdding(false);
            setOpen(i);
          }}
          last={known.find(
            (k) =>
              k.last.workoutId !== workoutId &&
              exerciseNameKey(k.name) === exerciseNameKey(exercise.name),
          )}
          error={errors[`exercise-${i}`] ?? errors.exercises}
          onChange={(change) =>
            onChange(exercises.map((e, j) => (j === i ? { ...e, ...change } : e)))
          }
          onRemove={() => {
            onChange(exercises.filter((_, j) => j !== i));
            setOpen(-1);
          }}
        />
      ))}
      {adding ? (
        <ExercisePicker
          known={known}
          onPick={(name, library) => {
            onChange([
              ...exercises,
              { name, ...(library ? { library } : {}), sets: [], next: null },
            ]);
            setOpen(exercises.length);
            setAdding(false);
          }}
        />
      ) : exercises.length < WORKOUT_EXERCISES_MAX ? (
        <Button
          kind="secondary"
          label={t("myTraining.exercises.add")}
          onPress={() => setAdding(true)}
          testID="exercise-add"
        />
      ) : null}
    </View>
  );
}

function ExerciseCard({
  exercise,
  guide,
  open,
  onOpen,
  last,
  error,
  onChange,
  onRemove,
}: {
  exercise: TypedExercise;
  guide: ReactNode;
  open: boolean;
  onOpen: () => void;
  last: KnownExercise | undefined;
  error: string | undefined;
  onChange: (change: Partial<TypedExercise>) => void;
  onRemove: () => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const theme = useTheme();
  const format = useFormatter();
  const labels = useSetLabels();
  const planned = usePlannedSets();
  const [showGuide, setShowGuide] = useState(false);
  const { sets, next, programme } = exercise;
  /** The done set that is being changed. */
  const [at, setAt] = useState<number | null>(null);
  const before = last?.last.sets[sets.length] ?? last?.last.sets.at(-1);
  const likely = sets.at(-1) ?? (before ? typedSet(before, locale) : null);
  const suggested = plannedNext(programme?.sets[sets.length], likely, locale) ?? likely ?? NOTHING;
  const shown = (at !== null ? sets[at] : null) ?? next ?? suggested;
  const change = (values: Partial<TypedSet>) => {
    const changed = { ...shown, ...values };
    onChange(
      at !== null ? { sets: sets.map((s, i) => (i === at ? changed : s)) } : { next: changed },
    );
  };
  const read = readSet(shown);
  const done = () => {
    if (at !== null) return setAt(null);
    onChange({ sets: [...sets, shown], next: null });
  };
  const words = (set: TypedSet) => {
    const value = readSet(set);
    return value && value !== "invalid" ? labels.one(value) : "–";
  };
  const step = (field: SetField, by: 1 | -1) => {
    const value = Math.min(
      Math.max((typedNumber(shown[field]) ?? 0) + by * STEP[field], 0),
      MOST[field],
    );
    change({
      [field]: new Intl.NumberFormat(locale, {
        maximumFractionDigits: 3,
        useGrouping: false,
      }).format(value),
    });
  };
  return (
    <Section title={exercise.name} testID="exercise">
      <View style={{ gap: theme.space(2), padding: theme.space(3) }}>
        {programme && programme.sets.length > 0 ? (
          <Body testID="exercise-planned">
            {t("trainingProgrammes.app.plan", { sets: planned.text(programme.sets) })}
          </Body>
        ) : null}
        {guide ? (
          <>
            <LinkButton
              label={t(
                showGuide ? "trainingProgrammes.app.hideGuide" : "trainingProgrammes.app.showGuide",
              )}
              accessibilityLabel={`${t(
                showGuide ? "trainingProgrammes.app.hideGuide" : "trainingProgrammes.app.showGuide",
              )}: ${exercise.name}`}
              onPress={() => setShowGuide(!showGuide)}
              testID="exercise-guide-toggle"
            />
            {showGuide ? guide : null}
          </>
        ) : null}
        {last ? (
          <Muted testID="exercise-last">
            {t("myTraining.exercises.last", {
              day: format.dateTime(new Date(last.last.startedAt), { dateStyle: "medium" }),
              sets: labels.all(last.last.sets),
            })}
          </Muted>
        ) : null}
        {sets.map((set, i) => (
          <Pressable
            key={i}
            accessibilityRole="button"
            accessibilityLabel={`${t("myTraining.exercises.set", { set: i + 1 })}, ${words(set)}`}
            accessibilityHint={t("myTraining.exercises.changeSet")}
            accessibilityState={{ selected: at === i }}
            onPress={() => {
              onOpen();
              setAt(at === i ? null : i);
            }}
            style={{
              minHeight: theme.touch,
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              columnGap: theme.space(3),
              borderBottomWidth: 1,
              borderColor: theme.colors.border,
            }}
            testID="exercise-set"
          >
            <Muted>{t("myTraining.exercises.set", { set: i + 1 })}</Muted>
            <Body style={{ fontWeight: "600" }}>{words(set)}</Body>
          </Pressable>
        ))}
        {open && (at !== null || sets.length < EXERCISE_SETS_MAX) ? (
          <>
            <Body style={{ fontWeight: "600" }}>
              {t("myTraining.exercises.set", { set: (at ?? sets.length) + 1 })}
            </Body>
            {SET_FIELDS.map((field) => (
              <Stepper
                key={field}
                name={`set-${field}`}
                label={t(`myTraining.exercises.${field}`)}
                value={shown[field]}
                decimal={field === "weight"}
                onChange={(value) => change({ [field]: value })}
                onStep={(by) => step(field, by)}
              />
            ))}
            <Button
              label={t("myTraining.exercises.done")}
              disabled={read === null || read === "invalid"}
              onPress={done}
              testID="set-done"
            />
            {at !== null ? (
              <LinkButton
                label={t("myTraining.exercises.removeSet", { set: at + 1 })}
                onPress={() => {
                  onChange({ sets: sets.filter((_, i) => i !== at) });
                  setAt(null);
                }}
                testID="set-remove"
              />
            ) : (
              <LinkButton
                label={t("myTraining.exercises.remove")}
                onPress={onRemove}
                testID="exercise-remove"
              />
            )}
          </>
        ) : open ? null : (
          <LinkButton
            label={t("myTraining.exercises.addSet")}
            onPress={onOpen}
            testID="exercise-open"
          />
        )}
        {error ? (
          <Text
            accessibilityRole="alert"
            style={{ color: theme.colors.danger }}
            testID="exercise-error"
          >
            {t("fieldErrors.invalid")}
          </Text>
        ) : null}
      </View>
    </Section>
  );
}

/** A number between two buttons large enough to hit between sets. */
function Stepper({
  name,
  label,
  value,
  decimal,
  onChange,
  onStep,
}: {
  name: string;
  label: string;
  value: string;
  decimal: boolean;
  onChange: (value: string) => void;
  onStep: (by: 1 | -1) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const size = theme.touch + theme.space(3);
  const button = (by: 1 | -1) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(
        by > 0 ? "myTraining.exercises.increase" : "myTraining.exercises.decrease",
        { field: label },
      )}
      onPress={() => onStep(by)}
      style={({ pressed }) => ({
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
        opacity: pressed ? 0.6 : 1,
      })}
      testID={`${name}-${by > 0 ? "more" : "less"}`}
    >
      <Text style={{ fontSize: theme.type.h1, color: theme.colors.fg }}>{by > 0 ? "+" : "−"}</Text>
    </Pressable>
  );
  return (
    <Field label={label} name={name}>
      <View style={{ flexDirection: "row", gap: theme.space(2) }}>
        {button(-1)}
        <TextInput
          value={value}
          onChangeText={onChange}
          accessibilityLabel={label}
          keyboardType={decimal ? "decimal-pad" : "number-pad"}
          maxLength={8}
          selectTextOnFocus
          testID={`field-${name}`}
          style={{
            flex: 1,
            minHeight: size,
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: 8,
            textAlign: "center",
            fontSize: theme.type.h2,
            fontWeight: "600",
            color: theme.colors.fg,
          }}
        />
        {button(1)}
      </View>
    </Field>
  );
}

/** How many are listed before one has to type. */
const LISTED = 8;
/** A pause in the typing before the library is asked. */
const PAUSE_MS = 300;

/** Also for the exercises of a training programme (programme-editor.tsx). */
export function ExercisePicker({
  known,
  onPick,
  clubId = null,
}: {
  known: readonly KnownExercise[];
  /** Only this club's library: a programme that a leader gives in it. */
  clubId?: string | null;
  onPick: (name: string, library?: LibraryRef) => void;
}) {
  const t = useTranslations();
  const labels = useSetLabels();
  const online = useOnline();
  const clubs = useMyClubs();
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(name), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [name]);
  const key = exerciseNameKey(name);
  const matches = known.filter((k) => exerciseNameKey(k.name).includes(key)).slice(0, LISTED);
  const exact = known.some((k) => exerciseNameKey(k.name) === key);
  const libraries = (clubs.data?.clubs ?? []).filter(
    (c) =>
      c.permissions.includes("club.training_library.read") &&
      (clubId === null || c.club.id === clubId),
  );
  return (
    <View testID="exercise-picker">
      <TextField
        name="exercise-name"
        label={t("myTraining.exercises.name")}
        hint={t("myTraining.exercises.nameHint")}
        value={name}
        onChange={setName}
        maxLength={EXERCISE_NAME_MAX}
      />
      {key !== "" && !exact ? (
        <Button
          kind="secondary"
          label={t("myTraining.exercises.addNamed", { name: name.trim() })}
          onPress={() => onPick(name.trim())}
          testID="exercise-add-named"
        />
      ) : null}
      {matches.length > 0 ? (
        <Section title={t("myTraining.exercises.mine")}>
          {matches.map((k, i) => (
            <Row
              key={exerciseNameKey(k.name)}
              last={i === matches.length - 1}
              onPress={() => onPick(k.name)}
              testID="exercise-known"
            >
              <Body style={{ fontWeight: "600" }}>{k.name}</Body>
              <Muted>{labels.all(k.last.sets)}</Muted>
            </Row>
          ))}
        </Section>
      ) : null}
      {online
        ? libraries.map(({ club }) => (
            <LibraryChoices key={club.id} club={club} search={search} onPick={onPick} />
          ))
        : null}
    </View>
  );
}

function LibraryChoices({
  club,
  search,
  onPick,
}: {
  club: { id: string; name: string };
  search: string;
  onPick: (name: string, library: LibraryRef) => void;
}) {
  const t = useTranslations();
  const items = useTrainingItems(club.id, search, true, null, "exercise").data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <Section title={t("myTraining.exercises.fromLibrary", { club: club.name })}>
      {items.slice(0, LISTED).map((item, i, all) => (
        <Row
          key={item.id}
          last={i === all.length - 1}
          onPress={() => onPick(item.title, { clubId: club.id, itemId: item.id })}
          testID="exercise-library"
        >
          <Body>{item.title}</Body>
        </Row>
      ))}
    </Section>
  );
}
