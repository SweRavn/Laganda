// SPDX-License-Identifier: AGPL-3.0-only
// The splits and intervals of a workout (P3.38 part D), on the server: as a
// table, for oneself and for a leader they are shared with, and their fields.
import type { Workout } from "@laganda/shared";
import {
  clockTime,
  figureFact,
  trainingFigure,
  WORKOUT_SPLITS_MAX,
  type WorkoutSplit,
} from "@laganda/shared/training-forms";
import { foldClass } from "@laganda/ui/links";

import { SplitFields } from "./split-fields.tsx";
import { Figures } from "./statistics-chart.tsx";
import { trainingLabels } from "./training-labels.ts";

/** Nothing when there are none: a leader is not told whether some are held back. */
export async function WorkoutSplits({
  form,
  splits,
}: {
  form: string;
  splits: readonly WorkoutSplit[] | undefined;
}) {
  if (!splits?.length) return null;
  const { t, locale } = await trainingLabels();
  const metres = (value: number) =>
    t("myTraining.units.m", { value: new Intl.NumberFormat(locale).format(value) });
  let number = 0;
  const rows = splits.map((split) => {
    const figure = split.rest ? null : trainingFigure(form, split);
    const fact = figure ? figureFact(figure.figure, figure.value, locale) : null;
    return {
      fact,
      cells: [
        split.rest ? t("myTraining.splits.rest") : String((number += 1)),
        split.distanceM === null ? "–" : metres(split.distanceM),
        split.durationS === null ? "–" : clockTime(split.durationS),
      ],
    };
  });
  const figure = rows.find((r) => r.fact)?.fact;
  return (
    <section className="space-y-2" data-testid="workout-splits">
      <h2 id="workout-splits" className="text-xl font-semibold">
        {t("myTraining.splits.title")}
      </h2>
      <Figures
        labelledBy="workout-splits"
        head={[
          t("myTraining.splits.number"),
          t("myTraining.splits.distance"),
          t("myTraining.splits.time"),
          ...(figure ? [t(`myTraining.facts.${figure.label}`)] : []),
        ]}
        rows={rows.map(({ cells, fact }) => [
          ...cells,
          ...(figure
            ? [fact?.unit ? t(`myTraining.units.${fact.unit}`, { value: fact.value }) : "–"]
            : []),
        ])}
      />
    </section>
  );
}

/** Folded until there are some: most workouts have none. */
export async function SplitSection({ workout }: { workout?: Workout | undefined }) {
  const { t } = await trainingLabels();
  const there = (workout?.splits ?? []).map((s) => ({
    distanceM: s.distanceM === null ? "" : String(s.distanceM),
    minutes: s.durationS === null ? "" : String(Math.floor(s.durationS / 60)),
    seconds: s.durationS === null ? "" : String(s.durationS % 60),
    rest: s.rest,
  }));
  const empty = { distanceM: "", minutes: "", seconds: "", rest: false };
  return (
    <details open={there.length > 0}>
      <summary className={foldClass} data-testid="workout-splits-open">
        {t("myTraining.splits.title")}
      </summary>
      <div className="mt-3 space-y-3">
        {/* A page without the fields says nothing of them, and they stay. */}
        <input type="hidden" name="splits" value="1" />
        <p className="text-sm text-muted">{t("myTraining.splits.hint")}</p>
        <SplitFields
          initial={[...there, empty, empty, empty].slice(
            0,
            Math.max(there.length, Math.min(there.length + 3, WORKOUT_SPLITS_MAX)),
          )}
          max={WORKOUT_SPLITS_MAX}
          texts={{
            row: t("myTraining.splits.row", { row: "{row}" }),
            remove: t("myTraining.splits.remove", { row: "{row}" }),
            fields: {
              distanceM: t("myTraining.splits.distanceM"),
              minutes: t("myTraining.splits.minutes"),
              seconds: t("myTraining.splits.seconds"),
            },
            rest: t("myTraining.splits.rest"),
            add: t("myTraining.splits.add"),
          }}
        />
      </div>
    </details>
  );
}
