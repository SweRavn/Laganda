// SPDX-License-Identifier: AGPL-3.0-only
// A new match, meeting or other single activity of a group (P1.4); with
// other groups ticked, a joint activity (the API checks that the viewer
// manages each). It starts with the kind the group added last, else its
// profile's first (P3.33, P3.35). A section's activity says whom it is for (ADR 0101); what is rarely changed is under "More choices". Works without
// client JavaScript.
import { groupTexts } from "@laganda/i18n";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../../components/action-form.tsx";
import { ActivityFields } from "../../../../../../components/activity-fields.tsx";
import { weekRange } from "../../../../../../components/agenda.tsx";
import { CallUpList, callUpPeople } from "../../../../../../components/call-up-list.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { OccasionNotices } from "../../../../../../components/occasion.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { SectionReach } from "../../../../../../components/section-reach.tsx";
import { activityValuesOfDraft } from "../../../../../../server/activity-draft.ts";
import {
  formDraft,
  getActivityDefaults,
  getClub,
  getClubGroups,
  getGroup,
  getGroupCalendar,
  getGroupMembers,
  getLocations,
  getOccasion,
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
  return { title: t(groupTexts(group.profile).newOne) };
}

export default async function NewActivityPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const { from, to } = weekRange(0, 1);
  const [t, group, calendar] = await Promise.all([
    getTranslations(),
    getGroup(groupId),
    getGroupCalendar(groupId, from, to),
  ]);
  if (!calendar.canManage) forbidden();
  const section = group.kind === "section";
  // For all the teams in it; who is left out is chosen in the call-up afterwards (ADR 0101).
  const temporary = group.kind === "occasion";
  const occasion = temporary ? await getOccasion(group.id) : null;
  const [club, groups, locations, members, defaults, draft] = await Promise.all([
    getClub(group.clubId),
    getClubGroups(group.clubId),
    getLocations(group.clubId),
    section || temporary ? null : getGroupMembers(group.id, 200),
    getActivityDefaults(group.id),
    formDraft("create-activity", query),
  ]);
  const joint = new Set(draft?.get("otherGroupId") ?? []);
  const others = groups.filter((g) => g.id !== group.id && !g.archived && g.kind !== "occasion");

  return (
    <div className="space-y-6">
      <PageHeading helpTopic="activities.create">{t(groupTexts(group.profile).newOne)}</PageHeading>
      <FormError code={query.error} />
      {occasion ? <OccasionNotices occasion={occasion} link /> : null}
      <ActionForm action="create-activity" guard className="space-y-4" testId="new-activity-form">
        <input type="hidden" name="groupId" value={group.id} />
        <ActivityFields
          action="create-activity"
          clubId={club.id}
          timeZone={club.timeZone}
          locations={locations}
          addPlaceHref={`/clubs/${club.id}/locations#new-location`}
          profile={group.profile}
          values={
            draft
              ? activityValuesOfDraft(draft)
              : { kind: defaults.kind, profileKind: defaults.profileKind }
          }
          more={query.findrows !== undefined}
        >
          {section || temporary ? null : (
            <CallUpList
              {...callUpPeople(members?.items ?? [])}
              count={groupTexts(group.profile).calledUp}
              draft={draft}
              searchIn={group.id}
            />
          )}
          {others.length > 0 && !section && !temporary ? (
            <fieldset className="space-y-1">
              <legend className="text-sm">{t("activities.jointGroups")}</legend>
              <p className="text-xs text-muted">{t("activities.jointHint")}</p>
              <div className="grid gap-1 sm:grid-cols-3">
                {others.map((g) => (
                  <label key={g.id} className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="otherGroupId"
                      value={g.id}
                      defaultChecked={joint.has(g.id)}
                    />
                    {g.name}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
        </ActivityFields>
        {section ? <SectionReach group={group} draft={draft} /> : null}
        {temporary ? <p className="text-sm text-muted">{t("sectionActivity.callUp")}</p> : null}
        <button type="submit" className={buttonClass} data-testid="activity-create">
          {t("activities.create")}
        </button>
      </ActionForm>
    </div>
  );
}
