// SPDX-License-Identifier: AGPL-3.0-only
// Assessments of the functions that show personal data to many (P3.31 part B,
// ADR 0091): which are on, which are assessed and where one waits. For
// whoever turns them on, the data protection contact and the board.
import { enumKey } from "@laganda/i18n";
import type { AssessmentStatus } from "@laganda/shared";
import { RoleBadge } from "@laganda/ui";
import { RowLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ASSESSMENT_PERMISSIONS } from "../../../../../../components/administration.ts";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getMyPermissions, getPrivacyAssessments } from "../../../../../../server/data.ts";

type Props = { params: Promise<{ clubId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("dataProtection.assessments.title") };
}

const stateOf = (s: AssessmentStatus) =>
  s.waiting ? "waiting" : s.asked ? "asked" : s.cleared ? "cleared" : "off";

export default async function AssessmentsPage({ params }: Props) {
  const { clubId } = await params;
  const [t, tAll, { permissions }] = await Promise.all([
    getTranslations("dataProtection.assessments"),
    getTranslations(),
    getMyPermissions(clubId),
  ]);
  if (!ASSESSMENT_PERMISSIONS.some((p) => permissions.includes(p))) forbidden();
  const { items } = await getPrivacyAssessments(clubId);
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-1">
        <PageHeading helpTopic="data-protection.assessments">{t("title")}</PageHeading>
        <p className="text-sm text-muted">{t("intro")}</p>
      </div>
      <ul className="divide-y divide-border" data-testid="assessments">
        {items.map((s) => (
          <li key={s.function} className="flex flex-wrap items-center gap-2 py-2">
            <RowLink
              href={`/clubs/${clubId}/data-protection/assessments/${s.function}`}
              className="min-w-0 flex-1"
            >
              {tAll(enumKey("dataProtection.assessments.functions", s.function))}
            </RowLink>
            {s.on && stateOf(s) !== "asked" ? <RoleBadge label={t("onNow")} /> : null}
            <RoleBadge
              label={t(`status.${stateOf(s)}`)}
              tone={s.waiting || s.asked ? "accent" : "neutral"}
              data-testid={`assessment-${s.function}`}
              data-state={stateOf(s)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
