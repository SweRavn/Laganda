// SPDX-License-Identifier: AGPL-3.0-only
// What one has given friends (P3.38 part C), of every programme, also one that
// one has deleted since: to whom, and "Ta tillbaka". Never what became of it.
// A guardian of somebody aged 13–17 reads. Never on the phone.
import { isUuid } from "@laganda/shared";
import { useLocalSearchParams } from "expo-router";
import { useTranslations } from "use-intl";

import { useGivenToFriends } from "../../../../api/friend-programmes.ts";
import { useTrainingFriends } from "../../../../api/training-friends.ts";
import { GivenRows } from "../../../../components/friend-programmes.tsx";
import { FriendsGate, useInstead } from "../../../../components/training-friends.tsx";
import { Body, Button, EmptyState, Screen, Section } from "../../../../components/ui.tsx";

export default function GivenToFriendsScreen() {
  return (
    <FriendsGate>
      <Given />
    </FriendsGate>
  );
}

function Given() {
  const t = useTranslations();
  const params = useLocalSearchParams<{ personId?: string }>();
  const personId = isUuid(params.personId ?? "") ? params.personId! : null;
  const list = useGivenToFriends(personId);
  const mine = useTrainingFriends(personId);
  const instead = useInstead(list, "given-to-friends");
  if (instead) return instead;
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const canChange = list.data?.pages[0]?.canChange === true;
  return (
    <Screen
      testID="given-to-friends-screen"
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
    >
      {canChange ? <Body>{t("appFriendProgrammes.given.intro")}</Body> : null}
      {items.length === 0 ? (
        <EmptyState title={t("appFriendProgrammes.given.none")} />
      ) : (
        <Section>
          {/* Until it is known who reads, the most is said. */}
          <GivenRows
            items={items}
            canChange={canChange}
            young={mine.data?.guardiansRead !== false}
            titled
          />
        </Section>
      )}
      {list.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("common.loadMore")}
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="given-more"
        />
      ) : null}
    </Screen>
  );
}
