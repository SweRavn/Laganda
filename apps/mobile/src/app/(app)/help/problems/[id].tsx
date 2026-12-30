// SPDX-License-Identifier: AGPL-3.0-only
// One solution inside the app (P3.45, ADR 0106), from the phone when it is
// kept there: what to do, whom to ask if it did not help, and the help page
// it belongs to. Back to where one was is the app's own arrow.

import { useQuery } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { helpSolutionsQuery, NoSuchHelp } from "../../../../api/help.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { HelpAndSupportLink } from "../../../../components/help.tsx";
import { HelpBlock } from "../../../../components/help-blocks.tsx";
import { helpHref } from "../../../../components/help-href.ts";
import {
  Body,
  EmptyState,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useFormatter } from "../../../../i18n/use-formatter.ts";
import { useTheme } from "../../../../theme.ts";

export default function SolutionScreen() {
  const t = useTranslations();
  const format = useFormatter();
  const locale = useLocale();
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const kept = useQuery(helpSolutionsQuery(locale));
  const solution = kept.data?.solutions.find((s) => s.id === id);
  if (!solution) {
    if (kept.data ? !kept.isFetching : kept.error instanceof NoSuchHelp)
      return (
        <Screen testID="help-missing">
          <EmptyState title={t("errors.notFound.title")} />
          <LinkButton
            label={t("help.problems.all")}
            onPress={() => router.push(helpHref("problems"))}
          />
        </Screen>
      );
    if (kept.isError)
      return (
        <Screen>
          <ErrorView error={kept.error} onRetry={() => void kept.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const { title, blocks, help, updated } = solution;
  return (
    <Screen testID="solution">
      <Heading>{title}</Heading>
      <View style={{ gap: theme.space(3) }}>
        {blocks.map((block, i) => (
          <HelpBlock key={i} block={block} />
        ))}
      </View>
      <Section title={t("help.problems.didNotHelp")} testID="did-not-help">
        <Row last>
          <Body>{t("help.problems.ask")}</Body>
          <HelpAndSupportLink />
        </Row>
      </Section>
      <Section title={t("help.related")}>
        <Row
          last
          onPress={() => router.push(helpHref(help.page, help.section))}
          testID="solution-help"
        >
          <Body>{help.title}</Body>
        </Row>
      </Section>
      <Muted>
        {t("help.updated", {
          date: format.dateTime(new Date(`${updated}T00:00:00Z`), {
            dateStyle: "medium",
            timeZone: "UTC",
          }),
        })}
      </Muted>
    </Screen>
  );
}
