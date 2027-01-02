// SPDX-License-Identifier: AGPL-3.0-only
// One's own figures over time (P3.38 part D; docs/dpia-my-training.md, section
// 15) in the app, as the web shows them: the same figures in the same order.
// Quiet on purpose: the text's own grey, no date of a best, no line that
// rises or falls, and a month without training is a gap, never a zero. Every
// figure is there as text; the bars only repeat the distance.
import {
  clockTime,
  distanceName,
  type ExerciseDevelopment,
  figureFact,
  type FormDevelopment,
  type TrainingFigure,
} from "@laganda/shared";
import { router } from "expo-router";
import { View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { useSetLabels } from "./gym.tsx";
import { Body, Heading, Muted, Row, Section } from "./ui.tsx";

function useLabels() {
  const t = useTranslations();
  const locale = useLocale();
  const format = useFormatter();
  const km = (metres: number) =>
    t("myTraining.units.km", {
      value: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(metres / 1000),
    });
  return {
    km,
    /** "400 m", "42,2 km", "Halvmaraton". */
    distance: (form: string, metres: number) => {
      const name = distanceName(form, metres);
      if (name) return t(`trainingDevelopment.${name}`);
      return metres < 2000 && form === "swim"
        ? t("myTraining.units.m", { value: new Intl.NumberFormat(locale).format(metres) })
        : km(metres);
    },
    /** "jan. 2027" */
    month: (value: string) =>
      format.dateTime(new Date(`${value}-01T00:00:00Z`), {
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }),
    figure: (kind: string, value: number | null) => {
      if (value === null) return null;
      const fact = figureFact(kind as TrainingFigure, value, locale);
      return fact.unit ? t(`myTraining.units.${fact.unit}`, { value: fact.value }) : fact.value;
    },
  };
}

const openWorkout = (workoutId: string) => router.push(`/my-training/${workoutId}`);

/** The longest distance, and the shortest time for the form's distances that have one. */
export function FormBests({ development }: { development: FormDevelopment }) {
  const t = useTranslations();
  const { distance, km } = useLabels();
  const { form, longest, shortest } = development;
  return (
    <>
      {longest ? (
        <Section title={t("trainingDevelopment.longest")} testID="training-development-longest">
          <Row
            last
            onPress={() => openWorkout(longest.workoutId)}
            accessibilityLabel={`${km(longest.distanceM)}. ${t("trainingDevelopment.open")}`}
            testID="training-development-longest-open"
          >
            <Body style={{ fontWeight: "600" }}>{km(longest.distanceM)}</Body>
            <Muted>{t("trainingDevelopment.open")}</Muted>
          </Row>
        </Section>
      ) : null}
      {shortest.length > 0 ? (
        <>
          <Heading level={2}>{t("trainingDevelopment.shortest")}</Heading>
          <Muted>{t("trainingDevelopment.shortestHint")}</Muted>
          <Section testID="training-development-shortest">
            {shortest.map((s, i) => {
              const said = [
                `${distance(form, s.distanceM)}: ${clockTime(s.durationS)}`,
                ...(s.split ? [t("trainingDevelopment.split")] : []),
              ].join(" · ");
              return (
                <Row
                  key={s.distanceM}
                  last={i === shortest.length - 1}
                  onPress={() => openWorkout(s.workoutId)}
                  accessibilityLabel={`${said}. ${t("trainingDevelopment.open")}`}
                  testID="training-development-shortest-open"
                >
                  <Body style={{ fontWeight: "600" }}>{said}</Body>
                  <Muted>{t("trainingDevelopment.open")}</Muted>
                </Row>
              );
            })}
          </Section>
        </>
      ) : null}
    </>
  );
}

/** Two years month by month, newest first; above them bars of the distance. */
export function FormMonths({ development }: { development: FormDevelopment }) {
  const t = useTranslations();
  const theme = useTheme();
  const { km, month, figure } = useLabels();
  const { months, figure: kind } = development;
  if (months.length === 0) return null;
  const most = Math.max(1, ...months.map((m) => m.distanceM ?? 0));
  const height = 96;
  const paceLabel = t(kind === "speed" ? "myTraining.facts.speed" : "myTraining.facts.pace");
  const said = (m: FormDevelopment["months"][number]): string[] => {
    const value = figure(kind, m.value);
    return [
      ...(m.distanceM === null ? [] : [`${t("myTraining.facts.distance")} ${km(m.distanceM)}`]),
      ...(value === null ? [] : [`${paceLabel} ${value}`]),
      ...(m.climbM === null
        ? []
        : [`${t("myTraining.facts.climb")} ${t("myTraining.units.m", { value: m.climbM })}`]),
    ];
  };
  return (
    <>
      <Heading level={2}>{t("trainingDevelopment.months")}</Heading>
      <Muted>{t("trainingDevelopment.monthsHint")}</Muted>
      {months.length > 1 ? (
        <View testID="training-development-chart" style={{ gap: theme.space(1) }}>
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={t("appTrainingDevelopment.chart", {
              what: t("myTraining.facts.distance"),
            })}
            style={{ height, flexDirection: "row", alignItems: "flex-end", gap: 2 }}
          >
            {months.map((m) => (
              // A month with nothing written keeps its place and has no bar.
              <View
                key={m.month}
                testID={
                  m.distanceM === null ? "training-development-gap" : "training-development-bar"
                }
                style={{
                  flex: 1,
                  height:
                    m.distanceM === null
                      ? 0
                      : Math.max(2, Math.round((m.distanceM / most) * height)),
                  backgroundColor: theme.colors.muted,
                }}
              />
            ))}
          </View>
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              justifyContent: "space-between",
              columnGap: theme.space(2),
            }}
          >
            <Muted>{month(months[0]!.month)}</Muted>
            <Muted>{t("myTraining.facts.distance")}</Muted>
            <Muted>{month(months.at(-1)!.month)}</Muted>
          </View>
        </View>
      ) : null}
      <Section testID="training-development-months">
        {[...months].reverse().map((m, i) => {
          const parts = said(m);
          return (
            <Row key={m.month} last={i === months.length - 1} testID="training-development-month">
              <View
                accessible
                accessibilityLabel={`${month(m.month)}: ${
                  parts.length > 0 ? parts.join(", ") : t("trainingDevelopment.nothing")
                }`}
                style={{ gap: theme.space(1) }}
              >
                <Body style={{ fontWeight: "600" }}>{month(m.month)}</Body>
                <Muted>{parts.length > 0 ? parts.join(" · ") : "–"}</Muted>
              </View>
            </Row>
          );
        })}
      </Section>
    </>
  );
}

/** The heaviest set of an exercise and the most times with each weight, on its page. */
export function ExerciseBests({ development }: { development: ExerciseDevelopment }) {
  const t = useTranslations();
  const locale = useLocale();
  const theme = useTheme();
  const labels = useSetLabels();
  const { heaviest, mostTimes } = development;
  if (!heaviest) return null;
  const weight = (grams: number) =>
    t("myTraining.exercises.units.weight", {
      value: new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(grams / 1000),
    });
  return (
    <View testID="training-development-exercise" style={{ gap: theme.layout.sections }}>
      <Section title={t("trainingDevelopment.heaviest")}>
        <Row
          last
          onPress={() => openWorkout(heaviest.workoutId)}
          accessibilityLabel={`${labels.one(heaviest.set)}. ${t("trainingDevelopment.open")}`}
          testID="training-development-heaviest-open"
        >
          <Body style={{ fontWeight: "600" }}>{labels.one(heaviest.set)}</Body>
          <Muted>{t("trainingDevelopment.open")}</Muted>
        </Row>
      </Section>
      {mostTimes.length > 0 ? (
        <Section title={t("trainingDevelopment.mostTimes")}>
          {mostTimes.map((m, i) => (
            <Row key={m.weightG} last={i === mostTimes.length - 1}>
              <Muted>{weight(m.weightG)}</Muted>
              <Body style={{ fontWeight: "600" }}>
                {t("myTraining.exercises.units.reps", { count: m.reps })}
              </Body>
            </Row>
          ))}
        </Section>
      ) : null}
    </View>
  );
}
