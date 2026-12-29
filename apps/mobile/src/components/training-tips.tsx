// SPDX-License-Identifier: AGPL-3.0-only
// Tips from the leaders of one's teams (P3.25 part D): suggestions, never a
// duty. No deadline, no reminder and nothing that says a tip was missed. One
// starts a workout from it, or takes it off the list, which no leader sees.
import type { MyTrainingTip } from "@laganda/shared";
import { router } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useDismissTip, useTrainingTips } from "../api/workout-sharing.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { FormError, formErrorsOf, useOnline } from "./form.tsx";
import { useTrainingLabels } from "./my-training.tsx";
import { todayDate } from "./today.ts";
import { Body, LinkButton, Muted, Row, Section } from "./ui.tsx";

/** "Löpning · 5 km · 30 min", and the day it is meant from while that is to come. */
export function useTipLabels() {
  const t = useTranslations();
  const format = useFormatter();
  const { formName, facts, hours } = useTrainingLabels();
  const day = (date: string) =>
    format.dateTime(new Date(`${date}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
  return {
    day,
    facts: (tip: {
      form: string;
      distanceM: number | null;
      durationS: number | null;
      fromDay: string;
    }) =>
      [
        formName(tip.form),
        ...facts({ form: tip.form, distanceM: tip.distanceM, durationS: null }).map((f) => f.value),
        ...(tip.durationS ? [hours(tip.durationS)] : []),
        ...(tip.fromDay > todayDate()
          ? [t("workoutSharing.tips.fromDay", { date: day(tip.fromDay) })]
          : []),
      ].join(" · "),
  };
}

/** "Starta" and "Inte nu". */
export function TipActions({
  tip,
  query,
  dismiss,
  onDismissed,
}: {
  tip: Pick<MyTrainingTip, "id" | "done">;
  /** `?personId=…` for a child's. */
  query: string;
  dismiss: ReturnType<typeof useDismissTip>;
  onDismissed?: () => void;
}) {
  const t = useTranslations("workoutSharing.myTips");
  const theme = useTheme();
  const online = useOnline();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(4) }}>
      <LinkButton
        label={t(tip.done ? "again" : "start")}
        onPress={() => router.push(`/my-training/new${query ? `${query}&` : "?"}tipId=${tip.id}`)}
        testID="tip-start"
      />
      {online ? (
        <LinkButton
          label={t("notNow")}
          onPress={() => dismiss.mutate(tip.id, onDismissed ? { onSuccess: onDismissed } : {})}
          testID="tip-dismiss"
        />
      ) : null}
    </View>
  );
}

/** The tips on "Min träning"; nothing at all when there are none. */
export function MyTips({
  personId,
  name,
  query,
  canManage,
}: {
  personId: string | null;
  /** The child's, for a guardian. */
  name: string | null;
  query: string;
  canManage: boolean;
}) {
  const t = useTranslations("workoutSharing.myTips");
  const theme = useTheme();
  const labels = useTipLabels();
  const dismiss = useDismissTip(personId);
  const items = useTrainingTips(personId).data?.items ?? [];
  return (
    <>
      {items.length > 0 ? (
        <Section title={t("title")} testID="my-tips">
          <Muted style={{ paddingTop: theme.space(2) }}>
            {name === null ? t("free") : t("freeWard", { name })}
          </Muted>
          {items.map((tip, i) => (
            <Row key={tip.id} last={i === items.length - 1} testID={`tip-${tip.id}`}>
              <Body style={{ fontWeight: "600" }}>{tip.title}</Body>
              <Muted>
                {[labels.facts(tip), tip.groupName, ...(tip.done ? [t("done")] : [])].join(" · ")}
              </Muted>
              <LinkButton
                label={t("open")}
                onPress={() => router.push(`/my-training/tips/${tip.id}${query}`)}
                testID="tip-open"
              />
              {canManage ? <TipActions tip={tip} query={query} dismiss={dismiss} /> : null}
            </Row>
          ))}
        </Section>
      ) : null}
      {dismiss.isSuccess ? <Muted testID="tip-dismissed">{t("dismissed")}</Muted> : null}
      <FormError errors={formErrorsOf(dismiss.error)} />
    </>
  );
}
