// SPDX-License-Identifier: AGPL-3.0-only
// Tips from the team's leaders (P3.25 part D): what has been sent, and taking
// one back. How many have done it is said only when they are many enough, and
// never who.
import { isUuid } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { foldClass, LinkButton } from "@laganda/ui/links";

import { ActionForm, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { tipFacts } from "../../../../../components/training-tips.tsx";
import { cardClass, sharingLabels } from "../../../../../components/workout-sharing.tsx";
import { getTrainingTips } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await sharingLabels()).t("workoutSharing.tips.title") };
}

export default async function TrainingTipsPage({ params, searchParams }: Props) {
  const [{ groupId }, query, { t, day, names }] = await Promise.all([
    params,
    searchParams,
    sharingLabels(),
  ]);
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const page = await getTrainingTips(groupId, cursor);
  const facts = await Promise.all(page.items.map((tip) => tipFacts(tip)));
  const base = `/groups/${groupId}/training-tips`;
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="my-training.send-tips">
          {t("workoutSharing.tips.title")}
        </PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("workoutSharing.tips.intro")}</p>
      </div>
      {query.added ? <Notice>{t("workoutSharing.tips.sent")}</Notice> : null}
      {query.removed ? <Notice>{t("workoutSharing.tips.removed")}</Notice> : null}
      <FormError code={query.error} />
      {page.open ? (
        <LinkButton look="primary" href={`${base}/new`} data-testid="tip-new">
          {t("workoutSharing.tips.write")}
        </LinkButton>
      ) : (
        <p data-testid="tips-club-off">{t("workoutSharing.leader.clubOff")}</p>
      )}
      <section className="space-y-3" aria-labelledby="sent-tips">
        <h2 id="sent-tips" className="text-xl font-semibold">
          {t("workoutSharing.tips.sentTitle")}
        </h2>
        {page.items.length === 0 ? (
          <p className="text-muted" data-testid="tips-none">
            {t("workoutSharing.tips.none")}
          </p>
        ) : (
          <ul className="space-y-4">
            {page.items.map((tip, i) => (
              <li key={tip.id} className={cardClass} data-testid="sent-tip">
                <div>
                  <h3 className="font-semibold">{tip.title}</h3>
                  <p className="text-sm text-muted">{facts[i]!.join(" · ")}</p>
                </div>
                {tip.text ? (
                  <p className="max-w-prose whitespace-pre-wrap break-words text-sm">{tip.text}</p>
                ) : null}
                <ul className="text-sm text-muted">
                  <li>
                    {tip.everyone
                      ? t("workoutSharing.tips.toEveryone")
                      : [
                          t("workoutSharing.tips.toSome"),
                          ...(tip.people.length > 0
                            ? [names(tip.people.map((p) => personLabel(p)))]
                            : []),
                        ].join(": ")}
                  </li>
                  <li>{t("workoutSharing.tips.fromDay", { date: day(tip.fromDay) })}</li>
                  <li>{t("workoutSharing.tips.shownUntil", { date: day(tip.untilDay) })}</li>
                  {tip.author ? (
                    <li>{t("workoutSharing.tips.by", { name: personLabel(tip.author) })}</li>
                  ) : null}
                </ul>
                {tip.done === null ? null : (
                  <p className="text-sm" data-testid="tip-done">
                    {t("workoutSharing.tips.done", { count: tip.done })}
                  </p>
                )}
                <details>
                  <summary className={foldClass} data-testid="tip-remove-open">
                    {t("workoutSharing.tips.remove")}
                  </summary>
                  <ActionForm action="training-tip-remove" back={base} className="mt-3 space-y-3">
                    <input type="hidden" name="groupId" value={groupId} />
                    <input type="hidden" name="tipId" value={tip.id} />
                    <p className="text-sm">{t("workoutSharing.tips.removeText")}</p>
                    <button type="submit" className={secondaryButtonClass} data-testid="tip-remove">
                      {t("workoutSharing.tips.remove")}
                    </button>
                  </ActionForm>
                </details>
              </li>
            ))}
          </ul>
        )}
        {page.nextCursor ? (
          <LinkButton href={`${base}?cursor=${page.nextCursor}`}>
            {t("workoutSharing.leader.more")}
          </LinkButton>
        ) : null}
      </section>
    </div>
  );
}
