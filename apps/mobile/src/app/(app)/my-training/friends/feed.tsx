// SPDX-License-Identifier: AGPL-3.0-only
// What friends show of their workouts, newest first, or one friend's (P3.25
// part E). It never says that something is held back or that somebody is
// missing; nothing is ordered by figures, summed or compared. Never on the
// phone (api/training-friends.ts).
import { isUuid } from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { useFriendFeed } from "../../../../api/training-friends.ts";
import { useTrainingLabels } from "../../../../components/my-training.tsx";
import { FriendsGate, useInstead } from "../../../../components/training-friends.tsx";
import {
  Body,
  Button,
  EmptyState,
  LinkButton,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useFormatter } from "../../../../i18n/use-formatter.ts";

export default function FriendFeedScreen() {
  return (
    <FriendsGate>
      <Feed />
    </FriendsGate>
  );
}

const idOf = (value: string | undefined) => (isUuid(value ?? "") ? value! : null);

function Feed() {
  const t = useTranslations();
  const format = useFormatter();
  const { formName, rowFacts } = useTrainingLabels();
  const params = useLocalSearchParams<{ friendId?: string; personId?: string }>();
  const personId = idOf(params.personId);
  const [friendId, setFriendId] = useState(idOf(params.friendId));
  const feed = useFriendFeed(personId, friendId);
  const instead = useInstead(feed, "friend-feed");
  if (instead) return instead;
  const items = feed.data?.pages.flatMap((page) => page.items) ?? [];
  const only = friendId ? items[0]?.person.name : undefined;
  return (
    <Screen
      testID="friend-feed-screen"
      refreshing={feed.isRefetching}
      onRefresh={() => void feed.refetch()}
    >
      {friendId ? (
        <>
          <Body style={{ fontWeight: "600" }}>
            {only
              ? t("workoutSharing.leader.onlyOne", { name: only })
              : t("workoutSharing.leader.onlyPerson")}
          </Body>
          <LinkButton
            label={t("appTrainingFriends.feed.everyone")}
            onPress={() => setFriendId(null)}
            testID="friend-feed-everyone"
          />
        </>
      ) : null}
      {items.length === 0 ? (
        <EmptyState title={t("appTrainingFriends.feed.empty")} />
      ) : (
        <Section>
          {items.map((w, i) => (
            <Row
              key={w.id}
              last={i === items.length - 1}
              onPress={() =>
                router.push(
                  `/my-training/friends/workouts/${w.id}${personId ? `?personId=${personId}` : ""}`,
                )
              }
              testID={`friend-workout-${w.id}`}
            >
              <Body style={{ fontWeight: "600" }}>{w.person.name}</Body>
              <Muted>
                {[
                  formName(w.form),
                  format.dateTime(new Date(`${w.day}T12:00:00Z`), {
                    dateStyle: "medium",
                    timeZone: "UTC",
                  }),
                  ...rowFacts(w),
                ].join(" · ")}
              </Muted>
              {w.cheered && !personId ? (
                <Muted>{t("appTrainingFriends.workout.cheered")}</Muted>
              ) : null}
            </Row>
          ))}
        </Section>
      )}
      {feed.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("common.loadMore")}
          busy={feed.isFetchingNextPage}
          onPress={() => void feed.fetchNextPage()}
          testID="friend-feed-more"
        />
      ) : null}
    </Screen>
  );
}
