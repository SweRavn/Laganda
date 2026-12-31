// SPDX-License-Identifier: AGPL-3.0-only
// One workout of a friend (P3.25 part E): what the friend shows, "Heja!" and
// what the two write to each other. A guardian (`?person=`) reads, and can
// report what was written to the child. What is not here is not mentioned.
import { personLabel } from "@laganda/ui";
import { BackLink } from "@laganda/ui/links";

import { ActionForm } from "../../../../../../../components/action-form.tsx";
import { setLabels } from "../../../../../../../components/exercises.tsx";
import { FormError, Notice } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../../../components/tap-choice.tsx";
import {
  FriendComments,
  friendsHref,
  WriteFriendComment,
} from "../../../../../../../components/training-friends.tsx";
import { sharingLabels } from "../../../../../../../components/workout-sharing.tsx";
import { resolveTimeZone } from "../../../../../../../server/context.ts";
import { getFriendWorkout } from "../../../../../../../server/data.ts";
import { friendsPage } from "../../../../../../../server/training-friends-page.ts";

type Props = {
  params: Promise<{ workoutId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await sharingLabels()).t("trainingFriends.feed.title") };
}

export default async function FriendWorkoutPage({ params, searchParams }: Props) {
  const [{ workoutId }, query, { t, locale, formName, facts }, { sets }, timeZone] =
    await Promise.all([params, searchParams, sharingLabels(), setLabels(), resolveTimeZone()]);
  const { person, other } = await friendsPage(query.person);
  const workout = await getFriendWorkout(workoutId, other);
  const friend = workout.person;
  const { guardiansRead } = workout;
  const rows = facts(workout);
  const reader = personLabel(person.person);
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" }).format(
    new Date(`${workout.day}T00:00:00Z`),
  );
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href={friendsHref(other, "/workouts")}>
          {t("trainingFriends.feed.title")}
        </BackLink>
        <PageHeading helpTopic="my-training.friend-workouts">{formName(workout.form)}</PageHeading>
        <p className="text-sm text-muted" data-testid="friend-workout-who">
          {`${friend.name} · ${day}`}
        </p>
      </div>
      {query.added ? <Notice>{t("workoutSharing.comments.sent")}</Notice> : null}
      {query.removed ? <Notice>{t("workoutSharing.comments.removed")}</Notice> : null}
      {query.submitted ? <Notice>{t("trainingFriends.report.sent")}</Notice> : null}
      <FormError code={query.error} />
      {rows.length > 0 ? (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="friend-workout-facts">
          {rows.map((f) => (
            <div key={f.label} className="rounded-lg border border-border bg-raised p-3">
              <dt className="text-sm text-muted">{f.label}</dt>
              <dd className="font-semibold">{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {workout.exercises.length > 0 ? (
        <ul className="space-y-3" data-testid="friend-workout-exercises">
          {workout.exercises.map((e, i) => (
            <li key={i} className="break-words">
              <span className="font-medium">{e.name ?? t("myTraining.exercises.hidden")}</span>
              <span className="block text-sm text-muted">{sets(e.sets)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {workout.canWrite ? (
        <ActionForm action="friend-cheer" className="space-y-2">
          <input type="hidden" name="workoutId" value={workout.id} />
          <TapChoice
            name="cheer"
            value={workout.cheered ? "false" : "true"}
            chosen={workout.cheered}
            testId="friend-cheer"
          >
            {t("trainingFriends.cheer.button")}
          </TapChoice>
          <p className="text-sm text-muted">
            {workout.cheered ? `${t("trainingFriends.cheer.said")} ` : null}
            {workout.cheered
              ? t("trainingFriends.cheer.again")
              : t(guardiansRead ? "trainingFriends.cheer.whoYoung" : "trainingFriends.cheer.who", {
                  name: friend.name,
                })}
          </p>
        </ActionForm>
      ) : workout.cheered ? (
        <p data-testid="friend-cheered">{t("trainingFriends.cheer.saidWard", { name: reader })}</p>
      ) : null}
      {workout.canWrite || workout.comments.length > 0 ? (
        <section className="space-y-4" aria-labelledby="friend-comments-title">
          <h2 id="friend-comments-title" className="text-xl font-semibold">
            {t("workoutSharing.comments.title")}
          </h2>
          {workout.canWrite ? null : (
            <p className="text-sm text-muted">
              {t("trainingFriends.comments.readsWard", { name: reader, friend: friend.name })}
            </p>
          )}
          <FriendComments
            comments={workout.comments}
            workoutId={workout.id}
            own={false}
            other={other}
            canWrite={workout.canWrite}
            young={person.audience !== "self"}
            timeZone={timeZone}
          />
          {workout.canWrite ? (
            <WriteFriendComment
              workoutId={workout.id}
              friend={friend}
              own={false}
              guardiansRead={guardiansRead}
            />
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
