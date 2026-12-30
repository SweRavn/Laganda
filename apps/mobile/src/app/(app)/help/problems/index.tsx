// SPDX-License-Identifier: AGPL-3.0-only
// "Problem och lösningar" in the app (P3.45, ADR 0106): what is most common
// first, or only those of an error (`error`, from "Så löser du det"). Kept on
// the phone, texts and all, and searched there.

import { searchHelp, solutionPlace, solutionsFor } from "@laganda/help";
import { useQuery } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";

import { helpSolutionsQuery, NoSuchHelp } from "../../../../api/help.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { HelpLink } from "../../../../components/help.tsx";
import { helpHref } from "../../../../components/help-href.ts";
import { SolutionRows } from "../../../../components/solutions.tsx";
import { TextInput } from "../../../../components/text.tsx";
import {
  Body,
  EmptyState,
  LinkButton,
  Loading,
  Muted,
  Screen,
} from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";

export default function ProblemsScreen() {
  const t = useTranslations();
  const locale = useLocale();
  const theme = useTheme();
  const { error } = useLocalSearchParams<{ error?: string }>();
  const kept = useQuery(helpSolutionsQuery(locale));
  const [query, setQuery] = useState("");
  if (!kept.data) {
    if (kept.error instanceof NoSuchHelp)
      return (
        <Screen testID="help-missing">
          <EmptyState title={t("errors.notFound.title")} />
          <HelpLink />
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
  const all = kept.data.solutions;
  const ofError = error ? solutionsFor(all, error) : [];
  if (ofError.length > 0) {
    return (
      <Screen testID="problems-screen">
        <Body>{t("help.problems.choose")}</Body>
        <SolutionRows title={t("help.problems.solve")} solutions={ofError} testID="problem-list" />
        <LinkButton
          label={t("help.problems.all")}
          onPress={() => router.push(helpHref("problems"))}
          testID="all-problems"
        />
      </Screen>
    );
  }
  const found = new Set(
    searchHelp({ pages: [], solutions: all }, query).map(({ page }) => page.id),
  );
  const shown = query.trim() ? all.filter((s) => found.has(solutionPlace(s.id))) : all;
  return (
    <Screen testID="problems-screen">
      <Muted>{t("help.problems.intro")}</Muted>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder={t("help.search.label")}
        accessibilityLabel={t("help.search.label")}
        autoCorrect={false}
        style={{
          color: theme.colors.fg,
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          borderWidth: 1,
          borderRadius: 6,
          minHeight: theme.touch,
          paddingHorizontal: theme.space(3),
        }}
        testID="problems-query"
      />
      {shown.length === 0 ? <Body>{t("help.search.count", { count: 0 })}</Body> : null}
      <SolutionRows title={t("help.problems.common")} solutions={shown} testID="problem-list" />
      <HelpLink />
    </Screen>
  );
}
