// SPDX-License-Identifier: AGPL-3.0-only
// Whether the club's teams may use plans for one person's development (P3.41).
// Turning it on gives nobody a plan: the team and then each person choose.
// The first time an assessment is asked for (ADR 0091), as for shared workouts.
import { DEVELOPMENT_PLAN_LIMITS, type DevelopmentTemplate } from "@laganda/shared";
import { foldClass, quietButtonClass } from "@laganda/ui/links";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { AssessmentGate } from "../../../../../components/data-protection.tsx";
import { cardClass, developmentLabels } from "../../../../../components/development.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  getClubDevelopmentSettings,
  getClubDevelopmentTemplates,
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
  const [{ clubId }, query, { t, told }, me] = await Promise.all([
    params,
    searchParams,
    developmentLabels(),
    getMe(),
  ]);
  if (!me.developmentPlans) notFound();
  const mine = await getMyPermissions(clubId);
  if (!mine.permissions.some((p) => p === "club.settings.update")) forbidden();
  const [{ plansOn }, assessed] = await Promise.all([
    getClubDevelopmentSettings(clubId),
    isAssessed(clubId, "development_plans"),
  ]);
  const done = told(query.told);
  const club = <input type="hidden" name="clubId" value={clubId} />;
  return (
    <div className="max-w-3xl space-y-6" data-testid="club-development-plans">
      <div className="space-y-2">
        <PageHeading helpTopic="development.club">{t("developmentPlans.club.title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("developmentPlans.club.intro")}</p>
        {done ? <Notice>{done}</Notice> : null}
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
      {plansOn ? <Templates clubId={clubId} /> : null}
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

/** The club's own headings and questions: offered to whoever writes, never required. */
async function Templates({ clubId }: { clubId: string }) {
  const [{ t }, { items }] = await Promise.all([
    developmentLabels(),
    getClubDevelopmentTemplates(clubId),
  ]);
  const max = DEVELOPMENT_PLAN_LIMITS;
  const ids = (template?: DevelopmentTemplate) => (
    <>
      <input type="hidden" name="clubId" value={clubId} />
      {template ? <input type="hidden" name="templateId" value={template.id} /> : null}
    </>
  );
  const fields = (template?: DevelopmentTemplate) => (
    <>
      {ids(template)}
      <label className="block space-y-1">
        <span className="block text-sm font-medium">
          {t("developmentPlans.club.templates.name")}
        </span>
        <input
          name="name"
          required
          maxLength={max.templateName}
          defaultValue={template?.name}
          className={inputClass}
        />
      </label>
      <label className="block space-y-1">
        <span className="block text-sm font-medium">
          {t("developmentPlans.club.templates.questions")}
        </span>
        <textarea
          name="questions"
          required
          rows={6}
          maxLength={max.templateQuestions * (max.templateQuestion + 2)}
          defaultValue={template?.questions.join("\n")}
          className={inputClass}
        />
        <span className="block text-sm text-muted">
          {t("developmentPlans.club.templates.questionsHint")}
        </span>
      </label>
    </>
  );
  return (
    <section aria-labelledby="plan-templates" className={cardClass} data-testid="plan-templates">
      <h2 id="plan-templates" className="text-lg font-semibold">
        {t("developmentPlans.club.templates.title")}
      </h2>
      <p className="text-sm">{t("developmentPlans.club.templates.intro")}</p>
      <p className="text-sm">{t("developmentPlans.club.templates.words")}</p>
      {items.length > 0 ? (
        <>
          <ul className="space-y-3">
            {items.map((template) => (
              <li key={template.id} data-testid="plan-template">
                <p className="font-medium">{template.name}</p>
                <ul className="text-sm text-muted">
                  {template.questions.map((question, i) => (
                    <li key={i} className="break-words">
                      {question}
                    </li>
                  ))}
                </ul>
                <details>
                  <summary
                    className={foldClass}
                    aria-label={`${t("developmentPlans.club.templates.change")}: ${template.name}`}
                    data-testid="plan-template-change"
                  >
                    {t("developmentPlans.club.templates.change")}
                  </summary>
                  <div className="mt-3 max-w-prose space-y-3">
                    <ActionForm action="development-template-update" className="space-y-3" guard>
                      {fields(template)}
                      <button
                        type="submit"
                        className={buttonClass}
                        data-testid="plan-template-save"
                      >
                        {t("developmentPlans.club.templates.save")}
                      </button>
                    </ActionForm>
                    <ActionForm action="development-template-remove">
                      {ids(template)}
                      <button
                        type="submit"
                        className={quietButtonClass}
                        data-testid="plan-template-remove"
                      >
                        {t("developmentPlans.club.templates.remove")}
                      </button>
                    </ActionForm>
                  </div>
                </details>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted">{t("developmentPlans.club.templates.copy")}</p>
        </>
      ) : null}
      {items.length < max.templates ? (
        <details>
          <summary className={foldClass} data-testid="plan-template-new">
            {t("developmentPlans.club.templates.new")}
          </summary>
          <ActionForm
            action="development-template-add"
            className="mt-3 max-w-prose space-y-3"
            guard
            testId="plan-template-form"
          >
            {fields()}
            <button type="submit" className={buttonClass} data-testid="plan-template-add">
              {t("developmentPlans.club.templates.add")}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </section>
  );
}
