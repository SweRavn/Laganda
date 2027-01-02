// SPDX-License-Identifier: AGPL-3.0-only
// One's own figures over time (P3.38 part D; docs/dpia-my-training.md, section
// 15). What is here is quiet on purpose: the text's own grey, no date of a
// best, no line that rises or falls, and a month without training is a gap.
// The table has every figure; the bars only repeat the distance in it.
import type { ExerciseDevelopment, FormDevelopment } from "@laganda/shared";
import {
  clockTime,
  distanceName,
  figureFact,
  type TrainingFigure,
} from "@laganda/shared/training-forms";
import { TextLink } from "@laganda/ui/links";

import { setLabels } from "./exercises.tsx";
import { Figures } from "./statistics-chart.tsx";
import { trainingLabels } from "./training-labels.ts";

export const DEVELOPMENT = "/me/training/development";
export const developmentHref = (form: string) => `${DEVELOPMENT}/${form}`;

async function labels() {
  const all = await trainingLabels();
  const { t, locale } = all;
  return {
    ...all,
    /** "400 m", "42,2 km", "Halvmaraton". */
    distance: (form: string, metres: number) => {
      const name = distanceName(form, metres);
      if (name) return t(`trainingDevelopment.${name}`);
      return metres < 2000 && form === "swim"
        ? t("myTraining.units.m", { value: new Intl.NumberFormat(locale).format(metres) })
        : km(metres);
    },
    km,
    /** "jan. 2027" */
    month: (value: string) =>
      new Intl.DateTimeFormat(locale, { month: "short", year: "numeric", timeZone: "UTC" }).format(
        new Date(`${value}-01T00:00:00Z`),
      ),
    figure: (kind: string, value: number | null) => {
      if (value === null) return null;
      const fact = figureFact(kind as TrainingFigure, value, locale);
      return fact.unit ? t(`myTraining.units.${fact.unit}`, { value: fact.value }) : fact.value;
    },
  };
  function km(metres: number) {
    return t("myTraining.units.km", {
      value: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(metres / 1000),
    });
  }
}

export async function FormBests({ development }: { development: FormDevelopment }) {
  const { t, distance, km } = await labels();
  const { form, longest, shortest } = development;
  return (
    <>
      {longest ? (
        <section className="space-y-1" data-testid="training-development-longest">
          <h2 className="text-xl font-semibold">{t("trainingDevelopment.longest")}</h2>
          <p className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="font-semibold">{km(longest.distanceM)}</span>
            <TextLink href={`/me/training/${longest.workoutId}`}>
              {t("trainingDevelopment.open")}
            </TextLink>
          </p>
        </section>
      ) : null}
      {shortest.length > 0 ? (
        <section className="space-y-2" aria-labelledby="development-shortest">
          <h2 id="development-shortest" className="text-xl font-semibold">
            {t("trainingDevelopment.shortest")}
          </h2>
          <p className="text-sm text-muted">{t("trainingDevelopment.shortestHint")}</p>
          <ul className="space-y-2" data-testid="training-development-shortest">
            {shortest.map((s) => (
              <li
                key={s.distanceM}
                className="flex flex-wrap items-baseline justify-between gap-x-3"
              >
                <span>
                  {distance(form, s.distanceM)}:{" "}
                  <span className="font-semibold tabular-nums">{clockTime(s.durationS)}</span>
                  {s.split ? (
                    <span className="text-sm text-muted"> · {t("trainingDevelopment.split")}</span>
                  ) : null}
                </span>
                <TextLink
                  href={`/me/training/${s.workoutId}`}
                  aria-label={`${t("trainingDevelopment.open")}: ${distance(form, s.distanceM)}`}
                >
                  {t("trainingDevelopment.open")}
                </TextLink>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

export async function FormMonths({ development }: { development: FormDevelopment }) {
  const { t, km, month, figure } = await labels();
  const { months, figure: kind } = development;
  if (months.length === 0) return null;
  const climb = months.some((m) => m.climbM !== null);
  const most = Math.max(1, ...months.map((m) => m.distanceM ?? 0));
  const nothing = "–";
  return (
    <section className="space-y-3" aria-labelledby="development-months">
      <h2 id="development-months" className="text-xl font-semibold">
        {t("trainingDevelopment.months")}
      </h2>
      <p className="text-sm text-muted">{t("trainingDevelopment.monthsHint")}</p>
      {months.length > 1 ? (
        <div data-testid="training-development-chart">
          <svg
            role="img"
            aria-label={t("trainingDevelopment.chart", { what: t("myTraining.facts.distance") })}
            width="100%"
            height="96"
            viewBox={`0 0 ${months.length * 10} 96`}
            preserveAspectRatio="none"
            className="block"
          >
            {months.map((m, i) => {
              if (m.distanceM === null) return null;
              const height = Math.max(2, Math.round((m.distanceM / most) * 96));
              return (
                <rect
                  key={m.month}
                  x={i * 10 + 1}
                  y={96 - height}
                  width="8"
                  height={height}
                  className="fill-muted"
                />
              );
            })}
          </svg>
          <p aria-hidden="true" className="flex justify-between gap-2 text-sm text-muted">
            <span>{month(months[0]!.month)}</span>
            <span>{t("myTraining.facts.distance")}</span>
            <span>{month(months.at(-1)!.month)}</span>
          </p>
        </div>
      ) : null}
      <div data-testid="training-development-months">
        <Figures
          labelledBy="development-months"
          head={[
            t("trainingDevelopment.month"),
            t("myTraining.facts.distance"),
            t(kind === "speed" ? "myTraining.facts.speed" : "myTraining.facts.pace"),
            ...(climb ? [t("myTraining.facts.climb")] : []),
          ]}
          rows={months
            .map((m) => [
              month(m.month),
              m.distanceM === null ? nothing : km(m.distanceM),
              figure(kind, m.value) ?? nothing,
              ...(climb
                ? [m.climbM === null ? nothing : t("myTraining.units.m", { value: m.climbM })]
                : []),
            ])
            .reverse()}
        />
      </div>
    </section>
  );
}

/** The heaviest set of an exercise and the most times with each weight, on its page. */
export async function ExerciseBests({ development }: { development: ExerciseDevelopment }) {
  const { t, locale, sets } = await setLabels();
  const { heaviest, mostTimes } = development;
  if (!heaviest) return null;
  const weight = (grams: number) =>
    t("myTraining.exercises.units.weight", {
      value: new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(grams / 1000),
    });
  return (
    <section className="space-y-4" data-testid="training-development-exercise">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">{t("trainingDevelopment.heaviest")}</h2>
        <p className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="font-semibold">{sets([heaviest.set])}</span>
          <TextLink href={`/me/training/${heaviest.workoutId}`}>
            {t("trainingDevelopment.open")}
          </TextLink>
        </p>
      </div>
      {mostTimes.length > 0 ? (
        <div className="space-y-2">
          <h2 id="development-times" className="text-xl font-semibold">
            {t("trainingDevelopment.mostTimes")}
          </h2>
          <Figures
            labelledBy="development-times"
            head={[t("trainingDevelopment.weight"), t("trainingDevelopment.times")]}
            rows={mostTimes.map((m) => [weight(m.weightG), String(m.reps)])}
          />
        </div>
      ) : null}
    </section>
  );
}
