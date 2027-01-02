// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25) in the app: what a workout's row says, and the form
// for one written by hand. Which fields there are comes from the form of
// training (TRAINING_FORMS), as on the web.
import { enumKey } from "@laganda/i18n";
import {
  FEELINGS,
  hasSplits,
  localDate,
  localTime,
  SWIM_STROKES,
  trainingFacts,
  trainingForm,
  trainingRowFacts,
  typedDuration,
  typedNumber,
  WORKOUT_NOTE_MAX,
  WORKOUT_TITLE_MAX,
  type WorkoutSplit,
  zonedTime,
} from "@laganda/shared";
import { type ReactNode, useState } from "react";
import { View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import type { Workout, WorkoutDraft } from "../api/my-training.ts";
import { useTheme } from "../theme.ts";
import { Choice, DateTimeField, type FormErrors, mergeErrors, TextField } from "./form.tsx";
import { GymFields, readExercises, type TypedExercise, typedExercises } from "./gym.tsx";
import { readSplits, SplitFields, type TypedSplit, typedSplits } from "./splits.tsx";
import { Body, LinkButton, Muted } from "./ui.tsx";

/** Names and figures of workouts in the reader's language. */
export function useTrainingLabels() {
  const t = useTranslations();
  const locale = useLocale();
  const named = (facts: ReturnType<typeof trainingFacts>) =>
    facts.map((f) => ({
      label: t(`myTraining.facts.${f.label}`),
      value: f.unit ? t(`myTraining.units.${f.unit}`, { value: f.value }) : f.value,
    }));
  return {
    formName: (form: string) => {
      const key = enumKey("myTraining.forms", form);
      return key === "common.other" ? t("myTraining.otherForm") : t(key);
    },
    facts: (workout: Parameters<typeof trainingFacts>[0]) => named(trainingFacts(workout, locale)),
    rowFacts: (workout: Parameters<typeof trainingFacts>[0]) =>
      named(trainingRowFacts(workout, locale)).map((f) => f.value),
    /** "1 h 20 min": for sums, where seconds say nothing. */
    hours: (seconds: number) => {
      const minutes = Math.round(seconds / 60);
      return minutes >= 60
        ? t("myTraining.units.hours", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
        : t("myTraining.units.minutes", { minutes });
    },
  };
}

export interface TypedWorkout {
  day: string;
  time: string;
  hours: string;
  minutes: string;
  seconds: string;
  /** Kilometres, or metres in a pool. */
  distance: string;
  climb: string;
  pool: string;
  lengths: string;
  stroke: string;
  title: string;
  feeling: string;
  pulse: string;
  note: string;
  /** At the gym (part C). */
  exercises: TypedExercise[];
  /**
   * Splits and intervals (P3.38 part D), once somebody has touched them on this
   * phone. Null, or not there in a draft from before them: as the workout has
   * them, and not sent.
   */
  splits?: TypedSplit[] | null;
}

const text = (value: unknown): string =>
  typeof value === "number" || typeof value === "string" ? String(value) : "";

/** The form's fields: empty at this day and time, or as a workout has them. */
export function typedWorkout(
  start: { day: string; time: string },
  locale: string,
  workout?: Workout,
): TypedWorkout {
  const km = new Intl.NumberFormat(locale, { maximumFractionDigits: 3, useGrouping: false });
  const s = workout?.durationS ?? null;
  const part = (value: number) => (s === null ? "" : String(value));
  const { distanceM = null, measures } = workout ?? {};
  return {
    day: workout ? localDate(new Date(workout.startedAt), workout.timeZone) : start.day,
    time: workout ? localTime(new Date(workout.startedAt), workout.timeZone) : start.time,
    hours: part(Math.floor((s ?? 0) / 3600)),
    minutes: part(Math.floor(((s ?? 0) % 3600) / 60)),
    seconds: part((s ?? 0) % 60),
    distance: distanceM
      ? workout?.form === "swim"
        ? String(distanceM)
        : km.format(distanceM / 1000)
      : "",
    climb: text(workout?.climbM),
    pool: text(measures?.poolLengthM),
    lengths: text(measures?.lengths),
    stroke: text(measures?.stroke),
    title: workout?.title ?? "",
    feeling: workout?.feeling ?? "",
    pulse: text(workout?.pulse),
    note: workout?.note ?? "",
    exercises: typedExercises(workout?.exercises, locale),
    splits: null,
  };
}

/** What is sent, or what is wrong per field. */
export function readWorkout(
  form: string,
  typed: TypedWorkout,
  timeZone: string,
): { workout: WorkoutDraft } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const has = new Set<string>(trainingForm(form)?.measures);
  const whole = (name: string, value: string): number | null => {
    if (value.trim() === "") return null;
    const read = typedNumber(value);
    if (read === null || !Number.isInteger(read)) errors[name] = "invalid";
    return read;
  };
  const started = zonedTime(typed.day, typed.time, timeZone);
  if (!started) errors.day = "invalid_date";
  const durationS = typedDuration(typed.hours, typed.minutes, typed.seconds);
  if (durationS === undefined) errors.minutes = "invalid";
  let distanceM: number | null = null;
  if (has.has("distance") && typed.distance.trim() !== "") {
    const read = typedNumber(typed.distance);
    if (read === null) errors.distance = "invalid";
    else distanceM = Math.round(form === "swim" ? read : read * 1000) || null;
  }
  const climbM = has.has("climb") ? whole("climb", typed.climb) : null;
  const pool = has.has("pool") ? whole("pool", typed.pool) : null;
  const lengths = has.has("pool") ? whole("lengths", typed.lengths) : null;
  const pulse = whole("pulse", typed.pulse);
  const exercises = has.has("exercises") ? readExercises(typed.exercises, errors) : null;
  // Left out they stay as they are on the server; an empty list removes them.
  const splits = hasSplits(form) && typed.splits ? readSplits(typed.splits, errors) : null;
  if (Object.keys(errors).length > 0 || !started) return { errors };
  return {
    workout: {
      form: form as WorkoutDraft["form"],
      startedAt: started.toISOString(),
      timeZone,
      durationS: durationS ?? null,
      distanceM,
      climbM,
      measures: {
        ...(pool ? { poolLengthM: pool } : {}),
        ...(lengths ? { lengths } : {}),
        ...(has.has("stroke") && typed.stroke ? { stroke: typed.stroke } : {}),
      },
      title: typed.title.trim() || null,
      note: typed.note.trim() || null,
      feeling: (typed.feeling || null) as WorkoutDraft["feeling"],
      pulse,
      ...(exercises ? { exercises } : {}),
      ...(splits ? { splits } : {}),
    },
  };
}

/** The API's names for fields the form names otherwise. */
const FIELD_OF: Record<string, string> = {
  startedAt: "day",
  durationS: "minutes",
  distanceM: "distance",
  climbM: "climb",
  measures: "pool",
};

/** The fields of one workout. What is typed is the caller's (a draft, never the cache). */
export function WorkoutFields({
  form,
  typed,
  onChange,
  errors: found,
  remote,
  personId,
  workoutId,
  guide,
  splits,
}: {
  form: string;
  /**
   * The splits the workout has; none for a new one. Undefined: not known, as
   * when it was opened from a list, and then there are no fields for them.
   */
  splits: readonly WorkoutSplit[] | undefined;
  /** Whose; null for one's own. */
  personId: string | null;
  /** The one that is being changed. */
  workoutId?: string;
  /** How a programme's exercise is done (P3.38). */
  guide?: (exerciseId: string) => ReactNode;
  typed: TypedWorkout;
  onChange: (change: Partial<TypedWorkout>) => void;
  errors: Record<string, string>;
  remote?: FormErrors;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const [more, setMore] = useState(
    Boolean(typed.title || typed.feeling || typed.pulse || typed.note),
  );
  const measures = new Set<string>(trainingForm(form)?.measures);
  const errors: Record<string, string> = { ...found };
  if (remote) {
    for (const [name, code] of Object.entries(mergeErrors({}, remote).fields)) {
      errors[FIELD_OF[name] ?? name] ??= code;
    }
  }
  const field = (
    name: Exclude<keyof TypedWorkout, "exercises" | "splits">,
    label: string,
    options: {
      keyboardType?: "number-pad" | "decimal-pad";
      maxLength?: number;
      hint?: string;
    } = {},
  ) => (
    <TextField
      key={name}
      name={`workout-${name}`}
      label={label}
      value={typed[name]}
      onChange={(value) => onChange({ [name]: value })}
      error={errors[name]}
      {...options}
    />
  );
  const digits = { keyboardType: "number-pad", maxLength: 6 } as const;
  return (
    <View style={{ gap: theme.space(3) }}>
      {measures.has("exercises") ? (
        <GymFields
          exercises={typed.exercises}
          onChange={(exercises) => onChange({ exercises })}
          {...{ personId, workoutId, errors, guide }}
        />
      ) : null}
      <Muted>{t("myTraining.form.optional")}</Muted>
      <DateTimeField
        label={t("myTraining.form.day")}
        name="workout-day"
        mode="date"
        value={typed.day}
        onChange={(day) => onChange({ day })}
        error={errors.day}
      />
      <DateTimeField
        label={t("myTraining.form.time")}
        name="workout-time"
        mode="time"
        date={typed.day}
        value={typed.time}
        onChange={(time) => onChange({ time })}
        error={errors.time}
      />
      {measures.has("pool") ? (
        <>
          {field("pool", t("myTraining.form.pool"), digits)}
          {field("lengths", t("myTraining.form.lengths"), digits)}
        </>
      ) : null}
      {measures.has("distance")
        ? form === "swim"
          ? field("distance", t("myTraining.form.distanceM"), {
              ...digits,
              hint: t("myTraining.form.distanceHint"),
            })
          : field("distance", t("myTraining.form.distanceKm"), {
              keyboardType: "decimal-pad",
              maxLength: 8,
            })
        : null}
      <View style={{ gap: theme.space(1) }}>
        <Body style={{ fontWeight: "600" }}>{t("myTraining.form.duration")}</Body>
        <View style={{ flexDirection: "row", gap: theme.space(2) }}>
          {(["hours", "minutes", "seconds"] as const).map((name) => (
            <View key={name} style={{ flex: 1 }}>
              {field(name, t(`myTraining.form.${name}`), { ...digits, maxLength: 3 })}
            </View>
          ))}
        </View>
      </View>
      {measures.has("climb") ? field("climb", t("myTraining.form.climb"), digits) : null}
      {measures.has("splits") && (splits || typed.splits) ? (
        <SplitFields
          rows={typed.splits ?? typedSplits(splits)}
          onChange={(rows) => onChange({ splits: rows })}
          errors={errors}
        />
      ) : null}
      {measures.has("stroke") ? (
        <Choice<string>
          label={t("myTraining.form.stroke")}
          name="workout-stroke"
          value={typed.stroke}
          onChange={(stroke) => onChange({ stroke })}
          options={[
            { value: "", label: t("myTraining.form.noChoice") },
            ...SWIM_STROKES.map((s) => ({ value: s, label: t(`myTraining.strokes.${s}`) })),
          ]}
        />
      ) : null}
      {more ? (
        <>
          {field("title", t("myTraining.form.name"), { maxLength: WORKOUT_TITLE_MAX })}
          <Choice<string>
            label={t("myTraining.form.feeling")}
            name="workout-feeling"
            value={typed.feeling}
            onChange={(feeling) => onChange({ feeling })}
            options={[
              { value: "", label: t("myTraining.form.noChoice") },
              ...FEELINGS.map((f) => ({ value: f, label: t(`myTraining.feelings.${f}`) })),
            ]}
          />
          {field("pulse", t("myTraining.form.pulse"), { ...digits, maxLength: 3 })}
          <TextField
            name="workout-note"
            label={t("myTraining.form.note")}
            value={typed.note}
            onChange={(note) => onChange({ note })}
            error={errors.note}
            multiline
            maxLength={WORKOUT_NOTE_MAX}
          />
        </>
      ) : (
        <LinkButton
          label={t("myTraining.form.more")}
          onPress={() => setMore(true)}
          testID="workout-more"
        />
      )}
    </View>
  );
}
