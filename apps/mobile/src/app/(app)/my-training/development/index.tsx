// SPDX-License-Identifier: AGPL-3.0-only
// "Min utveckling över tid" (P3.38 part D; docs/dpia-my-training.md, section
// 15): one's own, from 16. Off: the text one agrees to, word for word, and
// beside it, not as a part of it, when it is a good idea to leave it off. On:
// the forms with something to show, and turning it off. For anybody under 16,
// and while acting on behalf of a child, the screen is not there, and nothing
// says why. Read from the cache without coverage; turning it on or off needs
// the network.
import { TRAINING_DETAIL_TEXT_VERSION, trainingForm } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  useChangeDevelopment,
  useTrainingDevelopment,
} from "../../../../api/training-development.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../../components/form.tsx";
import { useTrainingLabels } from "../../../../components/my-training.tsx";
import {
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function TrainingDevelopmentScreen() {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const { formName } = useTrainingLabels();
  const found = useTrainingDevelopment();
  const change = useChangeDevelopment();
  const [closing, setClosing] = useState(false);
  /** What was just done, said once. */
  const [done, setDone] = useState<"on" | "off" | null>(null);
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
  // A form from a newer server has no page here.
  const forms = development.forms.filter((form) => trainingForm(form)?.figure);
  const advice = (
    <Body testID="training-development-advice">{t("trainingDevelopment.advice")}</Body>
  );
  const needsNetwork = online ? null : <Muted>{t("mobile.needsConnection")}</Muted>;
  return (
    <Screen
      testID="training-development-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <DataAge updatedAt={found.dataUpdatedAt} />
      {done ? (
        <Muted testID="training-development-done">
          {t(done === "on" ? "trainingDevelopment.turnedOn" : "trainingDevelopment.turnedOff")}
        </Muted>
      ) : null}
      {development.on ? (
        <>
          <Muted>{t("trainingDevelopment.onlyYou")}</Muted>
          {forms.length > 0 ? (
            <Section testID="training-development-forms">
              {forms.map((form, i) => (
                <Row
                  key={form}
                  last={i === forms.length - 1}
                  onPress={() => router.push(`/my-training/development/${form}`)}
                  testID={`training-development-${form}`}
                >
                  <Body style={{ fontWeight: "600" }}>{formName(form)}</Body>
                </Row>
              ))}
            </Section>
          ) : null}
          {development.exercises ? (
            <Section>
              <Row
                last
                onPress={() => router.push("/my-training/exercises")}
                testID="training-development-exercises"
              >
                <Body style={{ fontWeight: "600" }}>{t("myTraining.exercises.mine")}</Body>
                <Muted>{t("trainingDevelopment.exercisesBody")}</Muted>
              </Row>
            </Section>
          ) : null}
          {forms.length === 0 && !development.exercises ? (
            <Muted testID="training-development-empty">{t("trainingDevelopment.empty")}</Muted>
          ) : null}
          {closing ? (
            <View style={{ gap: theme.space(3) }} testID="training-development-off-body">
              {advice}
              <Body>{t("trainingDevelopment.offBody")}</Body>
              <Button
                kind="secondary"
                label={t("trainingDevelopment.turnOff")}
                disabled={!online}
                busy={change.isPending}
                onPress={() =>
                  change.mutate(
                    { on: false },
                    {
                      onSuccess: () => {
                        setClosing(false);
                        setDone("off");
                      },
                    },
                  )
                }
                testID="training-development-off"
              />
              {needsNetwork}
              <FormError errors={formErrorsOf(change.error)} />
            </View>
          ) : (
            <LinkButton
              label={t("trainingDevelopment.turnOff")}
              onPress={() => {
                setDone(null);
                setClosing(true);
              }}
              testID="training-development-off-open"
            />
          )}
        </>
      ) : (
        <View style={{ gap: theme.space(3) }}>
          <Body testID="training-development-text">
            {t(`consentTexts.training_detail.v${TRAINING_DETAIL_TEXT_VERSION}`)}
          </Body>
          {advice}
          <Button
            label={t("trainingDevelopment.turnOn")}
            disabled={!online}
            busy={change.isPending}
            onPress={() =>
              change.mutate(
                { on: true, textVersion: TRAINING_DETAIL_TEXT_VERSION },
                { onSuccess: () => setDone("on") },
              )
            }
            testID="training-development-on"
          />
          {needsNetwork}
          {/* The newest text that this app has is not the server's. */}
          {formErrorsOf(change.error).form === "training_consent_text" ? (
            <Body style={{ fontWeight: "600" }} testID="training-development-old-app">
              {t("appTrainingDevelopment.updateApp")}
            </Body>
          ) : (
            <FormError errors={formErrorsOf(change.error)} />
          )}
        </View>
      )}
    </Screen>
  );
}
