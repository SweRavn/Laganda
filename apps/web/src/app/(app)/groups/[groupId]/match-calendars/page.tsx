// SPDX-License-Identifier: AGPL-3.0-only
// "Hämta matcher" (P3.43 part A, ADR 0105), for those who plan the team's
// activities: the links it has, and how to add one. The matches of a pasted
// link are shown from the API's sealed token (`?calendar=`), before anything
// is stored; the link itself never comes back to a page.
import { openerClass } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { FormError, Notice } from "../../../../../components/form-error.tsx";
import {
  AddMatchCalendar,
  MatchCalendarCard,
  MatchCalendarPreviewView,
} from "../../../../../components/match-calendars.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getMatchCalendars, previewMatchCalendar } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("matchCalendar.title") };
}

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

export default async function MatchCalendarsPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t] = await Promise.all([
    params,
    searchParams,
    getTranslations("matchCalendar"),
  ]);
  const token = one(query.calendar);
  const [{ items, timeZone, offered }, preview] = await Promise.all([
    getMatchCalendars(groupId),
    token ? previewMatchCalendar(groupId, token, one(query.team)) : null,
  ]);
  const add = <AddMatchCalendar groupId={groupId} />;
  return (
    <div className="max-w-3xl space-y-6" data-testid="match-calendars-page">
      <div className="space-y-2">
        <PageHeading helpTopic="activities.matches">{t("title")}</PageHeading>
        <p className="text-muted">{t("intro")}</p>
        {query.added ? <Notice>{t("connectedShort")}</Notice> : null}
        {query.updated ? <Notice>{t("checkedNow")}</Notice> : null}
        {query.removed ? <Notice>{t("removed")}</Notice> : null}
        <FormError code={query.error ?? (preview && !preview.ok ? preview.code : undefined)} />
      </div>
      {preview?.ok ? (
        <MatchCalendarPreviewView groupId={groupId} preview={preview.value} />
      ) : (
        <>
          {items.map((c) => (
            <MatchCalendarCard key={c.id} calendar={c} timeZone={timeZone} />
          ))}
          {offered === false ? (
            <p data-testid="match-calendar-not-offered">{t("notOffered")}</p>
          ) : items.length === 0 ? (
            add
          ) : (
            <details open={preview !== null} data-testid="match-calendar-another">
              <summary className={openerClass}>{t("another")}</summary>
              <div className="mt-3 space-y-3">
                <p className="text-sm text-muted">{t("anotherHint")}</p>
                {add}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}
