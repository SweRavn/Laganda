// SPDX-License-Identifier: AGPL-3.0-only
// A friend's workout (P3.25 part E): what they show of it, "Heja!" and what the
// two write to each other. Not shown any more, not friends any more or not
// there at all is the same: not found. Never on the phone
// (api/training-friends.ts). A guardian reads, and may report.
import { isUuid, personLabel } from "@laganda/shared";
import { useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useMyWards } from "../../../../../api/queries.ts";
import { useChangeFriendWorkout, useFriendWorkout } from "../../../../../api/training-friends.ts";
import { FriendComments } from "../../../../../components/friend-comments.tsx";
import { useIdParam } from "../../../../../components/route-id.ts";
import { FriendsGate, useInstead } from "../../../../../components/training-friends.tsx";
import {
  Button,
  Heading,
  LinkButton,
  Muted,
  Screen,
  Section,
} from "../../../../../components/ui.tsx";
import { SharedWorkoutBody } from "../../../../../components/workout-sharing.tsx";
import { useTheme } from "../../../../../theme.ts";
import NotFound from "../../../../+not-found.tsx";

export default function FriendWorkoutScreen() {
  const workoutId = useIdParam("workoutId");
  if (!workoutId) return <NotFound />;
  return (
    <FriendsGate>
      <FriendWorkout workoutId={workoutId} />
    </FriendsGate>
  );
}

function FriendWorkout({ workoutId }: { workoutId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const params = useLocalSearchParams<{ personId?: string }>();
  const personId = isUuid(params.personId ?? "") ? params.personId! : null;
  const found = useFriendWorkout(workoutId, personId);
  const change = useChangeFriendWorkout(workoutId, personId);
  const wards = useMyWards().data?.wards;
  const child = wards?.find((w) => w.person.id === personId)?.person;
  const instead = useInstead(found, "friend-workout");
  const { data } = found;
  if (instead || !data) return instead;
  const { person, canWrite, cheered } = data;
  return (
    <Screen
      testID="friend-workout-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <Heading>{person.name}</Heading>
      <SharedWorkoutBody workout={data} />
      {canWrite ? (
        cheered ? (
          <View style={{ gap: theme.space(1) }}>
            <Muted testID="friend-cheered">{t("appTrainingFriends.workout.cheered")}</Muted>
            <LinkButton
              label={t("appTrainingFriends.workout.uncheer")}
              onPress={() => {
                if (!change.isPending) change.mutate({ kind: "cheer", on: false });
              }}
              testID="friend-uncheer"
            />
          </View>
        ) : (
          <Button
            label={t("appTrainingFriends.workout.cheer")}
            busy={change.isPending}
            onPress={() => change.mutate({ kind: "cheer", on: true })}
            testID="friend-cheer"
          />
        )
      ) : cheered && child ? (
        <Muted testID="friend-cheered">
          {t("appTrainingFriends.workout.cheeredWard", { name: personLabel(child) })}
        </Muted>
      ) : null}
      <Section title={t("workoutSharing.comments.title")}>
        <FriendComments
          other={person}
          comments={data.comments}
          young={data.guardiansRead}
          reader={canWrite ? "self" : "guardian"}
          removeAll={false}
          canWrite={canWrite}
          change={change}
        />
      </Section>
    </Screen>
  );
}
