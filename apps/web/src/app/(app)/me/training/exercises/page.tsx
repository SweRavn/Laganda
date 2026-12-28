// SPDX-License-Identifier: AGPL-3.0-only
// The exercises one has done at the gym (P3.25 part C), the latest first, with
// what one did last time.
import { isUuid } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { BackLink, RowLink } from "@laganda/ui/links";

import { exercisesHref, setLabels } from "../../../../../components/exercises.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { resolveTimeZone } from "../../../../../server/context.ts";
import { getMe, getMyExercises, getMyWards } from "../../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await setLabels()).t("myTraining.exercises.mine") };
}

export default async function ExercisesPage({ searchParams }: Props) {
  const [{ person }, { t, locale, sets }, timeZone, me] = await Promise.all([
    searchParams,
    setLabels(),
    resolveTimeZone(),
    getMe(),
  ]);
  const { personId, items } = await getMyExercises(
    typeof person === "string" && isUuid(person) ? person : null,
  );
  const other = personId === me.personId ? null : personId;
  const ward = other ? (await getMyWards()).wards.find((w) => w.person.id === other)?.person : null;
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href={`/me/training${other ? `?person=${other}` : ""}`}>
          {t("myTraining.title")}
        </BackLink>
        <PageHeading helpTopic="my-training.gym">{t("myTraining.exercises.mine")}</PageHeading>
        {ward ? <p className="text-sm text-muted">{personLabel(ward)}</p> : null}
      </div>
      {items.length === 0 ? (
        <p className="text-muted" data-testid="exercises-empty">
          {t("myTraining.exercises.empty")}
        </p>
      ) : (
        <ul className="space-y-3" data-testid="exercises">
          {items.map((e) => (
            <li key={e.id} className="break-words">
              <RowLink href={exercisesHref(other, e.id)}>{e.name}</RowLink>
              <span className="block text-sm text-muted">
                {t("myTraining.exercises.last", {
                  day: formatDateTime(e.last.startedAt, { locale, timeZone, dateStyle: "medium" }),
                  sets: sets(e.last.sets),
                })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
