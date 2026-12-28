// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes in the app (D.2, ADR 0083): the way there from the
// club's page, and the picture of a year. Two bars for each part, with the
// amounts beside them; a screen reader hears each part as one sentence. The
// colours are the text's own, never the club's and never red and green, and
// the parts come in the club's order of groups.

import { BUDGET_SOURCES, moneyFlowSmallest } from "@laganda/shared";
import { router } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { type MoneyFlow, type MoneyFlowPart, useHasMoneyFlow } from "../api/money-flow.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { Body, Muted, Row, Section } from "./ui.tsx";

export function MoneyFlowEntry({ clubId }: { clubId: string }) {
  const t = useTranslations("moneyFlow");
  const theme = useTheme();
  if (!useHasMoneyFlow(clubId)) return null;
  return (
    <Section>
      <Row last onPress={() => router.push(`/clubs/${clubId}/money`)} testID="club-money">
        <Body style={{ color: theme.colors.accent, fontWeight: "600" }}>{t("title")}</Body>
        <Muted>{t("hint")}</Muted>
      </Row>
    </Section>
  );
}

function Bar({ value, of, strong }: { value: number; of: number; strong: boolean }) {
  const theme = useTheme();
  const width = of > 0 ? Math.max(0, (value / of) * 100) : 0;
  return (
    <View style={{ flex: 1, height: 10 }}>
      <View
        style={{
          width: `${width}%`,
          height: 10,
          borderRadius: 3,
          backgroundColor: strong ? theme.colors.fg : theme.colors.muted,
          opacity: strong ? 1 : 0.6,
        }}
      />
    </View>
  );
}

const joined = (names: string[], and: string) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${and} ${names.at(-1)}`;

export function MoneyPicture({ flow }: { flow: MoneyFlow }) {
  const t = useTranslations("moneyFlow");
  const theme = useTheme();
  const format = useFormatter();
  if (!flow.year) return <Muted>{t("noYear")}</Muted>;
  if (flow.tooSmall) return <Muted>{t("tooSmall")}</Muted>;
  if (flow.parts.length === 0 || !flow.currency) return <Muted>{t("nothing")}</Muted>;
  const currency = flow.currency;
  const amount = (minor: number) =>
    format.number(Math.round(minor / 100) + 0, {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    });
  const name = (p: MoneyFlowPart) =>
    p.groupId === null ? t("club") : p.rest ? t("rest", { name: p.name }) : p.name;
  const words = (p: Pick<MoneyFlowPart, "incomeMinor" | "costMinor">) => {
    const more = p.incomeMinor - p.costMinor;
    return more === 0
      ? t("even")
      : t(more > 0 ? "more" : "less", { amount: amount(Math.abs(more)) });
  };
  const longest = Math.max(...flow.parts.flatMap((p) => [p.incomeMinor, p.costMinor]));
  const depth = (p: MoneyFlowPart): number => {
    const above = p.parentId && flow.parts.find((q) => q.groupId === p.parentId && !q.rest);
    return above ? depth(above) + 1 : 0;
  };
  // One scale for the whole picture: every bar has the same room.
  const deepest = Math.max(...flow.parts.map(depth));
  const smallest = moneyFlowSmallest(flow.parts);
  const and = t("and");
  const more = smallest.filter((p) => p.incomeMinor > p.costMinor).map(name);
  const less = smallest.filter((p) => p.incomeMinor < p.costMinor).map(name);
  return (
    <>
      {more.length > 0 ? <Body>{t("summaryMore", { names: joined(more, and) })}</Body> : null}
      {less.length > 0 ? <Body>{t("summaryLess", { names: joined(less, and) })}</Body> : null}
      <Section title={flow.year.name} testID="money-picture">
        {[...flow.parts, null].map((p) => {
          const of = p ?? flow.totals;
          const label = p ? name(p) : t("whole");
          return (
            <Row
              key={p ? `${p.groupId ?? "club"}${p.rest ? ":rest" : ""}` : "all"}
              last={p === null}
              testID={p ? "money-part" : "money-whole"}
            >
              <View
                // One stop for screen readers, in words.
                accessible
                accessibilityLabel={[
                  label,
                  `${t("income")} ${amount(of.incomeMinor)}`,
                  `${t("cost")} ${amount(of.costMinor)}`,
                  words(of),
                  ...(p?.combined ? [t("combined")] : []),
                ].join(". ")}
                style={{ gap: theme.space(1), paddingLeft: p ? depth(p) * theme.space(4) : 0 }}
              >
                <Body style={{ fontWeight: "600" }}>{label}</Body>
                {(
                  [
                    ["income", of.incomeMinor],
                    ["cost", of.costMinor],
                  ] as const
                ).map(([kind, value]) => (
                  <View key={kind}>
                    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                      <Muted>{t(kind)}</Muted>
                      <Body style={{ fontVariant: ["tabular-nums"] }}>{amount(value)}</Body>
                    </View>
                    {p ? (
                      <View
                        style={{
                          flexDirection: "row",
                          paddingRight: (deepest - depth(p)) * theme.space(4),
                        }}
                      >
                        <Bar value={value} of={longest} strong={kind === "income"} />
                      </View>
                    ) : null}
                  </View>
                ))}
                <Body>{words(of)}</Body>
                {p?.combined ? <Muted>{t("combined")}</Muted> : null}
              </View>
            </Row>
          );
        })}
      </Section>
    </>
  );
}

/** How shared costs are divided in the figures shown, and what they cover. */
export function AboutFigures({ flow, undivided }: { flow: MoneyFlow; undivided: boolean }) {
  const t = useTranslations("moneyFlow");
  if (!flow.year || flow.parts.length === 0) return null;
  const sources = joined(
    // A newer server may name one this app has no word for.
    BUDGET_SOURCES.filter((s) => flow.sources.includes(s)).map((s) => t(`sources.${s}`)),
    t("and"),
  );
  return (
    <Section title={t("aboutTitle")} testID="money-about">
      <Row>
        <Body testID="money-sharing">
          {flow.sharing !== "none" && !flow.divided
            ? t(undivided ? "undividedNow" : "notDivided")
            : t(`shared.${flow.sharing}`)}
        </Body>
      </Row>
      <Row last>
        <Body>
          {flow.from === "books" ? t("fromBooks") : t("fromModules", { sources })}
          {flow.method ? ` ${t(flow.method)}` : ""}
        </Body>
        {flow.parts.some((p) => p.combined) ? <Muted>{t("whyCombined")}</Muted> : null}
      </Row>
    </Section>
  );
}
