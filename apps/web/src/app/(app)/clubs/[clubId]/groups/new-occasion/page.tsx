// SPDX-License-Identifier: AGPL-3.0-only
// A new temporary group (P3.39 part C, ADR 0101): its name, its last day and
// the teams in it. From the club's groups, or from a team (?groupId, ticked).
import { isUuid, localDate, OCCASION_MAX_DAYS } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { LastDayField, TeamChoice } from "../../../../../../components/occasion.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { formDraft, getClub, getMyClubs } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
const DAY_MS = 24 * 60 * 60 * 1000;

export async function generateMetadata() {
  return { title: (await getTranslations())("occasions.new") };
}

export default async function NewOccasionPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t, club, mine, draft] = await Promise.all([
    getTranslations("occasions"),
    getClub(clubId),
    getMyClubs(),
    formDraft("occasion-create", query),
  ]);
  const permissions = mine.clubs.find((c) => c.club.id === club.id)?.permissions ?? [];
  if (!permissions.includes("club.occasions.create")) forbidden();
  const from = typeof query.groupId === "string" && isUuid(query.groupId) ? [query.groupId] : [];
  const now = Date.now();
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="groups.occasion">{t("new")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("hint")}</p>
        <FormError code={query.error} />
      </div>
      <ActionForm action="occasion-create" className="space-y-4" testId="new-occasion-form">
        <input type="hidden" name="clubId" value={club.id} />
        <label className="block max-w-md space-y-1">
          <span className="text-sm">{t("name")}</span>
          <input
            name="name"
            required
            maxLength={100}
            defaultValue={draft?.get("name")?.[0] ?? ""}
            className={inputClass}
            data-testid="occasion-name"
          />
        </label>
        <LastDayField
          value=""
          draft={draft}
          min={localDate(new Date(now), club.timeZone)}
          max={localDate(new Date(now + OCCASION_MAX_DAYS * DAY_MS), club.timeZone)}
        />
        <TeamChoice
          clubId={club.id}
          ticked={new Set(draft ? (draft.get("memberGroupId") ?? []) : from)}
        />
        <button type="submit" className={buttonClass} data-testid="occasion-create">
          {t("create")}
        </button>
      </ActionForm>
    </div>
  );
}
