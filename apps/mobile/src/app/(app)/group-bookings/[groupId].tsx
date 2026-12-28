// SPDX-License-Identifier: AGPL-3.0-only
// A group's requests for places (P3.15), for those who manage its activities:
// its activities' and others, and what became of them.
import { Stack } from "expo-router";
import { useTranslations } from "use-intl";

import { useBookingRequests } from "../../../api/bookings.ts";
import { useGroup } from "../../../api/queries.ts";
import { RequestList } from "../../../components/bookings.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Muted, Screen } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function GroupBookingsScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <GroupBookings groupId={groupId} />;
}

function GroupBookings({ groupId }: { groupId: string }) {
  const t = useTranslations("facilities");
  const group = useGroup(groupId);
  const list = useBookingRequests({ groupId });
  return (
    <Screen
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
      testID="group-bookings-screen"
    >
      <Stack.Screen options={{ title: t("groupTitle") }} />
      {group.data ? <Muted>{group.data.name}</Muted> : null}
      <RequestList list={list} empty={t("groupNone")} />
    </Screen>
  );
}
