// SPDX-License-Identifier: AGPL-3.0-only
// The way to the clubs nearby (P3.42), from the club's page.

import { router } from "expo-router";
import { useTranslations } from "use-intl";

import { useHasNearbyClubs } from "../api/nearby-clubs.ts";
import { useTheme } from "../theme.ts";
import { Body, Muted, Row, Section } from "./ui.tsx";

export function NearbyClubsEntry({ clubId }: { clubId: string }) {
  const t = useTranslations("nearbyClubs");
  const theme = useTheme();
  if (!useHasNearbyClubs()) return null;
  return (
    <Section>
      <Row last onPress={() => router.push(`/clubs/${clubId}/nearby`)} testID="club-nearby">
        <Body style={{ color: theme.colors.accent, fontWeight: "600" }}>{t("title")}</Body>
        <Muted>{t("hint")}</Muted>
      </Row>
    </Section>
  );
}
