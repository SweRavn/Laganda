// SPDX-License-Identifier: AGPL-3.0-only
// One exercise over time (P3.25 part C): each time it was done, newest first,
// with a bar for its top set beside the words. No records and no verdicts
// (ADR 0082): the bars are the text's own grey, and every value is written.
import { isUuid } from "@laganda/shared";
import { progressMeasure, topSet } from "@laganda/shared/training-forms";
import { formatDateTime, personLabel } from "@laganda/ui";
import { BackLink, LinkButton, RowLink } from "@laganda/ui/links";

import { exercisesHref, setLabels } from "../../../../../../components/exercises.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { ExerciseBests } from "../../../../../../components/training-development.tsx";
import { resolveTimeZone } from "../../../../../../server/context.ts";
import {
  getExerciseDevelopment,
  getExerciseProgress,
  getMe,
  getMyWards,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ exerciseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await setLabels()).t("myTraining.exercises.progress") };
}

export default async function ExercisePage({ params, searchParams }: Props) {
  const [{ exerciseId }, query, { t, locale, sets }, timeZone, me] = await Promise.all([
    params,
    searchParams,
    setLabels(),
    resolveTimeZone(),
    getMe(),
  ]);
  const id = (value: unknown) => (typeof value === "string" && isUuid(value) ? value : null);
  const [{ personId, exercise, items, nextCursor }, development] = await Promise.all([
    getExerciseProgress(exerciseId, id(query.person), id(query.cursor)),
    // One's own, when one has turned it on (P3.38 part D).
    id(query.person) ? null : getExerciseDevelopment(exerciseId),
  ]);
  const other = personId === me.personId ? null : personId;
  const ward = other ? (await getMyWards()).wards.find((w) => w.person.id === other)?.person : null;
  const measure = progressMeasure(items.flatMap((i) => i.sets));
  const tops = items.map((i) => topSet(i.sets)?.[measure] ?? 0);
  const most = Math.max(1, ...tops);
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href={exercisesHref(other)}>{t("myTraining.exercises.mine")}</BackLink>
        <PageHeading helpTopic="my-training.gym">{exercise.name}</PageHeading>
        {ward ? <p className="text-sm text-muted">{personLabel(ward)}</p> : null}
        <p className="text-sm text-muted">{t(`myTraining.exercises.bars.${measure}`)}</p>
      </div>
      {development ? <ExerciseBests development={development} /> : null}
      <ol className="space-y-4" data-testid="exercise-progress">
        {items.map((item, i) => (
          <li key={item.id} className="space-y-1" data-testid="exercise-time">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <RowLink href={`/me/training/${item.workoutId}`}>
                {formatDateTime(item.startedAt, { locale, timeZone, dateStyle: "medium" })}
              </RowLink>
              <span className="tabular-nums">{sets(item.sets)}</span>
            </div>
            <svg aria-hidden="true" width="100%" height="8" className="block">
              <rect
                width={`${((tops[i]! / most) * 100).toFixed(2)}%`}
                height="8"
                rx="3"
                className="fill-muted"
              />
            </svg>
          </li>
        ))}
      </ol>
      {nextCursor ? (
        <LinkButton
          href={`${exercisesHref(null, exerciseId)}?${new URLSearchParams({ cursor: nextCursor, ...(other ? { person: other } : {}) })}`}
          data-testid="exercise-earlier"
        >
          {t("myTraining.earlier")}
        </LinkButton>
      ) : null}
    </div>
  );
}
