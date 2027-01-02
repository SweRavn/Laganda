// SPDX-License-Identifier: AGPL-3.0-only
// One workout (P3.25): what was done, who can see it in plain words, and
// changing or deleting it.
import { localDate, localTime } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { BackLink, foldClass, openerClass, RowLink } from "@laganda/ui/links";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { WorkoutExercises } from "../../../../../components/exercises.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { WorkoutFields } from "../../../../../components/my-training.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { PROGRAMMES } from "../../../../../components/programme-labels.ts";
import { WorkoutSplits } from "../../../../../components/splits.tsx";
import { trainingLabels } from "../../../../../components/training-labels.ts";
import { WorkoutAudience, WorkoutComments } from "../../../../../components/workout-audience.tsx";
import { WorkoutFriends } from "../../../../../components/workout-friends.tsx";
import { resolveTimeZone } from "../../../../../server/context.ts";
import { getMe, getMyWards, getWorkout } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ workoutId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await trainingLabels()).t("myTraining.title") };
}

export default async function WorkoutPage({ params, searchParams }: Props) {
  const [{ workoutId }, query, { t, locale, formName, facts }, me, timeZone] = await Promise.all([
    params,
    searchParams,
    trainingLabels(),
    getMe(),
    resolveTimeZone(),
  ]);
  const workout = await getWorkout(workoutId);
  const mine = workout.personId === me.personId;
  const ward = mine
    ? null
    : (await getMyWards()).wards.find((w) => w.person.id === workout.personId)?.person;
  const name = ward ? personLabel(ward) : "";
  const started = new Date(workout.startedAt);
  const day = localDate(started, workout.timeZone);
  const home = `/me/training?${mine ? "" : `person=${workout.personId}&`}day=${day}`;
  const { stroke } = workout.measures;
  const rows = [
    ...facts(workout),
    ...(typeof stroke === "string"
      ? [
          {
            label: t("myTraining.form.stroke"),
            value: t(`myTraining.strokes.${stroke as "freestyle"}`),
          },
        ]
      : []),
    ...(workout.feeling
      ? [
          {
            label: t("myTraining.facts.feeling"),
            value: t(`myTraining.feelings.${workout.feeling as "easy"}`),
          },
        ]
      : []),
  ];
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href={home}>{t("myTraining.title")}</BackLink>
        <PageHeading helpTopic="my-training.mine">
          {workout.title ?? formName(workout.form)}
        </PageHeading>
        <p className="text-sm text-muted first-letter:uppercase">
          {[
            ...(name ? [name] : []),
            ...(workout.title ? [formName(workout.form)] : []),
            formatDateTime(started, { locale, timeZone: workout.timeZone, dateStyle: "full" }),
            formatDateTime(started, { locale, timeZone: workout.timeZone, timeStyle: "short" }),
          ].join(" · ")}
        </p>
      </div>
      {query.saved ? <Notice>{t("myTraining.form.saved")}</Notice> : null}
      {query.added ? <Notice>{t("workoutSharing.comments.sent")}</Notice> : null}
      {query.removed ? <Notice>{t("workoutSharing.comments.removed")}</Notice> : null}
      {query.told ? <Notice>{t("workoutSharing.report.sent")}</Notice> : null}
      {query.submitted ? <Notice>{t("trainingFriends.report.sent")}</Notice> : null}
      <FormError code={query.error} />
      {rows.length > 0 ? (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="workout-facts">
          {rows.map((f) => (
            <div key={f.label} className="rounded-lg border border-border bg-raised p-3">
              <dt className="text-sm text-muted">{f.label}</dt>
              <dd className="font-semibold">{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {workout.exercises?.length ? (
        <WorkoutExercises exercises={workout.exercises} person={mine ? null : workout.personId} />
      ) : null}
      <WorkoutSplits form={workout.form} splits={workout.splits} />
      {workout.note ? (
        <p className="max-w-prose whitespace-pre-wrap" data-testid="workout-note-text">
          {workout.note}
        </p>
      ) : null}
      {workout.programme ? (
        <ul>
          <li>
            <RowLink
              href={`${PROGRAMMES}/${workout.programme.programmeId}`}
              data-testid="workout-programme"
            >
              {t("trainingProgrammes.web.fromProgramme")}
            </RowLink>
          </li>
        </ul>
      ) : null}
      {workout.activityId ? (
        <ul>
          <li>
            <RowLink href={`/activities/${workout.activityId}`} data-testid="workout-activity">
              {t("myTraining.fromSession")}
            </RowLink>
          </li>
        </ul>
      ) : null}
      <WorkoutAudience workout={workout} name={name} />
      <WorkoutComments workout={workout} name={name} timeZone={timeZone} />
      <WorkoutFriends workout={workout} name={name} timeZone={timeZone} />
      {workout.canManage ? (
        <>
          <details>
            <summary className={openerClass} data-testid="workout-edit">
              {t("myTraining.form.edit")}
            </summary>
            <ActionForm action="workout-update" className="mt-3 space-y-4" guard>
              <input type="hidden" name="workoutId" value={workout.id} />
              <WorkoutFields
                form={workout.form}
                personId={workout.personId}
                timeZone={workout.timeZone}
                day={day}
                time={localTime(started, workout.timeZone)}
                workout={workout}
              />
              <button type="submit" className={buttonClass} data-testid="workout-save">
                {t("myTraining.form.save")}
              </button>
            </ActionForm>
          </details>
          <details>
            <summary className={foldClass} data-testid="workout-delete-open">
              {t("myTraining.delete")}
            </summary>
            <ActionForm action="workout-delete" className="mt-3 space-y-3">
              <input type="hidden" name="workoutId" value={workout.id} />
              <input type="hidden" name="next" value={home} />
              <p className="text-sm">{t("myTraining.deleteBody")}</p>
              <button
                type="submit"
                className={secondaryButtonClass}
                data-testid="workout-delete-confirm"
              >
                {t("myTraining.delete")}
              </button>
            </ActionForm>
          </details>
        </>
      ) : null}
    </div>
  );
}
