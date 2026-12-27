// SPDX-License-Identifier: AGPL-3.0-only
// The activity profile's details about the group's members (P3.23): one form
// per member, for those who manage the members.
import { profileChoiceName, profileFieldName } from "@laganda/i18n";
import { assignmentField } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { DetailFields } from "../../../../../components/activity-profiles.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../components/tap-choice.tsx";
import { getGroup, getGroupMembers } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">) {
  const [t, group] = await Promise.all([
    getTranslations(),
    params.then((p) => getGroup(p.groupId)),
  ]);
  const assignment = assignmentField(group.profile);
  return {
    title: assignment ? profileFieldName(t, assignment) : t("profiles.memberDetails.title"),
  };
}

export default async function MemberDetailsPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const [group, roster] = await Promise.all([getGroup(groupId), getGroupMembers(groupId, 200)]);
  if (!group.canManageMembers || group.archived || !roster) forbidden();
  const protectedLabel = t("protected.tooltip");
  const assignment = assignmentField(group.profile);
  const others = (group.profile?.fields ?? []).filter((f) => f.on === "member" && f !== assignment);
  return (
    <div className="space-y-6" data-testid="member-details">
      {assignment ? (
        <>
          <PageHeading helpTopic="groups.assignment">{profileFieldName(t, assignment)}</PageHeading>
          <p className="max-w-prose text-sm text-muted">
            {t("profiles.memberDetails.assignmentHint")}
          </p>
        </>
      ) : (
        <PageHeading helpTopic="groups.members">{t("profiles.memberDetails.title")}</PageHeading>
      )}
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("profiles.memberDetails.saved")}</Notice> : null}
      <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
        {roster.items.map((entry) => {
          // The membership that takes part, if there is one: the details are kept there.
          const membership =
            entry.memberships?.find((m) => m.function === "member") ?? entry.memberships?.[0];
          return membership ? (
            <li key={entry.person.id} className="space-y-2 p-3" data-testid="member-details-row">
              <PersonName avatar="xs" person={entry.person} protectedLabel={protectedLabel} />
              {assignment ? (
                <ActionForm action="member-details" className="flex flex-wrap gap-2">
                  <input type="hidden" name="groupId" value={group.id} />
                  <input type="hidden" name="membershipId" value={membership.id} />
                  <input type="hidden" name={`fieldType.${assignment.key}`} value="choice" />
                  {assignment.choices.map((choice) => {
                    const chosen = entry.fieldValues?.[assignment.key] === choice.key;
                    return (
                      // Tapped again, it is taken away.
                      <TapChoice
                        key={choice.key}
                        name={`field.${assignment.key}`}
                        value={chosen ? "" : choice.key}
                        chosen={chosen}
                        toggle="one"
                        testId={`assignment-${choice.key}`}
                      >
                        {profileChoiceName(t, choice)}
                      </TapChoice>
                    );
                  })}
                </ActionForm>
              ) : null}
              {others.length > 0 ? (
                <ActionForm action="member-details" className="space-y-2">
                  <input type="hidden" name="groupId" value={group.id} />
                  <input type="hidden" name="membershipId" value={membership.id} />
                  <DetailFields fields={others} on="member" values={entry.fieldValues ?? {}} />
                  <button type="submit" className={secondaryButtonClass}>
                    {t("profiles.memberDetails.save")}
                  </button>
                </ActionForm>
              ) : null}
            </li>
          ) : null;
        })}
      </ul>
    </div>
  );
}
