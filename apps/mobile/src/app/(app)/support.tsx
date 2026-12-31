// SPDX-License-Identifier: AGPL-3.0-only
// "Hjälp och support" (P3.42 part A, ADR 0104 decision 1): the help, the
// support for each club one may write to it for (on the web), else whom to
// ask in one's own club, and the clubs nearby. A child's account may write
// for no club, so it finds the help and its club.
import { router } from "expo-router";
import { Linking } from "react-native";
import { useTranslations } from "use-intl";

import { useHasForum } from "../../api/forum.ts";
import { useHasForums } from "../../api/forums.ts";
import { useHasNearbyClubs } from "../../api/nearby-clubs.ts";
import { useMyClubs, useMyWards } from "../../api/queries.ts";
import { Body, Muted, Row, Screen, Section } from "../../components/ui.tsx";
import { webUrl } from "../../web-url.ts";

export default function HelpAndSupportScreen() {
  const t = useTranslations("helpSupport");
  const nearbyTitle = useTranslations("nearbyClubs")("title");
  const mine = useMyClubs().data;
  const wards = useMyWards().data;
  const nearby = useHasNearbyClubs();
  const forum = useHasForum();
  const forumText = useTranslations("forum");
  const forums = useHasForums();
  const forumsText = useTranslations("appForums");
  const mayWrite = (mine?.clubs ?? [])
    .filter((c) => c.permissions.includes("club.support.manage"))
    .map((c) => c.club);
  // My clubs, and my children's that I am not in myself.
  const clubs = [
    ...(mine?.clubs ?? []).map((c) => c.club),
    ...(wards?.wards ?? []).flatMap((w) => w.clubs ?? []),
  ].filter((c, i, every) => every.findIndex((other) => other.id === c.id) === i);
  const ask = clubs.filter((c) => !mayWrite.some((m) => m.id === c.id));
  return (
    <Screen testID="support-screen">
      <Muted>{t("intro")}</Muted>
      <Section>
        <Row last={!forum && !forums} onPress={() => router.push("/help")} testID="support-help">
          <Body style={{ fontWeight: "600" }}>{t("help")}</Body>
          <Muted>{t("helpHint")}</Muted>
        </Row>
        {forum ? (
          <Row last={!forums} onPress={() => router.push("/forum")} testID="support-forum">
            <Body style={{ fontWeight: "600" }}>{forumText("title")}</Body>
            <Muted>{forumText("hint")}</Muted>
          </Row>
        ) : null}
        {forums ? (
          <Row last onPress={() => router.push("/forums")} testID="support-forums">
            <Body style={{ fontWeight: "600" }}>{forumsText("title")}</Body>
            <Muted>{forumsText("hint")}</Muted>
          </Row>
        ) : null}
      </Section>
      {mayWrite.length > 0 ? (
        <Section title={t("support")} testID="support-write">
          <Row>
            <Muted>{t("supportText")}</Muted>
          </Row>
          {mayWrite.map((club, index) => (
            <Row
              key={club.id}
              last={index === mayWrite.length - 1}
              onPress={() => void Linking.openURL(webUrl(`/clubs/${club.id}/support/new`))}
              testID={`support-write-${club.id}`}
            >
              <Body>{t("web")}</Body>
              {mayWrite.length > 1 ? <Muted>{club.name}</Muted> : null}
            </Row>
          ))}
        </Section>
      ) : null}
      {ask.length > 0 ? (
        <Section title={t("club")} testID="support-ask">
          <Row>
            <Muted>{t("clubText")}</Muted>
          </Row>
          {ask.map((club, index) => (
            <Row
              key={club.id}
              last={index === ask.length - 1}
              onPress={() => router.push(`/clubs/${club.id}`)}
              testID={`support-ask-${club.id}`}
            >
              <Body>{club.name}</Body>
            </Row>
          ))}
        </Section>
      ) : null}
      <Section title={t("clubs")} testID="support-clubs">
        {mine && clubs.length === 0 ? (
          <Row>
            <Muted>{t("noClub")}</Muted>
          </Row>
        ) : null}
        {nearby
          ? clubs.map((club) => (
              <Row
                key={club.id}
                onPress={() => router.push(`/clubs/${club.id}/nearby`)}
                testID={`support-nearby-${club.id}`}
              >
                <Body>
                  {clubs.length === 1 ? nearbyTitle : t("nearbyFor", { club: club.name })}
                </Body>
              </Row>
            ))
          : null}
        <Row last onPress={() => router.push("/join/find")} testID="support-find">
          <Body>{t("find")}</Body>
        </Row>
      </Section>
    </Screen>
  );
}
