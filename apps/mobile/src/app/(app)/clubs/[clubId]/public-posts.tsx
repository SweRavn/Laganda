// SPDX-License-Identifier: AGPL-3.0-only
// The club's queue (P3.11 part C): what the teams have written that waits to
// be read, for whoever may publish for the club. News are written on the web.
import { Linking } from "react-native";
import { useTranslations } from "use-intl";

import { WaitingPosts } from "../../../../components/post-list.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { LinkButton, Screen } from "../../../../components/ui.tsx";
import { webUrl } from "../../../../web-url.ts";
import NotFound from "../../../+not-found.tsx";

export default function ClubPostsScreen() {
  const t = useTranslations();
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return (
    <Screen testID="club-posts">
      <WaitingPosts scope={{ clubId }} />
      <LinkButton
        label={t("protection.openOnWeb")}
        onPress={() => void Linking.openURL(webUrl(`/clubs/${clubId}/public-posts`))}
        testID="club-posts-web"
      />
    </Screen>
  );
}
