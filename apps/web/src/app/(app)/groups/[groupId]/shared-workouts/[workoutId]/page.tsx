// SPDX-License-Identifier: AGPL-3.0-only
// One shared workout, for the team's leaders (P3.25 part D): what the person
// has chosen to show and what was written about it. One that is not shared
// answers as one that does not exist.
import { personLabel, PersonName } from "@laganda/ui";
import { LinkButton } from "@laganda/ui/links";

import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  sharedTitle,
  SharedWorkoutBody,
  sharingLabels,
  WorkoutCommentList,
  WriteWorkoutComment,
} from "../../../../../../components/workout-sharing.tsx";
import { resolveTimeZone } from "../../../../../../server/context.ts";
import { getSharedWorkout } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string; workoutId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await sharingLabels()).t("workoutSharing.leader.title") };
}

export default async function SharedWorkoutPage({ params, searchParams }: Props) {
  const [{ groupId, workoutId }, query, { t }, timeZone] = await Promise.all([
    params,
    searchParams,
    sharingLabels(),
    resolveTimeZone(),
  ]);
  const workout = await getSharedWorkout(groupId, workoutId);
  const title = await sharedTitle(workout);
  const list = `/groups/${groupId}/shared-workouts`;
  const comment = t("workoutSharing.comments.write");
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <PageHeading helpTopic="my-training.shared">{title.form}</PageHeading>
        <p className="text-sm">
          <PersonName person={workout.person} protectedLabel={t("protected.tooltip")} />
          <span className="text-muted">{` · ${title.day}`}</span>
        </p>
      </div>
      {query.added ? <Notice>{t("workoutSharing.comments.sent")}</Notice> : null}
      {query.told ? <Notice>{t("workoutSharing.report.sent")}</Notice> : null}
      <FormError code={query.error} />
      <SharedWorkoutBody workout={workout} />
      <div className="space-y-1 text-sm text-muted">
        <p>{t("workoutSharing.leader.rule")}</p>
        <p>{t("workoutSharing.leader.keep")}</p>
      </div>
      <section className="space-y-3" aria-labelledby="shared-comments">
        <h2 id="shared-comments" className="text-xl font-semibold">
          {t("workoutSharing.comments.title")}
        </h2>
        <WorkoutCommentList
          comments={workout.comments}
          workoutId={workoutId}
          groupId={groupId}
          as="leader"
          canRemove={false}
          timeZone={timeZone}
        />
        <WriteWorkoutComment
          workoutId={workoutId}
          groupId={groupId}
          as="leader"
          label={comment}
          reads={`${t("workoutSharing.comments.leaderReads")} ${t("workoutSharing.comments.cannotRemove")}`}
        />
      </section>
      <LinkButton href={`${list}?person=${workout.person.id}`} data-testid="shared-only-person">
        {t("workoutSharing.leader.only", { name: personLabel(workout.person) })}
      </LinkButton>
    </div>
  );
}
