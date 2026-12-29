// SPDX-License-Identifier: AGPL-3.0-only
// One workout for one team's leaders (P3.25 part D): what they see of it, how
// it looks to them, and then yes. It is about this workout only.
import { BackLink, LinkButton } from "@laganda/ui/links";
import { notFound, redirect } from "next/navigation";

import { ActionForm, buttonClass } from "../../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import {
  HealthQuestion,
  KindFields,
  kindsIn,
  newHealthKinds,
  type Query,
  ReviewHeading,
  ShareLeaders,
  SharePreview,
  sharingLabels,
} from "../../../../../../../components/workout-sharing.tsx";
import {
  getMe,
  getTrainingShares,
  getWorkout,
  getWorkoutSharing,
} from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ workoutId: string; groupId: string }>;
  searchParams: Promise<Query>;
};

export async function generateMetadata() {
  return { title: (await sharingLabels()).t("workoutSharing.workout.title") };
}

export default async function ShareWorkoutPage({ params, searchParams }: Props) {
  const [{ workoutId, groupId }, query, { t, formName, kinds: kindNames }, me] = await Promise.all([
    params,
    searchParams,
    sharingLabels(),
    getMe(),
  ]);
  const [workout, sharing] = await Promise.all([
    getWorkout(workoutId),
    getWorkoutSharing(workoutId),
  ]);
  const mine = workout.personId === me.personId;
  const team = sharing.items.find((i) => i.groupId === groupId);
  if (!team) notFound();
  const home = `/me/training/${workoutId}`;
  if (!sharing.canChoose || !team.open || team.otherClub) redirect(home);
  const leaders = (await getTrainingShares(mine ? null : workout.personId)).items.find(
    (s) => s.groupId === groupId,
  );
  const base = `${home}/sharing/${groupId}`;
  const group = team.groupName;
  const chosen = kindsIn(query);
  const kept = [query.kinds ?? []].flat();
  const address = (kinds: readonly string[], review: boolean) => {
    const next = new URLSearchParams(review ? { step: "review" } : {});
    for (const k of kinds) next.append("kinds", k);
    return `${base}?${next}`;
  };
  const asked = chosen ? newHealthKinds(chosen, [...team.teamKinds, ...(team.kinds ?? [])]) : [];
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={home}>{workout.title ?? formName(workout.form)}</BackLink>
        <PageHeading helpTopic="my-training.sharing">
          {t("workoutSharing.workout.shareTitle", { group })}
        </PageHeading>
        <p className="font-medium">{t(mine ? "workoutSharing.free" : "workoutSharing.freeWard")}</p>
        <p className="text-sm text-muted">{t("workoutSharing.workout.only")}</p>
      </div>
      <FormError code={query.error} />
      {chosen ? (
        <>
          <ReviewHeading>
            <p>{t("workoutSharing.see", { kinds: kindNames(chosen) })}</p>
          </ReviewHeading>
          {leaders ? <ShareLeaders share={leaders} /> : null}
          <SharePreview workoutId={workoutId} kinds={chosen} />
          <ActionForm action="workout-share" className="space-y-4" testId="share-form">
            <input type="hidden" name="workoutId" value={workoutId} />
            <input type="hidden" name="groupId" value={groupId} />
            <input type="hidden" name="choice" value="shared" />
            <input type="hidden" name="teamKinds" value={team.teamKinds.join()} />
            <input type="hidden" name="next" value={home} />
            {chosen.map((k) => (
              <input key={k} type="hidden" name="kinds" value={k} />
            ))}
            <HealthQuestion
              asked={asked}
              group={group}
              without={address(
                chosen.filter((k) => !asked.includes(k)),
                true,
              )}
            />
            <p className="text-sm">{t("workoutSharing.taken")}</p>
            <div className="flex flex-wrap gap-3">
              <button type="submit" className={buttonClass} data-testid="share-give">
                {t("workoutSharing.workout.give")}
              </button>
              <LinkButton href={address(chosen, false)} data-testid="share-change">
                {t("workoutSharing.review.change")}
              </LinkButton>
            </div>
          </ActionForm>
        </>
      ) : (
        <>
          {leaders ? <ShareLeaders share={leaders} /> : null}
          <form method="get" action={base} className="space-y-6" data-testid="share-choose">
            <input type="hidden" name="step" value="review" />
            <KindFields chosen={kept.length > 0 ? kept : (team.kinds ?? team.teamKinds)} />
            <div className="space-y-2">
              <button type="submit" className={buttonClass} data-testid="share-next">
                {t("workoutSharing.choose.next")}
              </button>
              <p className="text-sm text-muted">{t("workoutSharing.choose.nextHint")}</p>
            </div>
          </form>
        </>
      )}
    </div>
  );
}
