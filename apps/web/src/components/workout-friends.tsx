// SPDX-License-Identifier: AGPL-3.0-only
// On one's own workout (P3.25 part E): whether friends get it, who has said
// "Heja!", and what each friend and one have written to each other. Nothing
// for those who have not said yes to friends.
import type { Workout } from "@laganda/shared";
import { LinkButton } from "@laganda/ui/links";

import { getMe, getTrainingFriends, getWorkoutFriends } from "../server/data.ts";
import { ActionForm, secondaryButtonClass } from "./action-form.tsx";
import { FriendComments, friendsHref, WriteFriendComment } from "./training-friends.tsx";
import { cardClass, sharingLabels } from "./workout-sharing.tsx";

/** What friends have of the workout; null: friends are not in use for its person. */
export async function workoutFriends(workout: Workout) {
  const me = await getMe();
  // Under 13 (`guardians`) nobody has friends here.
  if (me.trainingFriends !== true || workout.audience === "guardians") return null;
  const [{ sharing }, friends] = await Promise.all([
    getTrainingFriends(workout.personId === me.personId ? null : workout.personId),
    getWorkoutFriends(workout.id),
  ]);
  return sharing ? { ...friends, scope: sharing.scope } : null;
}

export async function WorkoutFriends({
  workout,
  name,
  timeZone,
}: {
  workout: Workout;
  /** The child's, when it is not one's own. */
  name: string;
  timeZone: string;
}) {
  const [{ t, names }, friends] = await Promise.all([sharingLabels(), workoutFriends(workout)]);
  if (!friends) return null;
  const { shown, scope, choice } = friends;
  const other = name ? workout.personId : null;
  const choices = [
    ...(shown
      ? [{ choice: "left_out", label: t("trainingFriends.own.hide") }]
      : [{ choice: "shared", label: t("trainingFriends.own.show") }]),
    // Back to what all workouts have, only where this one has a choice of its own.
    ...(scope === "all" && choice !== "default"
      ? [{ choice: "default", label: t("trainingFriends.own.asRest") }]
      : []),
  ];
  return (
    <section className="space-y-4" aria-labelledby="workout-friends-title">
      <h2 id="workout-friends-title" className="text-xl font-semibold">
        {t("trainingFriends.own.title")}
      </h2>
      <div className={cardClass} data-testid="workout-friends">
        <p className="text-sm" data-testid="workout-friends-shown">
          {friends.clubSession
            ? t("trainingFriends.own.clubSession")
            : name
              ? t(`trainingFriends.own.${shown ? "shownWard" : "notShownWard"}`)
              : t(`trainingFriends.own.${shown ? "shown" : "notShown"}`)}
        </p>
        {!friends.canChange || friends.clubSession ? null : scope === "none" ? (
          <LinkButton href={friendsHref(null)} data-testid="workout-to-friends">
            {t("trainingFriends.own.toAll")}
          </LinkButton>
        ) : (
          <ActionForm action="workout-friends" className="flex flex-wrap gap-3">
            <input type="hidden" name="workoutId" value={workout.id} />
            {choices.map((c) => (
              <button
                key={c.choice}
                type="submit"
                name="choice"
                value={c.choice}
                data-now=""
                className={secondaryButtonClass}
                data-testid={`workout-friends-${c.choice}`}
              >
                {c.label}
              </button>
            ))}
          </ActionForm>
        )}
        {friends.cheers.length > 0 ? (
          <p data-testid="workout-cheers">
            {t("trainingFriends.cheer.from", { names: names(friends.cheers.map((p) => p.name)) })}
          </p>
        ) : null}
      </div>
      {friends.threads.map((thread) => (
        <div key={thread.friend.personId} className="space-y-3" data-testid="friend-thread">
          <h3 className="font-semibold">
            {t("trainingFriends.comments.with", { name: thread.friend.name })}
          </h3>
          {other ? (
            <p className="text-sm text-muted">
              {t("trainingFriends.comments.readsWard", { name, friend: thread.friend.name })}
            </p>
          ) : null}
          <FriendComments
            comments={thread.comments}
            workoutId={workout.id}
            own
            other={other}
            canWrite={friends.canChange}
            young={workout.audience !== "self"}
            timeZone={timeZone}
          />
          {friends.canChange ? (
            <WriteFriendComment
              workoutId={workout.id}
              friend={thread.friend}
              own
              guardiansRead={thread.guardiansRead}
            />
          ) : null}
        </div>
      ))}
    </section>
  );
}
