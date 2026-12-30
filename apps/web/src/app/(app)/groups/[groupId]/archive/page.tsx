// SPDX-License-Identifier: AGPL-3.0-only
// Archiving a group (P1.10a): what it ends and closes, then the confirmation.
// Its players and leaders leave it (they stay club members), its waiting
// list closes and the applicants are told; restoring brings back only the
// group. Refused while it has subgroups that are not archived.
import { shows } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupArchivePreview } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("groupForm.archiveTitle") };
}

export default async function ArchiveGroupPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const [t, group] = await Promise.all([getTranslations(), getGroup(groupId)]);
  if (!group.canManage || group.archived) forbidden();
  const preview = await getGroupArchivePreview(group.id);
  const coached = shows(group.profile, "coaching");
  return (
    <div className="space-y-6" data-testid="group-archive-page">
      <div className="space-y-2">
        <PageHeading helpTopic="groups.archive">
          {t("groupAdmin.archiveTitle", { group: group.name })}
        </PageHeading>
        <FormError code={query.error} />
      </div>
      {preview.activeChildren > 0 ? (
        <p className="rounded-md bg-notice px-3 py-2 text-notice-fg" data-testid="archive-children">
          {t("groupAdmin.archiveChildren", { count: preview.activeChildren })}
        </p>
      ) : (
        <>
          {group.kind === "occasion" ? (
            <p className="max-w-prose" data-testid="archive-preview">
              {t("occasions.archiveIntro")}
            </p>
          ) : (
            <div className="space-y-2" data-testid="archive-preview">
              <p>{t("groupAdmin.archiveIntro")}</p>
              <ul className="ml-5 list-disc">
                <li>
                  {t(coached ? "groupAdmin.archiveMembers" : "groupAdmin.archivePeople", {
                    count: preview.members,
                  })}
                </li>
                {coached || preview.leaders > 0 ? (
                  <li>
                    {t(coached ? "groupAdmin.archiveLeaders" : "groupAdmin.archiveInCharge", {
                      count: preview.leaders,
                    })}
                  </li>
                ) : null}
                {shows(group.profile, "waitlist") || preview.waitlist > 0 ? (
                  <li>{t("groupAdmin.archiveWaitlist", { count: preview.waitlist })}</li>
                ) : null}
              </ul>
              <p className="text-sm text-muted">{t("groupAdmin.archiveStay")}</p>
              <p className="text-sm text-muted">{t("groupAdmin.archiveRestoreNote")}</p>
            </div>
          )}
          <ActionForm action="archive-group">
            <input type="hidden" name="groupId" value={group.id} />
            <input type="hidden" name="what" value="archive" />
            <button type="submit" className={buttonClass} data-testid="group-archive-confirm">
              {t("groupAdmin.archiveConfirm")}
            </button>
          </ActionForm>
        </>
      )}
    </div>
  );
}
