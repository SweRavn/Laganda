// SPDX-License-Identifier: AGPL-3.0-only
// All the help (P3.14 part C): search over the index kept on the phone, and
// the guides, the reader's own first. What is typed never leaves the phone.

import { ownGuidesFirst, PROBLEMS, searchHelp } from "@laganda/help";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "use-intl";

import { helpIndexQuery } from "../../../api/help.ts";
import { useMyPermissions } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { helpHref } from "../../../components/help.tsx";
import { TextInput } from "../../../components/text.tsx";
import {
  Body,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useCurrentClub } from "../../../state/club.tsx";
import { useTheme } from "../../../theme.ts";

const SHOWN = 10;

export default function HelpScreen() {
  const t = useTranslations();
  const locale = useLocale();
  const theme = useTheme();
  const { club } = useCurrentClub();
  const permissions = useMyPermissions(club?.club.id ?? "").data;
  const index = useQuery(helpIndexQuery(locale));
  const [query, setQuery] = useState("");
  const hits = useMemo(
    () => (index.data ? searchHelp(index.data, query).slice(0, SHOWN) : []),
    [index.data, query],
  );
  if (!index.data) {
    if (index.isError)
      return (
        <Screen>
          <ErrorView error={index.error} onRetry={() => void index.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const { guides, pages } = index.data;
  const titles = new Map(pages.map((p) => [p.id, p.title]));
  const { own, others } = ownGuidesFirst(
    guides,
    new Set([
      ...(permissions?.permissions ?? []),
      ...(permissions?.groups ?? []).flatMap((g) => g.permissions),
    ]),
  );
  const searched = query.trim() !== "";
  return (
    <Screen testID="help-screen">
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
        testID="help-query"
      />
      {searched ? (
        <Section title={t("help.search.count", { count: hits.length })} testID="help-hits">
          {hits.length === 0 ? (
            <Row last>
              <Body>{t("help.search.none")}</Body>
              <Muted>{t("help.search.askAnyone")}</Muted>
            </Row>
          ) : (
            hits.map(({ page, section }, i) => (
              <Row
                key={page.id}
                onPress={() => router.push(helpHref(page.id, section?.id))}
                last={i === hits.length - 1}
                testID={`help-hit-${page.id}`}
              >
                <Body>{section ? `${page.title} · ${section.title}` : page.title}</Body>
                {page.summary ? <Muted>{page.summary}</Muted> : null}
              </Row>
            ))
          )}
        </Section>
      ) : null}
      {searched && hits.length > 0 ? null : (
        <>
          {index.data.solutions?.length ? (
            <LinkButton
              label={t("help.problems.title")}
              onPress={() => router.push(helpHref(PROBLEMS))}
              testID="open-problems"
            />
          ) : null}
          {own.length > 0 ? <Heading level={2}>{t("help.forYou")}</Heading> : null}
          {[...own, ...others].map((guide, i) => (
            <Section
              key={guide.id}
              title={guide.title}
              collapsible
              // The first is what most come for; the others are opened by a tap.
              initiallyCollapsed={i > 0}
              testID={`help-guide-${guide.id}`}
            >
              {guide.pages.map((id, j) => (
                <Row
                  key={id}
                  onPress={() => router.push(helpHref(id))}
                  last={j === guide.pages.length - 1}
                >
                  <Body>{titles.get(id) ?? id}</Body>
                </Row>
              ))}
            </Section>
          ))}
        </>
      )}
    </Screen>
  );
}
