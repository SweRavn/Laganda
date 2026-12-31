// SPDX-License-Identifier: AGPL-3.0-only
// On a workout's page: who sees it, in plain words, what each team's leaders
// get of it and how to change that, and what was written about it (P3.25 part
// D). For one who shares with no team there is only the sentence.
import type { Workout } from "@laganda/shared";
import { LinkButton } from "@laganda/ui/links";

import { getWorkoutComments, getWorkoutSharing } from "../server/data.ts";
import { ActionForm, secondaryButtonClass } from "./action-form.tsx";
import { workoutFriends } from "./workout-friends.tsx";
import {
  cardClass,
  sharingHref,
  sharingLabels,
  WorkoutCommentList,
  WriteWorkoutComment,
} from "./workout-sharing.tsx";

/** `name`: the child's, when it is not one's own. */
export async function WorkoutAudience({ workout, name }: { workout: Workout; name: string }) {
  const [{ t, kinds, names }, sharing, friends] = await Promise.all([
    sharingLabels(),
    getWorkoutSharing(workout.id),
    workoutFriends(workout),
  ]);
  const { items, canChoose } = sharing;
  const seen = items.filter((i) => i.open && i.kinds);
  const groups = names(seen.map((i) => i.groupName));
  const audience =
    workout.audience === "self" || workout.audience === "guardians"
      ? workout.audience
      : "guardiansLimited";
  return (
    <section className="space-y-3" aria-labelledby="workout-audience-title">
      <h2 id="workout-audience-title" className="text-xl font-semibold">
        {t("workoutSharing.workout.title")}
      </h2>
      <p className="text-sm" data-testid="workout-audience">
        {friends?.shown
          ? [
              t(
                `trainingFriends.audience.${name ? "ward" : audience === "self" ? "self" : "guardians"}`,
                { teams: seen.length > 0 ? "some" : "none", groups, name },
              ),
              ...(!name && audience === "guardiansLimited"
                ? [t("trainingFriends.audience.limited")]
                : []),
            ].join(" ")
          : seen.length > 0
            ? t(`workoutSharing.audience.${name ? "ward" : audience}`, { groups, name })
            : name
              ? t("myTraining.audience.ward", { name })
              : t(`myTraining.audience.${audience}`)}
      </p>
      {items.map((team) => {
        const ids = (
          <>
            <input type="hidden" name="workoutId" value={workout.id} />
            <input type="hidden" name="groupId" value={team.groupId} />
          </>
        );
        const change = `/me/training/${workout.id}/sharing/${team.groupId}`;
        // Back to the team's choice only where that is another than what is so now.
        const own = team.choice !== "team" && team.scope === "all";
        return (
          <div key={team.groupId} className={cardClass} data-testid="workout-team">
            <h3 className="font-semibold">{team.groupName}</h3>
            <p className="text-sm" data-testid="workout-team-sees">
              {!team.open
                ? t("workoutSharing.clubOff")
                : team.otherClub
                  ? t("workoutSharing.workout.otherClub")
                  : team.kinds
                    ? t("workoutSharing.see", { kinds: kinds(team.kinds) })
                    : t("workoutSharing.workout.notShown")}
            </p>
            {canChoose && team.open && !team.otherClub ? (
              <div className="flex flex-wrap gap-3">
                <LinkButton href={change} data-testid="workout-share-choose">
                  {t(team.kinds ? "workoutSharing.workout.change" : "workoutSharing.workout.show")}
                </LinkButton>
                {team.kinds ? (
                  <ActionForm action="workout-share">
                    {ids}
                    <button
                      type="submit"
                      name="choice"
                      value="left_out"
                      data-now=""
                      className={secondaryButtonClass}
                      data-testid="workout-share-hide"
                    >
                      {t("workoutSharing.workout.hide")}
                    </button>
                  </ActionForm>
                ) : null}
                {own ? (
                  <ActionForm action="workout-share">
                    {ids}
                    <button
                      type="submit"
                      name="choice"
                      value="team"
                      data-now=""
                      className={secondaryButtonClass}
                      data-testid="workout-share-as-team"
                    >
                      {t("workoutSharing.workout.asTeam")}
                    </button>
                  </ActionForm>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
      {items.length > 0 && canChoose ? (
        <LinkButton
          look="quiet"
          href={sharingHref(name ? workout.personId : null)}
          data-testid="workout-to-sharing"
        >
          {t("workoutSharing.workout.toAll")}
        </LinkButton>
      ) : null}
    </section>
  );
}

/** The comments, by team; a guardian of an older child reads what adults wrote. */
export async function WorkoutComments({
  workout,
  name,
  timeZone,
}: {
  workout: Workout;
  name: string;
  timeZone: string;
}) {
  const [{ t }, { teams, canWrite }] = await Promise.all([
    sharingLabels(),
    getWorkoutComments(workout.id),
  ]);
  // A team that no longer gets the workout is here only with what was written.
  const shown = teams.filter((team) => team.comments.length > 0 || (team.shown && canWrite));
  if (shown.length === 0) return null;
  return (
    <section className="space-y-4" aria-labelledby="workout-comments-title">
      <h2 id="workout-comments-title" className="text-xl font-semibold">
        {t("workoutSharing.comments.title")}
      </h2>
      {canWrite || !name ? null : (
        <p className="text-sm text-muted">{t("workoutSharing.comments.adultsOnly", { name })}</p>
      )}
      {shown.map((team) => (
        <div key={team.groupId} className="space-y-3" data-testid="workout-comments-team">
          <h3 className="font-semibold">
            {t("workoutSharing.comments.with", { group: team.groupName })}
          </h3>
          {team.shown ? null : (
            <p className="text-sm text-muted">
              {t("workoutSharing.comments.ended", { group: team.groupName })}
            </p>
          )}
          <WorkoutCommentList
            comments={team.comments}
            workoutId={workout.id}
            groupId={team.groupId}
            as="person"
            canRemove={canWrite}
            timeZone={timeZone}
          />
          {canWrite && team.shown ? (
            <WriteWorkoutComment
              workoutId={workout.id}
              groupId={team.groupId}
              as="person"
              label={t("workoutSharing.comments.writeTo", { group: team.groupName })}
              reads={t("workoutSharing.comments.personReads", { group: team.groupName })}
            />
          ) : null}
        </div>
      ))}
    </section>
  );
}
