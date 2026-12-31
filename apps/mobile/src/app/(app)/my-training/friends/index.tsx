// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E): the consent first, then what
// friends get, the questions, the friends and the ways to become friends.
// Mine, or read only for a child aged 13–17. One's own is read from the cache
// without coverage; every change needs the network.
import { isUuid, personLabel } from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTimeZone, useTranslations } from "use-intl";

import { useMyTraining } from "../../../../api/my-training.ts";
import { useTrainingFriends } from "../../../../api/training-friends.ts";
import { useAskAgain } from "../../../../api/workout-sharing.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { Choice, useOnline } from "../../../../components/form.tsx";
import { FriendOffers } from "../../../../components/friend-programmes.tsx";
import { useProtectScreen } from "../../../../components/protect-screen.ts";
import { todayDate } from "../../../../components/today.ts";
import {
  FriendList,
  FriendQuestions,
  FriendsConsent,
  FriendsGate,
  FriendSharing,
  hasAgreed,
  WardSharing,
  WithdrawFriends,
} from "../../../../components/training-friends.tsx";
import {
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useSession } from "../../../../state/session.tsx";

export default function FriendsScreen() {
  return (
    <FriendsGate>
      <Friends />
    </FriendsGate>
  );
}

function Friends() {
  const t = useTranslations();
  const { viewingAs } = useSession();
  const online = useOnline();
  const timeZone = useTimeZone() ?? "UTC";
  const params = useLocalSearchParams<{ personId?: string }>();
  const [chosen, setChosen] = useState(isUuid(params.personId ?? "") ? params.personId! : null);
  // While viewing as a child, the request itself says whose.
  const personId = viewingAs ? null : chosen;
  const found = useTrainingFriends(personId);
  useAskAgain(() => void found.refetch());
  const training = useMyTraining("week", todayDate(), timeZone, personId);
  // Children under 13 have no friends here to read about.
  const people = (training.data?.people ?? []).filter((p) => p.self || p.audience !== "guardians");
  useProtectScreen(
    people.some((p) => p.person.protected),
    "training-friends",
  );
  const { data } = found;
  if (!data) {
    return found.isError || !online ? (
      <Screen testID="friends-missing">
        {online ? (
          <ErrorView error={found.error} onRetry={() => void found.refetch()} />
        ) : (
          <Muted>{t("appTrainingFriends.offline")}</Muted>
        )}
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const person = people.find((p) => p.person.id === data.personId);
  const { canChange, sharing } = data;
  const name = person ? personLabel(person.person) : "";
  const ward = canChange ? null : name;
  const query = personId ? `personId=${personId}` : "";
  return (
    <Screen
      testID="friends-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <DataAge updatedAt={found.dataUpdatedAt} />
      {people.length > 1 && !viewingAs ? (
        <Choice<string>
          label={t("myTraining.people")}
          name="friends-person"
          value={data.personId}
          onChange={(id) => setChosen(people.find((p) => p.person.id === id)?.self ? null : id)}
          options={people.map((p) => ({ value: p.person.id, label: personLabel(p.person) }))}
        />
      ) : null}
      {canChange && person && !person.consentedAt ? (
        <>
          <Body testID="friends-need-training">{t("joinErrors.training_consent_required")}</Body>
          <LinkButton label={t("myTraining.title")} onPress={() => router.push("/my-training")} />
        </>
      ) : canChange && !hasAgreed(sharing) ? (
        <FriendsConsent data={data} />
      ) : null}
      {canChange ? null : (
        <Body testID="friends-read-only">
          {data.allowed === "too_young"
            ? t("joinErrors.training_friends_age")
            : data.allowed === "no_birth_date"
              ? t("appTrainingFriends.noBirthDateWard")
              : t(
                  sharing
                    ? "appTrainingFriends.ward.readOnly"
                    : "appTrainingFriends.ward.notAgreed",
                  { name },
                )}
        </Body>
      )}
      {sharing ? (
        <>
          <Button
            label={t("appTrainingFriends.feed.title")}
            onPress={() => router.push(`/my-training/friends/feed${query ? `?${query}` : ""}`)}
            testID="friends-feed"
          />
          <FriendQuestions data={data} ward={ward} />
          <FriendOffers personId={personId} state="new" />
          <FriendList friends={data.friends} ward={ward} query={query} />
          <FriendOffers personId={personId} state="put_aside" />
          <LinkButton
            label={
              ward === null
                ? t("appFriendProgrammes.given.title")
                : t("appFriendProgrammes.given.titleWard", { name })
            }
            onPress={() => router.push(`/my-training/friends/given${query ? `?${query}` : ""}`)}
            testID="friends-given"
          />
          {online ? null : (
            <Muted testID="friends-offline">{t("appTrainingFriends.offline")}</Muted>
          )}
          {canChange ? (
            <>
              {hasAgreed(sharing) ? <FriendSharing sharing={sharing} /> : null}
              <Section title={t("appTrainingFriends.become.title")} testID="friends-become">
                <LinkButton
                  label={t("appTrainingFriends.become.ask")}
                  onPress={() => router.push("/my-training/friends/ask")}
                  testID="friends-ask"
                />
                <LinkButton
                  label={t("appTrainingFriends.code.show")}
                  onPress={() => router.push("/my-training/friends/my-code")}
                  testID="friends-my-code"
                />
                <LinkButton
                  label={t("appTrainingFriends.code.use")}
                  onPress={() => router.push("/my-training/friends/code")}
                  testID="friends-use-code"
                />
              </Section>
              <LinkButton
                label={t("appTrainingFriends.comments.mine")}
                onPress={() => router.push("/my-training/friends/comments")}
                testID="friends-comments"
              />
              <WithdrawFriends />
            </>
          ) : (
            <WardSharing sharing={sharing} name={name} />
          )}
        </>
      ) : null}
    </Screen>
  );
}
