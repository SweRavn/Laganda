// SPDX-License-Identifier: AGPL-3.0-only
// One's own figures over time in one form of training (P3.38 part D): the
// longest, the shortest time for its distances, and two years month by month.
// Nothing says when a best was, that it is one, or better or worse. From the
// cache at once, also without coverage; not there for anybody else.
import { trainingForm } from "@laganda/shared";
import { useLocalSearchParams } from "expo-router";
import { useTranslations } from "use-intl";

import { useFormDevelopment } from "../../../../api/training-development.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { useTrainingLabels } from "../../../../components/my-training.tsx";
import { FormBests, FormMonths } from "../../../../components/training-development.tsx";
import { Heading, Loading, Muted, Screen } from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function FormDevelopmentScreen() {
  const params = useLocalSearchParams<{ form?: string }>();
  const form = typeof params.form === "string" ? params.form : "";
  // Only the forms that have figures of their own: the address is from outside.
  if (!trainingForm(form)?.figure) return <NotFound />;
  return <FormDevelopmentPage form={form} />;
}

function FormDevelopmentPage({ form }: { form: string }) {
  const t = useTranslations();
  const { formName } = useTrainingLabels();
  const found = useFormDevelopment(form);
  const development = found.data;
  if (development === null) return <NotFound />;
  if (!development) {
    if (found.isError)
      return (
        <Screen>
          <ErrorView error={found.error} onRetry={() => void found.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  return (
    <Screen
      testID="training-development-form-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <DataAge updatedAt={found.dataUpdatedAt} />
      <Heading>{formName(form)}</Heading>
      <Muted>{t("trainingDevelopment.onlyYou")}</Muted>
      {development.longest || development.months.length > 0 ? (
        <>
          <FormBests development={development} />
          <FormMonths development={development} />
        </>
      ) : (
        <Muted testID="training-development-empty">{t("trainingDevelopment.empty")}</Muted>
      )}
    </Screen>
  );
}
