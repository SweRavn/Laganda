// SPDX-License-Identifier: AGPL-3.0-only
// Whether the club's teams may use plans for one person's development (P3.41).
// Turning it on gives nobody a plan: the team and then each person choose.
// The first time an assessment is asked for (ADR 0091), as for shared workouts.
import { foldClass } from "@laganda/ui/links";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { AssessmentGate } from "../../../../../components/data-protection.tsx";
import { cardClass } from "../../../../../components/development.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  getClubDevelopmentSettings,
  getMe,
  getMyPermissions,
  isAssessed,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("developmentPlans.club.title") };
}

export default async function ClubDevelopmentPlansPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, me] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getMe(),
  ]);
  if (!me.developmentPlans) notFound();
  const mine = await getMyPermissions(clubId);
  if (!mine.permissions.some((p) => p === "club.settings.update")) forbidden();
  const [{ plansOn }, assessed] = await Promise.all([
    getClubDevelopmentSettings(clubId),
    isAssessed(clubId, "development_plans"),
  ]);
  const club = <input type="hidden" name="clubId" value={clubId} />;
  return (
    <div className="max-w-3xl space-y-6" data-testid="club-development-plans">
      <div className="space-y-2">
        <PageHeading helpTopic="development.club">{t("developmentPlans.club.title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("developmentPlans.club.intro")}</p>
        <FormError code={query.error} />
      </div>
      <section aria-labelledby="plans-on" className={cardClass}>
        <h2 id="plans-on" className="text-lg font-semibold" data-testid="club-plans-state">
          {t("developmentPlans.club.onTitle", { on: String(plansOn) })}
        </h2>
        {plansOn ? (
          <details>
            <summary className={foldClass} data-testid="club-plans-off-open">
              {t("developmentPlans.club.offOpen")}
            </summary>
            <ActionForm action="development-club-plans" className="mt-2 max-w-prose space-y-3">
              {club}
              <p className="text-sm">{t("developmentPlans.club.offText")}</p>
              <button
                type="submit"
                name="on"
                value="false"
                className={secondaryButtonClass}
                data-testid="club-plans-off"
              >
                {t("developmentPlans.club.turnOff")}
              </button>
            </ActionForm>
          </details>
        ) : (
          <>
            <p className="text-sm">{t("developmentPlans.club.onText")}</p>
            {assessed ? (
              <ActionForm action="development-club-plans">
                {club}
                <button
                  type="submit"
                  name="on"
                  value="true"
                  className={buttonClass}
                  data-testid="club-plans-on"
                >
                  {t("developmentPlans.club.turnOn")}
                </button>
              </ActionForm>
            ) : (
              <AssessmentGate
                clubId={clubId}
                fn="development_plans"
                action="development-club-plans"
                name="on"
                value="true"
                label={t("developmentPlans.club.turnOn")}
              >
                {club}
              </AssessmentGate>
            )}
          </>
        )}
      </section>
      <section aria-labelledby="plans-who" className={cardClass}>
        <h2 id="plans-who" className="text-lg font-semibold">
          {t("developmentPlans.club.whoTitle")}
        </h2>
        <p className="text-sm">{t("developmentPlans.club.who")}</p>
        <p className="text-sm">{t("developmentPlans.club.selection")}</p>
      </section>
    </div>
  );
}
