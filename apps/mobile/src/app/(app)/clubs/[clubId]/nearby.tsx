// SPDX-License-Identifier: AGPL-3.0-only
// "Föreningar i närheten" (P3.42 part A, ADR 0104): clubs with one of the
// club's activities, the nearest first, in the server's steps. Whether the
// club is shown itself, and its place, are chosen on the web.
import { profileName } from "@laganda/i18n";
import { NEARBY_STEPS, NEARBY_WITHIN } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { Linking } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { useHasForums } from "../../../../api/forums.ts";
import {
  type NearbyClub,
  type NearbyWithin,
  useNearbyClubs,
} from "../../../../api/nearby-clubs.ts";
import { useClub, useMyClubs } from "../../../../api/queries.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { Choice } from "../../../../components/form.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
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
import { webUrl } from "../../../../web-url.ts";
import NotFound from "../../../+not-found.tsx";

export default function NearbyClubsScreen() {
  const clubId = useIdParam("clubId");
  return clubId ? <Nearby clubId={clubId} /> : <NotFound />;
}

function Nearby({ clubId }: { clubId: string }) {
  const all = useTranslations();
  const t = useTranslations("nearbyClubs");
  const forums = useHasForums();
  const locale = useLocale();
  const club = useClub(clubId).data;
  const mine = useMyClubs().data?.clubs.find((c) => c.club.id === clubId);
  const [activity, setActivity] = useState<string | null>(null);
  const [within, setWithin] = useState<NearbyWithin>(100);
  const query = useNearbyClubs(clubId, activity, within);
  const first = query.data?.pages[0];
  if (!first) {
    return query.isError ? (
      <Screen>
        <ErrorView error={query.error} onRetry={() => void query.refetch()} />
      </Screen>
    ) : (
      <Loading label={all("common.loading")} />
    );
  }
  const nameOf = (a: NearbyClub["activities"][number]) =>
    profileName(all, { key: a.name === null ? a.key : null, name: a.name ?? a.key });
  const chosen = first.ownActivities.find((a) => a.key === (activity ?? first.activity));
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const canSettings = mine?.permissions.includes("club.settings.update") === true;
  // What to do about something that is not known: on the web, or whom to ask.
  const choose = (label: string, path: string) =>
    canSettings ? (
      <LinkButton
        label={label}
        onPress={() => void Linking.openURL(webUrl(`/clubs/${clubId}${path}`))}
        testID="nearby-choose"
      />
    ) : (
      <Muted>{t("askAdministrator")}</Muted>
    );
  return (
    <Screen
      testID="nearby-screen"
      refreshing={query.isRefetching && !query.isPlaceholderData && !query.isFetchingNextPage}
      onRefresh={() => void query.refetch()}
    >
      {club ? <Muted>{t("intro", { club: club.name })}</Muted> : null}
      <DataAge updatedAt={query.dataUpdatedAt} />
      {!chosen ? (
        <>
          <Body testID="nearby-no-activity">{t("noActivity")}</Body>
          {choose(t("chooseActivity"), "/activity-profiles")}
        </>
      ) : (
        <>
          {first.ownActivities.length > 1 ? (
            <Choice
              name="nearby-activity"
              label={t("activity")}
              options={first.ownActivities.map((a) => ({ value: a.key, label: nameOf(a) }))}
              value={chosen.key}
              onChange={setActivity}
            />
          ) : (
            <Body>{`${t("activity")}: ${nameOf(chosen)}`}</Body>
          )}
          {first.placeKnown ? (
            <Choice
              name="nearby-within"
              label={t("distance")}
              options={NEARBY_WITHIN.map((km) => ({
                value: String(km),
                label: t("within", { km }),
              }))}
              value={String(within)}
              onChange={(km) => setWithin(NEARBY_WITHIN.find((w) => String(w) === km) ?? 100)}
            />
          ) : (
            <>
              <Body testID="nearby-no-place">{t("noPlace")}</Body>
              {choose(t("choosePlace"), "/settings#nearby")}
            </>
          )}
          {items.length === 0 && !query.isPlaceholderData ? (
            <>
              <Body testID="nearby-empty">
                {first.placeKnown && within < 100
                  ? t("none", { activity: nameOf(chosen).toLocaleLowerCase(locale), km: within })
                  : t("noneAtAll", { activity: nameOf(chosen).toLocaleLowerCase(locale) })}
              </Body>
              {first.placeKnown && within < 100 ? (
                <Button
                  kind="secondary"
                  label={t("wider")}
                  onPress={() => setWithin(100)}
                  testID="nearby-wider"
                />
              ) : null}
            </>
          ) : null}
          {items.length > 0 ? (
            <Section testID="nearby-list">
              {items.map((c, index) => {
                const { publicPage, contactEmail } = c;
                // A newer server may have a step this app has no word for.
                const step = NEARBY_STEPS.find((s) => s === c.distance);
                return (
                  <Row key={c.id} last={index === items.length - 1} testID="nearby-club">
                    <Body style={{ fontWeight: "600" }}>{c.name}</Body>
                    <Muted>
                      {[c.town, step ? t(`steps.${step}`) : null].filter(Boolean).join(" · ")}
                    </Muted>
                    <Muted>
                      {t("common", { activities: c.activities.map(nameOf).join(", ") })}
                    </Muted>
                    {publicPage ? (
                      <LinkButton
                        label={t("pageOf", { club: c.name })}
                        onPress={() => void Linking.openURL(webUrl(`/c/${publicPage}`))}
                      />
                    ) : null}
                    {contactEmail ? (
                      <LinkButton
                        label={t("writeTo", { club: c.name })}
                        onPress={() => void Linking.openURL(`mailto:${contactEmail}`)}
                      />
                    ) : null}
                  </Row>
                );
              })}
            </Section>
          ) : null}
          {query.hasNextPage ? (
            <Button
              kind="secondary"
              label={t("more")}
              busy={query.isFetchingNextPage}
              onPress={() => void query.fetchNextPage()}
              testID="nearby-more"
            />
          ) : null}
          {items.length > 0 ? <Muted>{t("contactHint")}</Muted> : null}
        </>
      )}
      {forums ? (
        <LinkButton
          label={all("appForums.title")}
          onPress={() => router.push("/forums")}
          testID="nearby-forums"
        />
      ) : null}
    </Screen>
  );
}
