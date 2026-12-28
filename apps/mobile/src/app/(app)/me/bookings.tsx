// SPDX-License-Identifier: AGPL-3.0-only
// "Mina bokningar" (P3.15): the times I have asked for myself, and what
// became of them. A group's are on the group.
import { Stack } from "expo-router";
import { useTranslations } from "use-intl";

import { useBookingRequests } from "../../../api/bookings.ts";
import { RequestList } from "../../../components/bookings.tsx";
import { Muted, Screen } from "../../../components/ui.tsx";

export default function MyBookingsScreen() {
  const t = useTranslations("facilities");
  const list = useBookingRequests({ mine: true });
  return (
    <Screen
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
      testID="my-bookings-screen"
    >
      <Stack.Screen options={{ title: t("mine") }} />
      <Muted>{t("mineIntro")}</Muted>
      <RequestList list={list} empty={t("mineNone")} />
    </Screen>
  );
}
