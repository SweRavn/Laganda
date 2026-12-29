// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25): the parts its pages share: what a workout's row
// says, and the fields for writing one by hand. Which fields there are comes
// from the form of training (TRAINING_FORMS), without JavaScript.
import { enumKey } from "@laganda/i18n";
import { localDate, localTime, type ProgrammeSession, type Workout } from "@laganda/shared";
import {
  FEELINGS,
  SWIM_STROKES,
  trainingFacts,
  trainingForm,
  trainingRowFacts,
  WORKOUT_NOTE_MAX,
  WORKOUT_TITLE_MAX,
} from "@laganda/shared/training-forms";
import { foldClass } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { inputClass } from "./action-form.tsx";
import { ExerciseSection } from "./exercises.tsx";

/** Names and figures of workouts in the reader's language. */
export async function trainingLabels() {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const formName = (form: string) => {
    const key = enumKey("myTraining.forms", form);
    return key === "common.other" ? t("myTraining.otherForm") : t(key);
  };
  const named = (facts: ReturnType<typeof trainingFacts>) =>
    facts.map((f) => ({
      label: t(`myTraining.facts.${f.label}`),
      value: f.unit ? t(`myTraining.units.${f.unit}`, { value: f.value }) : f.value,
    }));
  const facts = (workout: Parameters<typeof trainingFacts>[0]) =>
    named(trainingFacts(workout, locale));
  const rowFacts = (workout: Parameters<typeof trainingFacts>[0]) =>
    named(trainingRowFacts(workout, locale)).map((f) => f.value);
  /** "1 h 20 min": for sums, where seconds say nothing. */
  const hours = (seconds: number) => {
    const minutes = Math.round(seconds / 60);
    return minutes >= 60
      ? t("myTraining.units.hours", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
      : t("myTraining.units.minutes", { minutes });
  };
  return { t, locale, formName, facts, rowFacts, hours };
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1">
      <span className="block text-sm font-medium">{label}</span>
      {children}
      {hint ? <span className="block text-sm text-muted">{hint}</span> : null}
    </label>
  );
}

/** The fields of one workout. `workout`: what is there, when it is changed. */
export async function WorkoutFields({
  form,
  personId,
  timeZone,
  day,
  time,
  workout,
  planned,
  title: suggested,
}: {
  form: string;
  /** Whose workout it is. */
  personId: string;
  timeZone: string;
  day: string;
  time: string;
  workout?: Workout;
  /** The session of a training programme that is begun (P3.38). */
  planned?: ProgrammeSession | undefined;
  /** What a new one is called, from a leader's tip (part D). */
  title?: string | undefined;
}) {
  const { t, locale } = await trainingLabels();
  const measures = new Set<string>(trainingForm(form)?.measures);
  const own = workout?.measures ?? {};
  const seconds = workout?.durationS ?? null;
  const part = (value: number) => (seconds === null ? "" : String(value));
  const typed = (value: unknown) => (typeof value === "number" ? String(value) : "");
  const km =
    workout?.distanceM && form !== "swim"
      ? new Intl.NumberFormat(locale, { maximumFractionDigits: 3, useGrouping: false }).format(
          workout.distanceM / 1000,
        )
      : "";
  const startDay = workout ? localDate(new Date(workout.startedAt), timeZone) : day;
  const startTime = workout ? localTime(new Date(workout.startedAt), timeZone) : time;
  const title = workout?.title ?? planned?.title ?? suggested ?? "";
  const extras = Boolean(title || workout?.feeling || workout?.pulse || workout?.note);
  return (
    <div className="space-y-4">
      <input type="hidden" name="form" value={form} />
      <input type="hidden" name="timeZone" value={timeZone} />
      <p className="text-sm text-muted">{t("myTraining.form.optional")}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("myTraining.form.day")}>
          <input
            type="date"
            name="day"
            required
            defaultValue={startDay}
            className={inputClass}
            data-testid="workout-day"
          />
        </Field>
        <Field label={t("myTraining.form.time")}>
          <input
            type="time"
            name="time"
            required
            defaultValue={startTime}
            className={inputClass}
            data-testid="workout-time"
          />
        </Field>
      </div>
      {measures.has("exercises") ? (
        <ExerciseSection {...{ personId, timeZone, workout, planned: planned?.exercises }} />
      ) : null}
      {measures.has("pool") ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("myTraining.form.pool")}>
            <input
              name="poolLengthM"
              inputMode="numeric"
              maxLength={3}
              defaultValue={typed(own.poolLengthM)}
              className={inputClass}
              data-testid="workout-pool"
            />
          </Field>
          <Field label={t("myTraining.form.lengths")}>
            <input
              name="lengths"
              inputMode="numeric"
              maxLength={4}
              defaultValue={typed(own.lengths)}
              className={inputClass}
              data-testid="workout-lengths"
            />
          </Field>
        </div>
      ) : null}
      {measures.has("distance") ? (
        form === "swim" ? (
          <Field label={t("myTraining.form.distanceM")} hint={t("myTraining.form.distanceHint")}>
            <input
              name="distanceM"
              inputMode="numeric"
              maxLength={6}
              defaultValue={workout?.distanceM ?? ""}
              className={inputClass}
              data-testid="workout-distance"
            />
          </Field>
        ) : (
          <Field label={t("myTraining.form.distanceKm")}>
            <input
              name="distanceKm"
              inputMode="decimal"
              maxLength={8}
              defaultValue={km}
              className={inputClass}
              data-testid="workout-distance"
            />
          </Field>
        )
      ) : null}
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">{t("myTraining.form.duration")}</legend>
        <div className="grid grid-cols-3 gap-3">
          {(
            [
              ["hours", part(Math.floor((seconds ?? 0) / 3600))],
              ["minutes", part(Math.floor(((seconds ?? 0) % 3600) / 60))],
              ["seconds", part((seconds ?? 0) % 60)],
            ] as const
          ).map(([name, value]) => (
            <label key={name} className="space-y-1">
              <input
                name={name}
                inputMode="numeric"
                maxLength={3}
                defaultValue={value}
                className={inputClass}
                data-testid={`workout-${name}`}
              />
              <span className="block text-sm text-muted">{t(`myTraining.form.${name}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {measures.has("climb") ? (
        <Field label={t("myTraining.form.climb")}>
          <input
            name="climbM"
            inputMode="numeric"
            maxLength={5}
            defaultValue={workout?.climbM ?? ""}
            className={inputClass}
            data-testid="workout-climb"
          />
        </Field>
      ) : null}
      {measures.has("stroke") ? (
        <Field label={t("myTraining.form.stroke")}>
          <select
            name="stroke"
            defaultValue={typeof own.stroke === "string" ? own.stroke : ""}
            className={inputClass}
            data-testid="workout-stroke"
          >
            <option value="">{t("myTraining.form.noChoice")}</option>
            {SWIM_STROKES.map((s) => (
              <option key={s} value={s}>
                {t(`myTraining.strokes.${s}`)}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <details open={extras}>
        <summary className={foldClass} data-testid="workout-more">
          {t("myTraining.form.more")}
        </summary>
        <div className="mt-3 space-y-4">
          <Field label={t("myTraining.form.name")}>
            <input
              name="title"
              maxLength={WORKOUT_TITLE_MAX}
              defaultValue={title}
              className={inputClass}
              data-testid="workout-title"
            />
          </Field>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">{t("myTraining.form.feeling")}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {(["", ...FEELINGS] as const).map((f) => (
                <label key={f} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="feeling"
                    value={f}
                    defaultChecked={(workout?.feeling ?? "") === f}
                    data-testid={`workout-feeling-${f || "none"}`}
                  />
                  {f ? t(`myTraining.feelings.${f}`) : t("myTraining.form.noChoice")}
                </label>
              ))}
            </div>
          </fieldset>
          <Field label={t("myTraining.form.pulse")}>
            <input
              name="pulse"
              inputMode="numeric"
              maxLength={3}
              defaultValue={workout?.pulse ?? ""}
              className={inputClass}
              data-testid="workout-pulse"
            />
          </Field>
          <Field label={t("myTraining.form.note")}>
            <textarea
              name="note"
              rows={3}
              maxLength={WORKOUT_NOTE_MAX}
              defaultValue={workout?.note ?? ""}
              className={inputClass}
              data-testid="workout-note"
            />
          </Field>
        </div>
      </details>
    </div>
  );
}
