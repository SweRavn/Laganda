// SPDX-License-Identifier: AGPL-3.0-only
// The sponsors' logos last on a club's and a group's page (P3.12): one row, and
// nothing at all when there are none, while they are asked for or when that
// fails. Each logo has its room before the file has come, the files are kept
// on the phone by their ID, and a tap opens the sponsor's own site in the
// phone's browser. Nothing is counted.

import { sponsorLogoSize } from "@laganda/shared";
import { Image } from "expo-image";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { useTranslations } from "use-intl";

import { type ShownSponsor, useShownSponsors } from "../api/sponsors.ts";
import { useTheme } from "../theme.ts";
import { Text } from "./text.tsx";
import { Body } from "./ui.tsx";

const PLATE = "#ffffff";

function Mark({ sponsor }: { sponsor: ShownSponsor }) {
  const theme = useTheme();
  const [failed, setFailed] = useState(false);
  const dark = theme.dark ? sponsor.darkLogo : null;
  const logo = dark ?? sponsor.logo;
  if (!logo || failed) return <Body style={{ fontWeight: "600" }}>{sponsor.name}</Body>;
  const size = sponsorLogoSize(sponsor.level, logo);
  const image = (
    <Image
      source={{ uri: logo.large, cacheKey: `sponsor-logo:${logo.id}` }}
      recyclingKey={logo.id}
      cachePolicy="disk"
      priority="low"
      contentFit="contain"
      transition={0}
      onError={() => setFailed(true)}
      accessible={false}
      style={size}
      testID={`sponsor-logo-${logo.id}`}
    />
  );
  // Without a logo for dark backgrounds the light one stands on white.
  if (sponsor.darkLogo) return image;
  return (
    <View style={{ backgroundColor: PLATE, borderRadius: 6, padding: theme.space(2) }}>
      {image}
    </View>
  );
}

export function SponsorRow({ clubId, groupId }: { clubId: string | undefined; groupId?: string }) {
  const t = useTranslations("sponsors");
  const theme = useTheme();
  const items = useShownSponsors(clubId, groupId).data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <View
      testID="sponsors"
      style={{
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
        paddingTop: theme.space(3),
        gap: theme.space(2),
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ color: theme.colors.muted, fontSize: theme.type.small, fontWeight: "600" }}
      >
        {t("title")}
      </Text>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          columnGap: theme.space(6),
          rowGap: theme.space(3),
        }}
      >
        {items.map((s, i) => {
          const box = { minHeight: 48, minWidth: 48, justifyContent: "center" } as const;
          const { website } = s;
          return website ? (
            <Pressable
              key={i}
              accessibilityRole="link"
              accessibilityLabel={t("linkLabel", { name: s.name })}
              onPress={() => void Linking.openURL(website)}
              style={box}
              testID="sponsor"
            >
              <Mark sponsor={s} />
            </Pressable>
          ) : (
            <View key={i} accessible accessibilityLabel={s.name} style={box} testID="sponsor">
              <Mark sponsor={s} />
            </View>
          );
        })}
      </View>
    </View>
  );
}
