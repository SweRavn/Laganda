// SPDX-License-Identifier: AGPL-3.0-only
// "Min utveckling över tid" (P3.38 part D, docs/dpia-my-training.md, section 15):
// one's own, from 16. Off: the text one agrees to, and beside it when it is a good
// idea to leave it off. On: the forms with something to show, and turning it off.
// The page does not exist for anybody under 16 or about anybody else.
import { TRAINING_DETAIL_TEXT_VERSION } from "@laganda/shared";
import { BackLink, foldClass, LinkRows } from "@laganda/ui/links";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { exercisesHref } from "../../../../../components/exercises.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { developmentHref } from "../../../../../components/training-development.tsx";
import { trainingLabels } from "../../../../../components/training-labels.ts";
import { getTrainingDevelopment } from "../../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await trainingLabels()).t("trainingDevelopment.title") };
}

export default async function DevelopmentPage({ searchParams }: Props) {
  const [query, { t, formName }, development] = await Promise.all([
    searchParams,
    trainingLabels(),
    getTrainingDevelopment(),
  ]);
  const advice = (
    <p className="text-sm" data-testid="training-development-advice">
      {t("trainingDevelopment.advice")}
    </p>
  );
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href="/me/training">{t("myTraining.title")}</BackLink>
        <PageHeading helpTopic="my-training.development">
          {t("trainingDevelopment.title")}
        </PageHeading>
        {development.on ? (
          <p className="text-sm text-muted">{t("trainingDevelopment.onlyYou")}</p>
        ) : null}
      </div>
      {query.on ? <Notice>{t("trainingDevelopment.turnedOn")}</Notice> : null}
      {query.off ? <Notice>{t("trainingDevelopment.turnedOff")}</Notice> : null}
      <FormError code={query.error} />
      {development.on ? (
        <>
          {development.forms.length > 0 ? (
            <LinkRows
              items={development.forms.map((form) => ({
                key: form,
                href: developmentHref(form),
                label: formName(form),
                testId: `training-development-${form}`,
              }))}
            />
          ) : null}
          {development.exercises ? (
            <LinkRows
              items={[
                {
                  key: "exercises",
                  href: exercisesHref(null),
                  label: t("myTraining.exercises.mine"),
                  hint: t("trainingDevelopment.exercisesBody"),
                  testId: "training-development-exercises",
                },
              ]}
            />
          ) : null}
          {development.forms.length === 0 && !development.exercises ? (
            <p className="text-muted">{t("trainingDevelopment.empty")}</p>
          ) : null}
          <details className="max-w-prose">
            <summary className={foldClass} data-testid="training-development-off-open">
              {t("trainingDevelopment.turnOff")}
            </summary>
            <div className="mt-3 space-y-3">
              {advice}
              <p className="text-sm">{t("trainingDevelopment.offBody")}</p>
              <ActionForm action="training-development-off">
                <button
                  type="submit"
                  className={secondaryButtonClass}
                  data-testid="training-development-off"
                >
                  {t("trainingDevelopment.turnOff")}
                </button>
              </ActionForm>
            </div>
          </details>
        </>
      ) : (
        <div className="max-w-prose space-y-4">
          <p data-testid="training-development-text">
            {t(`consentTexts.training_detail.v${TRAINING_DETAIL_TEXT_VERSION}`)}
          </p>
          {advice}
          <ActionForm action="training-development-on">
            <input type="hidden" name="textVersion" value={TRAINING_DETAIL_TEXT_VERSION} />
            <button type="submit" className={buttonClass} data-testid="training-development-on">
              {t("trainingDevelopment.turnOn")}
            </button>
          </ActionForm>
        </div>
      )}
    </div>
  );
}
