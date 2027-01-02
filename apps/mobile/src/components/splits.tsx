// SPDX-License-Identifier: AGPL-3.0-only
// The splits and intervals of a workout (P3.38 part D) in the app: a row for
// each, with how far, how long or both, as on the web. Anybody who may write
// the workout may write them. They are sent only when somebody has touched
// them on this phone: left out, the server keeps what it has.
import {
  clockTime,
  figureFact,
  trainingFigure,
  typedDuration,
  typedNumber,
  WORKOUT_SPLITS_MAX,
  type WorkoutSplit,
} from "@laganda/shared";
import { View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { useTheme } from "../theme.ts";
import { SwitchField, TextField } from "./form.tsx";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

export interface TypedSplit {
  /** Metres. */
  distance: string;
  minutes: string;
  seconds: string;
  rest: boolean;
}

/** The server's limits (WorkoutSplitSchema). */
const MOST = { distanceM: 2_000_000, durationS: 604_800 };

export const typedSplits = (splits: readonly WorkoutSplit[] | null | undefined): TypedSplit[] =>
  (splits ?? []).map((s) => ({
    distance: s.distanceM === null ? "" : String(s.distanceM),
    minutes: s.durationS === null ? "" : String(Math.floor(s.durationS / 60)),
    seconds: s.durationS === null ? "" : String(s.durationS % 60),
    rest: s.rest,
  }));

/** The rows as they are sent. Empty rows are not there, whether rest is on or not. */
export function readSplits(
  typed: readonly TypedSplit[],
  errors: Record<string, string>,
): WorkoutSplit[] {
  return typed.flatMap((row, i) => {
    const metres = row.distance.trim() === "" ? 0 : typedNumber(row.distance);
    if (metres === null || !Number.isInteger(metres) || metres > MOST.distanceM) {
      errors[`split-${i}-distance`] = "invalid";
    }
    const duration = typedDuration("", row.minutes, row.seconds);
    if (duration === undefined || (duration ?? 0) > MOST.durationS) {
      errors[`split-${i}-minutes`] = "invalid";
    }
    if (!metres && !duration) return [];
    return [{ distanceM: metres || null, durationS: duration || null, rest: row.rest }];
  });
}

/** How a split is said: "400 m", "1:32", "3:50 /km". */
function useSplitLabels(form: string) {
  const t = useTranslations();
  const locale = useLocale();
  return (split: WorkoutSplit): string[] => {
    const figure = split.rest ? null : trainingFigure(form, split);
    const fact = figure ? figureFact(figure.figure, figure.value, locale) : null;
    return [
      ...(split.distanceM === null
        ? []
        : [
            t("myTraining.units.m", {
              value: new Intl.NumberFormat(locale).format(split.distanceM),
            }),
          ]),
      ...(split.durationS === null ? [] : [clockTime(split.durationS)]),
      ...(fact?.unit ? [t(`myTraining.units.${fact.unit}`, { value: fact.value })] : []),
    ];
  };
}

/** Nothing when there are none: a leader is not told whether some are held back. */
export function WorkoutSplits({
  form,
  splits,
}: {
  form: string;
  splits: readonly WorkoutSplit[] | undefined;
}) {
  const t = useTranslations();
  const words = useSplitLabels(form);
  if (!splits?.length) return null;
  let number = 0;
  return (
    <Section title={t("myTraining.splits.title")} testID="workout-splits">
      {splits.map((split, i) => (
        <Row key={i} last={i === splits.length - 1} testID="workout-split">
          <Muted>
            {split.rest
              ? t("myTraining.splits.rest")
              : t("myTraining.splits.row", { row: (number += 1) })}
          </Muted>
          <Body style={{ fontWeight: "600" }}>{words(split).join(" · ")}</Body>
        </Row>
      ))}
    </Section>
  );
}

/**
 * The rows of the form, folded until there are some: most workouts have none.
 * What is typed is the caller's.
 */
export function SplitFields({
  rows,
  onChange,
  errors,
}: {
  rows: readonly TypedSplit[];
  onChange: (rows: TypedSplit[]) => void;
  errors: Record<string, string>;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const change = (at: number, values: Partial<TypedSplit>) =>
    onChange(rows.map((row, i) => (i === at ? { ...row, ...values } : row)));
  /** One more, as far as the last one that was not a rest: intervals are alike. */
  const add = () =>
    onChange([
      ...rows,
      {
        distance:
          [...rows].reverse().find((row) => !row.rest && row.distance.trim() !== "")?.distance ??
          "",
        minutes: "",
        seconds: "",
        rest: false,
      },
    ]);
  const digits = { keyboardType: "number-pad" } as const;
  return (
    <Section
      title={t("myTraining.splits.title")}
      collapsible
      initiallyCollapsed={rows.length === 0}
      testID="splits"
    >
      <View style={{ gap: theme.space(3), paddingVertical: theme.space(3) }}>
        <Muted>{t("myTraining.splits.hint")}</Muted>
        {rows.map((row, i) => (
          <View key={i} style={{ gap: theme.space(1) }} testID="split">
            <Body style={{ fontWeight: "600" }}>{t("myTraining.splits.row", { row: i + 1 })}</Body>
            <TextField
              name={`split-${i}-distance`}
              label={t("myTraining.splits.distanceM")}
              value={row.distance}
              onChange={(distance) => change(i, { distance })}
              error={errors[`split-${i}-distance`]}
              maxLength={7}
              {...digits}
            />
            <View style={{ flexDirection: "row", gap: theme.space(2) }}>
              {(["minutes", "seconds"] as const).map((name) => (
                <View key={name} style={{ flex: 1 }}>
                  <TextField
                    name={`split-${i}-${name}`}
                    label={t(`myTraining.splits.${name}`)}
                    value={row[name]}
                    onChange={(value) => change(i, { [name]: value })}
                    error={name === "minutes" ? errors[`split-${i}-minutes`] : undefined}
                    maxLength={4}
                    {...digits}
                  />
                </View>
              ))}
            </View>
            <SwitchField
              name={`split-${i}-rest`}
              label={t("myTraining.splits.rest")}
              value={row.rest}
              onChange={(rest) => change(i, { rest })}
            />
            <LinkButton
              label={t("myTraining.splits.remove", { row: i + 1 })}
              onPress={() => onChange(rows.filter((_, j) => j !== i))}
              testID="split-remove"
            />
          </View>
        ))}
        {rows.length < WORKOUT_SPLITS_MAX ? (
          <Button
            kind="secondary"
            label={t("myTraining.splits.add")}
            onPress={add}
            testID="split-add"
          />
        ) : null}
      </View>
    </Section>
  );
}
