// SPDX-License-Identifier: AGPL-3.0-only
// Sharing with one team's leaders, in two steps (P3.25 part D): which workouts
// and what of them, then who reads it, how a leader sees it and the text one
// agrees to. Nothing is saved before the last button, with or without scripts.
import { localDate, TRAINING_SHARE_TEXT_VERSION, zonedTime } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { BackLink, LinkButton } from "@laganda/ui/links";
import { notFound, redirect } from "next/navigation";

import { ActionForm, buttonClass } from "../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  HealthQuestion,
  KindFields,
  kindsIn,
  newHealthKinds,
  type Query,
  ReviewHeading,
  ShareLeaders,
  SharePreview,
  sharingHref,
  sharingLabels,
} from "../../../../../../components/workout-sharing.tsx";
import { resolveTimeZone } from "../../../../../../server/context.ts";
import { getMyTraining, getTrainingShares } from "../../../../../../server/data.ts";
import { keepsTraining } from "../../../../../../server/training-person.ts";

type Props = { params: Promise<{ groupId: string }>; searchParams: Promise<Query> };

const DAY_MS = 86_400_000;
const EXAMPLE_DAYS = 31;

export async function generateMetadata() {
  return { title: (await sharingLabels()).t("workoutSharing.title") };
}

export default async function ShareWithTeamPage({ params, searchParams }: Props) {
  const [{ groupId }, query, { t, locale, kinds: kindNames }, timeZone] = await Promise.all([
    params,
    searchParams,
    sharingLabels(),
    resolveTimeZone(),
  ]);
  const { person } = await keepsTraining(query.person);
  const other = person.self ? null : person.person.id;
  const shares = await getTrainingShares(other);
  const share = shares.items.find((s) => s.groupId === groupId);
  if (!share) notFound();
  const home = sharingHref(other);
  if (!shares.canChoose || !share.open) redirect(home);
  const group = share.groupName;
  const shared = share.scope !== "none";
  const chosen = kindsIn(query);
  const scope = query.scope === "all" || query.scope === "chosen" ? query.scope : null;
  const older = query.older === "1" && scope === "all";
  const base = sharingHref(null, groupId);
  const address = (kinds: readonly string[], step: "review" | null) => {
    const next = new URLSearchParams();
    if (other) next.set("person", other);
    if (step) next.set("step", step);
    if (scope) next.set("scope", scope);
    if (older) next.set("older", "1");
    for (const k of kinds) next.append("kinds", k);
    return `${base}?${next}`;
  };
  const heading = (
    <div className="space-y-2">
      <BackLink href={home}>{t("workoutSharing.title")}</BackLink>
      <PageHeading helpTopic="my-training.sharing">
        {t("workoutSharing.choose.title", { group })}
      </PageHeading>
      <p className="font-medium" data-testid="sharing-free">
        {t(person.self ? "workoutSharing.free" : "workoutSharing.freeWard")}
      </p>
    </div>
  );

  if (chosen && scope) {
    const now = new Date();
    const { workouts } = await getMyTraining(
      new Date(now.getTime() - EXAMPLE_DAYS * DAY_MS).toISOString(),
      zonedTime(
        localDate(new Date(now.getTime() + DAY_MS), timeZone),
        "00:00",
        timeZone,
      )!.toISOString(),
      other,
    );
    // The latest of one's own: a club's session may be another club's.
    const example = workouts
      .filter((w) => !w.activityId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    const asked = newHealthKinds(chosen, share.kinds);
    const since =
      share.scope === "all" && share.since
        ? formatDateTime(share.since, { locale, timeZone, dateStyle: "medium" })
        : null;
    return (
      <div className="max-w-2xl space-y-6" data-testid="share-review">
        {heading}
        <FormError code={query.error} />
        <ReviewHeading>
          <p data-testid="share-review-scope">
            {scope === "chosen"
              ? t("workoutSharing.review.scope.chosen", { group })
              : older
                ? t("workoutSharing.review.scope.allOlder", { group })
                : since
                  ? t("workoutSharing.review.scope.allSince", { group, date: since })
                  : t("workoutSharing.review.scope.all", { group })}
          </p>
          <p>{t("workoutSharing.see", { kinds: kindNames(chosen) })}</p>
        </ReviewHeading>
        <ShareLeaders share={share} />
        <SharePreview workoutId={example?.id ?? null} kinds={chosen} example />
        <ActionForm action="team-sharing" className="space-y-4" testId="share-form">
          <input type="hidden" name="groupId" value={groupId} />
          <input type="hidden" name="personId" value={person.person.id} />
          <input type="hidden" name="scope" value={scope} />
          <input type="hidden" name="textVersion" value={TRAINING_SHARE_TEXT_VERSION} />
          <input type="hidden" name="next" value={home} />
          {older ? <input type="hidden" name="older" value="1" /> : null}
          {chosen.map((k) => (
            <input key={k} type="hidden" name="kinds" value={k} />
          ))}
          <HealthQuestion
            asked={asked}
            group={group}
            without={address(
              chosen.filter((k) => !asked.includes(k)),
              "review",
            )}
          />
          <p
            className="rounded-md border border-border bg-bg p-3 text-sm"
            data-testid="share-consent"
          >
            {t(`consentTexts.training_share.v${TRAINING_SHARE_TEXT_VERSION}`)}
          </p>
          <p className="text-sm">{t("workoutSharing.taken")}</p>
          <div className="flex flex-wrap gap-3">
            <button type="submit" className={buttonClass} data-testid="share-give">
              {t("workoutSharing.review.give", { group })}
            </button>
            <LinkButton href={address(chosen, null)} data-testid="share-change">
              {t("workoutSharing.review.change")}
            </LinkButton>
          </div>
        </ActionForm>
      </div>
    );
  }

  const kept = [query.kinds ?? []].flat();
  const now = scope ?? (shared ? share.scope : null);
  return (
    <div className="max-w-2xl space-y-6">
      {heading}
      <FormError code={query.error} />
      <ShareLeaders share={share} />
      <form method="get" action={base} className="space-y-6" data-testid="share-choose">
        {other ? <input type="hidden" name="person" value={other} /> : null}
        <input type="hidden" name="step" value="review" />
        <fieldset className="space-y-3">
          <legend className="text-lg font-semibold">{t("workoutSharing.choose.scope")}</legend>
          {(["chosen", "all"] as const).map((s) => (
            <label key={s} className="flex items-start gap-3">
              <input
                type="radio"
                name="scope"
                value={s}
                required
                defaultChecked={now === s}
                className="mt-1 size-5 shrink-0"
                data-testid={`share-scope-${s}`}
              />
              <span>
                {t(`workoutSharing.scopes.${s}`)}
                <span className="block text-sm text-muted">
                  {t(`workoutSharing.scopeHints.${s}`)}
                </span>
              </span>
            </label>
          ))}
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              name="older"
              value="1"
              defaultChecked={older || (!scope && share.scope === "all" && !share.since)}
              className="mt-1 size-5 shrink-0"
              data-testid="share-older"
            />
            <span>
              {t("workoutSharing.older.label")}
              <span className="block text-sm text-muted">{t("workoutSharing.older.hint")}</span>
            </span>
          </label>
        </fieldset>
        <KindFields chosen={kept.length > 0 ? kept : shared ? share.kinds : null} />
        <div className="space-y-2">
          <button type="submit" className={buttonClass} data-testid="share-next">
            {t("workoutSharing.choose.next")}
          </button>
          <p className="text-sm text-muted">{t("workoutSharing.choose.nextHint")}</p>
        </div>
      </form>
    </div>
  );
}
