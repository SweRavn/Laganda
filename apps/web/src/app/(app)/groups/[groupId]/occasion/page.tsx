// SPDX-License-Identifier: AGPL-3.0-only
// The teams in a temporary group and its last day (P3.39 part C, ADR 0101):
// its leaders move the day, ask more teams and take them out; a team's
// leaders can let their team leave. Everybody else sees which teams are in it.
import { localDate, OCCASION_MAX_DAYS } from "@laganda/shared";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import {
  dayText,
  LastDayField,
  OccasionNotices,
  OccasionTeamRow,
  TeamChoice,
} from "../../../../../components/occasion.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getClub, getGroup, getOccasion } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
const DAY_MS = 24 * 60 * 60 * 1000;

export async function generateMetadata() {
  return { title: (await getTranslations())("occasions.groupTitle") };
}

export default async function OccasionPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const [t, group] = await Promise.all([getTranslations("occasions"), getGroup(groupId)]);
  if (group.kind !== "occasion") notFound();
  const [occasion, club] = await Promise.all([getOccasion(group.id), getClub(group.clubId)]);
  if (!occasion) forbidden();
  const manages = occasion.canManage && !occasion.archived;
  const now = Date.now();
  const taken = new Set(
    occasion.groups.filter((g) => g.status === "in" || g.status === "asked").map((g) => g.group.id),
  );
  return (
    <div className="space-y-8" data-testid="occasion-page">
      <div className="space-y-2">
        <PageHeading helpTopic="groups.occasion">{t("groupTitle")}</PageHeading>
        <FormError code={query.error} />
        {query.created ? <Notice>{t("made")}</Notice> : null}
        {query.saved ? <Notice>{t("lastDaySaved")}</Notice> : null}
        {query.added ? <Notice>{t("asked")}</Notice> : null}
        {query.removed ? <Notice>{t("removed")}</Notice> : null}
        {query.withdrawn ? <Notice>{t("takenBack")}</Notice> : null}
        <OccasionNotices occasion={occasion} />
      </div>
      {manages ? (
        <ActionForm
          action="occasion-last-day"
          className="space-y-3"
          testId="occasion-last-day-form"
        >
          <input type="hidden" name="groupId" value={group.id} />
          <LastDayField
            key={occasion.lastDay}
            value={occasion.lastDay}
            min={localDate(new Date(now), club.timeZone)}
            max={localDate(new Date(now + OCCASION_MAX_DAYS * DAY_MS), club.timeZone)}
          />
          <button type="submit" className={secondaryButtonClass} data-testid="occasion-save-day">
            {t("saveLastDay")}
          </button>
        </ActionForm>
      ) : (
        <p>{t("until", { day: await dayText(occasion.lastDay) })}</p>
      )}
      <section aria-labelledby="occasion-teams" className="space-y-2">
        <h2 id="occasion-teams" className="text-lg font-semibold">
          {t("teams")}
        </h2>
        <ul className="divide-y divide-border">
          {occasion.groups.map((entry) => (
            <OccasionTeamRow key={entry.group.id} occasion={occasion} entry={entry} />
          ))}
        </ul>
      </section>
      {manages && !occasion.ended ? (
        <section aria-labelledby="occasion-add" className="space-y-3">
          <h2 id="occasion-add" className="text-lg font-semibold">
            {t("add")}
          </h2>
          <ActionForm
            // Those asked now are not ticked any more.
            key={[...taken].join()}
            action="occasion-add-groups"
            className="space-y-3"
            testId="occasion-add-form"
          >
            <input type="hidden" name="groupId" value={group.id} />
            <TeamChoice clubId={club.id} except={taken}>
              <button type="submit" className={buttonClass} data-testid="occasion-add">
                {t("addButton")}
              </button>
            </TeamChoice>
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
