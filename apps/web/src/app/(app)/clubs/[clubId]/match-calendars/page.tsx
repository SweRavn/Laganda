// SPDX-License-Identifier: AGPL-3.0-only
// The club's teams that fetch their matches from a calendar link (P3.43): for
// those who run the club, whether each can be read. A link is taken away on
// the team's own page.
import { formatDateTime } from "@laganda/ui";
import { LinkButton, LinkRows } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getClub, getClubMatchCalendars } from "../../../../../server/data.ts";
import { idParam } from "../../../../../server/return-to.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("matchCalendar.club.title") };
}

export default async function ClubMatchCalendarsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations("matchCalendar.club"),
    getLocale(),
  ]);
  const [club, { items, nextCursor }] = await Promise.all([
    getClub(clubId),
    getClubMatchCalendars(clubId, idParam(query.cursor)),
  ]);
  const when = (iso: string) =>
    formatDateTime(iso, {
      locale,
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: club.timeZone,
    });
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="activities.matches">{t("title")}</PageHeading>
        <p className="text-muted">{t("intro")}</p>
      </div>
      {items.length === 0 ? (
        <p>{t("none")}</p>
      ) : (
        <LinkRows
          testId="club-match-calendars"
          items={items.map((c) => ({
            key: c.id,
            href: `/groups/${c.groupId}/match-calendars`,
            label: c.groupName,
            hint: (
              <>
                {t("coming", { count: c.coming, name: c.name })}
                {c.failingSince ? (
                  <span className="block font-medium text-fg">
                    {t("failing", { when: when(c.failingSince) })}
                  </span>
                ) : null}
              </>
            ),
          }))}
        />
      )}
      {nextCursor ? (
        <LinkButton href={`/clubs/${clubId}/match-calendars?cursor=${nextCursor}`}>
          {t("more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
