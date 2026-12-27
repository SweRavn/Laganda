// SPDX-License-Identifier: AGPL-3.0-only
// "Lagets sida" (P3.11 part C): what the team shows on the club's public
// website, one tap each. What the club does not allow says so. It is shown
// from the phone at once; changing it needs coverage, since the server
// decides what goes together (names or times, ADR 0077).
import { PUBLIC_INTRODUCTION_MAX } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { useTranslations } from "use-intl";

import { type TeamPage, useChangeTeamPage, useTeamPage } from "../../../api/public-posts.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  Choice,
  FormError,
  formErrorsOf,
  SaveButton,
  SwitchField,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Banner, LinkButton, Loading, Muted, Screen, Section } from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import { webUrl } from "../../../web-url.ts";
import NotFound from "../../+not-found.tsx";

export default function TeamPageScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <TeamPageView groupId={groupId} />;
}

function TeamPageView({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const query = useTeamPage(groupId);
  if (!query.data) {
    return query.isError ? (
      <Screen>
        <ErrorView error={query.error} onRetry={() => void query.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  return <Switches groupId={groupId} page={query.data} />;
}

function Switches({ groupId, page }: { groupId: string; page: TeamPage }) {
  const t = useTranslations("publicSiteAdmin");
  const tAll = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const change = useChangeTeamPage(groupId);
  const [introduction, setIntroduction] = useState<string | null>(null);
  const text = introduction ?? page.introduction ?? "";
  const on = page.items.filter((i) => i.on).map((i) => i.key);
  const writes = page.items.some((i) => i.on && (i.key === "match_reports" || i.key === "blog"));
  // The answer goes back when the server refuses; without coverage nothing is asked.
  const save = (part: Parameters<typeof change.mutate>[0]) => {
    if (online) change.mutate(part);
  };
  return (
    <Screen testID="team-page">
      <Muted>{t("team.intro")}</Muted>
      {!page.siteOn ? (
        <Banner testID="team-page-off">{t("team.siteOff")}</Banner>
      ) : !page.shown ? (
        <Banner testID="team-page-hidden">{t("team.hidden")}</Banner>
      ) : null}
      {!online ? (
        <Banner testID="team-page-offline">{tAll("mobile.needsConnection")}</Banner>
      ) : null}
      {change.isError ? <FormError errors={formErrorsOf(change.error)} /> : null}
      <Section title={t("team.items")} testID="team-page-items">
        {page.items.map((item) => (
          <View key={item.key} style={{ paddingVertical: theme.space(1) }}>
            {item.blockedBy && !item.on ? (
              <>
                <Muted style={{ fontWeight: "600" }}>{t(`items.${item.key}.name`)}</Muted>
                <Muted testID={`item-${item.key}-blocked`}>{t(`blocked.${item.blockedBy}`)}</Muted>
              </>
            ) : (
              <>
                <SwitchField
                  label={t(`items.${item.key}.name`)}
                  value={item.on}
                  onChange={(next) =>
                    save({
                      items: next ? [...on, item.key] : on.filter((key) => key !== item.key),
                    })
                  }
                  name={`item-${item.key}`}
                />
                <Muted>
                  {[
                    item.blockedBy ? t(`blocked.${item.blockedBy}`) : t(`items.${item.key}.hint`),
                    ...(item.key === "squad" && page.squad
                      ? [t("team.squadCount", page.squad)]
                      : []),
                    ...(item.key === "results" && page.resultsHint ? [t("team.resultsHint")] : []),
                  ].join(" ")}
                </Muted>
              </>
            )}
          </View>
        ))}
      </Section>
      {page.childrens ? (
        <Choice
          label={t("team.shows.title")}
          hint={t("team.shows.text")}
          options={[
            { value: "names" as const, label: t("team.shows.names") },
            { value: "times" as const, label: t("team.shows.times") },
          ]}
          value={page.shows}
          onChange={(shows) => save({ shows })}
          name="team-shows"
        />
      ) : null}
      {writes ? (
        <View>
          <Choice
            label={t("team.posts.members")}
            hint={t("team.posts.membersHint")}
            options={[
              { value: "yes", label: t("team.posts.yes") },
              { value: "no", label: t("team.posts.no") },
            ]}
            value={page.memberPosts ? "yes" : "no"}
            onChange={(value) => save({ memberPosts: value === "yes" })}
            name="team-member-posts"
          />
          <LinkButton
            label={t("team.posts.link")}
            onPress={() => router.push(`/group-posts/${groupId}`)}
            testID="team-page-posts"
          />
        </View>
      ) : null}
      <View>
        <TextField
          label={t("team.introduction")}
          hint={t("team.introductionHint")}
          value={text}
          onChange={setIntroduction}
          multiline
          maxLength={PUBLIC_INTRODUCTION_MAX}
          name="team-introduction"
        />
        <SaveButton
          label={t("team.saveIntroduction")}
          changed={text !== (page.introduction ?? "")}
          saved={introduction !== null && change.isSuccess}
          busy={change.isPending && change.variables.introduction !== undefined}
          disabled={!online}
          onPress={() => change.mutate({ introduction: text.trim() || null })}
          testID="team-introduction-save"
        />
      </View>
      {page.siteOn && page.shown ? (
        <LinkButton
          label={tAll("publicPosts.seeOnSite")}
          onPress={() => void Linking.openURL(webUrl(`/c/${page.clubSlug}/teams/${page.slug}`))}
          testID="team-page-open"
        />
      ) : null}
    </Screen>
  );
}
