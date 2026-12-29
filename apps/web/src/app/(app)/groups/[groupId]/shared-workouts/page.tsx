// SPDX-License-Identifier: AGPL-3.0-only
// Workouts that somebody has chosen to show to the team's leaders (P3.25 part
// D), for those leaders only. Newest first and nothing more: no sums, no
// order between people, no file, and never a word about who does not share.
import { isUuid } from "@laganda/shared";
import { personLabel, PersonName } from "@laganda/ui";
import { LinkButton } from "@laganda/ui/links";

import { PageHeading } from "../../../../../components/page-heading.tsx";
import { sharedTitle, sharingLabels } from "../../../../../components/workout-sharing.tsx";
import { getSharedWorkouts } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await sharingLabels()).t("workoutSharing.leader.title") };
}

const uuid = (value: string | string[] | undefined) =>
  typeof value === "string" && isUuid(value) ? value : null;

export default async function SharedWorkoutsPage({ params, searchParams }: Props) {
  const [{ groupId }, query, { t, rowFacts }] = await Promise.all([
    params,
    searchParams,
    sharingLabels(),
  ]);
  const personId = uuid(query.person);
  const page = await getSharedWorkouts(groupId, { personId, cursor: uuid(query.cursor) });
  const base = `/groups/${groupId}/shared-workouts`;
  const rows = await Promise.all(
    page.items.map(async (w) => ({ w, title: await sharedTitle(w), facts: rowFacts(w) })),
  );
  const first = page.items[0]?.person;
  const more = new URLSearchParams({
    ...(personId ? { person: personId } : {}),
    ...(page.nextCursor ? { cursor: page.nextCursor } : {}),
  });
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="my-training.shared">{t("workoutSharing.leader.title")}</PageHeading>
        <p className="font-medium" data-testid="shared-rule">
          {t("workoutSharing.leader.rule")}
        </p>
        <p className="text-sm text-muted">{t("workoutSharing.leader.keep")}</p>
      </div>
      {!page.open ? (
        <p data-testid="shared-club-off">{t("workoutSharing.leader.clubOff")}</p>
      ) : (
        <>
          {personId ? (
            <div className="flex flex-wrap items-center gap-3" data-testid="shared-only">
              <p>
                {first
                  ? t("workoutSharing.leader.onlyOne", { name: personLabel(first) })
                  : t("workoutSharing.leader.onlyPerson")}
              </p>
              <LinkButton href={base}>{t("workoutSharing.leader.everyone")}</LinkButton>
            </div>
          ) : null}
          {rows.length > 0 ? (
            <ul className="divide-y divide-border" data-testid="shared-workouts">
              {rows.map(({ w, title, facts }) => (
                <li key={w.id} className="py-2" data-testid="shared-workout-row">
                  <PersonName
                    person={w.person}
                    href={`${base}/${w.id}`}
                    protectedLabel={t("protected.tooltip")}
                  />
                  <span className="block text-sm text-muted">
                    {[title.day, title.form, ...facts].join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          ) : page.nextCursor ? null : (
            <p className="text-muted" data-testid="shared-empty">
              {t("workoutSharing.leader.empty")}
            </p>
          )}
          {page.nextCursor ? (
            <LinkButton href={`${base}?${more}`} data-testid="shared-more">
              {t("workoutSharing.leader.more")}
            </LinkButton>
          ) : null}
        </>
      )}
    </div>
  );
}
