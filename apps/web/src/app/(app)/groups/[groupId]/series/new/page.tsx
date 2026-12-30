// SPDX-License-Identifier: AGPL-3.0-only
// A new weekly series of trainings (P1.4). First a preview (a GET form: the
// sessions it would have, with skipped dates and public holidays), then the
// same fields, prefilled, create it. Works without client JavaScript.
import { groupTexts } from "@laganda/i18n";
import { firstKind } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { weekRange } from "../../../../../../components/agenda.tsx";
import { CallUpList, callUpPeople } from "../../../../../../components/call-up-list.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { OccasionNotices } from "../../../../../../components/occasion.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { SectionReach } from "../../../../../../components/section-reach.tsx";
import {
  SeriesFields,
  seriesValuesFromQuery,
} from "../../../../../../components/series-fields.tsx";
import { queryOfDraft } from "../../../../../../server/activity-draft.ts";
import {
  formDraft,
  getClub,
  getGroup,
  getGroupCalendar,
  getGroupMembers,
  getLocations,
  getOccasion,
  previewSeries,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">) {
  const [t, group] = await Promise.all([
    getTranslations(),
    params.then((p) => getGroup(p.groupId)),
  ]);
  return { title: t(groupTexts(group.profile).newSeries) };
}

export default async function NewSeriesPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const { from, to } = weekRange(0, 1);
  const [t, locale, group, calendar] = await Promise.all([
    getTranslations(),
    getLocale(),
    getGroup(groupId),
    getGroupCalendar(groupId, from, to),
  ]);
  if (!calendar.canManage) forbidden();
  const section = group.kind === "section";
  // It ends with the temporary group, and is for all the teams in it (ADR 0101).
  const temporary = group.kind === "occasion";
  const occasion = temporary ? await getOccasion(group.id) : null;
  const lastDay = temporary ? (group.lastDay ?? undefined) : undefined;
  const [club, locations, members, draft] = await Promise.all([
    getClub(group.clubId),
    getLocations(group.clubId),
    section || temporary ? null : getGroupMembers(group.id, 200),
    formDraft("create-series", query),
  ]);
  const texts = groupTexts(group.profile);
  const first = firstKind(group.profile);
  const values = {
    kindChoice: first.profileKind ? `profile.${first.profileKind}` : first.kind,
    // What was typed after the preview, when the form came back.
    ...seriesValuesFromQuery(draft ? { ...queryOfDraft(draft), preview: "1" } : query),
  };
  const asked = query.preview !== undefined;
  const preview =
    asked && values.valid && values.startsOn && values.endsOn !== undefined
      ? await previewSeries(group.id, {
          ...(values.rule ? { rule: values.rule } : {}),
          slots: values.slots,
          startsOn: values.startsOn,
          endsOn: values.endsOn === "" ? null : values.endsOn,
          skipDates: [...(values.skipDates ?? [])],
          skipPublicHolidays: values.skipPublicHolidays ?? true,
        })
      : asked
        ? { error: "invalid_input" }
        : null;
  const when = (iso: string) =>
    formatDateTime(iso, { locale, timeZone: club.timeZone, dateStyle: "full", timeStyle: "short" });
  const day = (date: string) =>
    formatDateTime(`${date}T12:00:00Z`, { locale, timeZone: "UTC", dateStyle: "full" });

  return (
    <div className="space-y-6">
      <PageHeading helpTopic="activities.series">{t(texts.newSeries)}</PageHeading>
      <p>{t(texts.seriesIntro)}</p>
      <FormError code={preview && "error" in preview ? preview.error : query.error} />
      {occasion ? <OccasionNotices occasion={occasion} link /> : null}

      {preview && !("error" in preview) ? (
        <>
          <section aria-labelledby="series-preview" className="space-y-2">
            <h2 id="series-preview" className="text-lg font-semibold">
              {t("series.preview", { count: preview.sessions.length })}
            </h2>
            <ul
              className="max-h-72 overflow-y-auto rounded-lg border border-border text-sm"
              data-testid="series-preview"
            >
              {preview.sessions.map((s) => (
                <li key={s.date} className="border-b border-border px-3 py-1 last:border-0">
                  {when(s.startsAt)}
                </li>
              ))}
            </ul>
            {preview.skipped.length > 0 ? (
              <p className="text-sm text-muted" data-testid="series-skipped">
                {t("series.skipped")}{" "}
                {preview.skipped
                  .map((s) => (s.holiday ? `${day(s.date)} (${t("series.holiday")})` : day(s.date)))
                  .join("; ")}
              </p>
            ) : null}
          </section>
          <ActionForm action="create-series" guard className="space-y-4" testId="new-series-form">
            <input type="hidden" name="groupId" value={group.id} />
            <SeriesFields
              clubId={club.id}
              timeZone={club.timeZone}
              locations={locations}
              values={values}
              profile={group.profile}
              lastDay={lastDay}
            />
            {section ? (
              <SectionReach group={group} draft={draft} />
            ) : temporary ? (
              <p className="text-sm text-muted">{t("sectionActivity.callUp")}</p>
            ) : (
              <CallUpList
                {...callUpPeople(members?.items ?? [])}
                hint="callUp.seriesHint"
                count={texts.calledUp}
                draft={draft}
                searchIn={group.id}
              />
            )}
            <button type="submit" className={buttonClass} data-testid="series-create">
              {t("series.create", { count: preview.sessions.length })}
            </button>
          </ActionForm>
        </>
      ) : (
        <form method="get" className="space-y-4" data-testid="series-preview-form">
          <input type="hidden" name="preview" value="1" />
          <SeriesFields
            clubId={club.id}
            timeZone={club.timeZone}
            locations={locations}
            values={values}
            profile={group.profile}
            lastDay={lastDay}
          />
          <button
            type="submit"
            className={secondaryButtonClass}
            data-testid="series-preview-button"
          >
            {t("series.previewButton")}
          </button>
        </form>
      )}
    </div>
  );
}
