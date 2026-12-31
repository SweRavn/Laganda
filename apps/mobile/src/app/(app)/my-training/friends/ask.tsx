// SPDX-License-Identifier: AGPL-3.0-only
// Asking somebody in a team one is in to be friends (P3.25 part E). Who is not
// in the list, and why, is not said, and a refusal is always the same words.
import { personLabel } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { useMyGroups } from "../../../../api/queries.ts";
import {
  useChangeFriends,
  useFriendCandidates,
  useTrainingFriends,
} from "../../../../api/training-friends.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { Choice, FormError, formErrorsOf, useOnline } from "../../../../components/form.tsx";
import { PersonName } from "../../../../components/person-name.tsx";
import {
  FriendsConsent,
  FriendsGate,
  hasAgreed,
  useInstead,
} from "../../../../components/training-friends.tsx";
import {
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

/** What "a team in common" is (docs/adr/0082-my-training.md, part E). */
const KINDS: readonly string[] = ["team", "training_group", "age_group", "other"];

export default function AskFriendScreen() {
  return (
    <FriendsGate>
      <Ask />
    </FriendsGate>
  );
}

function Ask() {
  const t = useTranslations();
  const mine = useTrainingFriends(null);
  const groups = useMyGroups();
  const [chosen, setChosen] = useState<string | null>(null);
  if (!mine.data || !groups.data) {
    const failed = mine.isError ? mine : groups;
    return failed.isError ? (
      <Screen>
        <ErrorView error={failed.error} onRetry={() => void failed.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  if (!mine.data.canChange) return <NotFound />;
  if (!hasAgreed(mine.data.sharing))
    return (
      <Screen>
        <FriendsConsent data={mine.data} />
      </Screen>
    );
  const teams = groups.data.groups.filter(
    ({ group, functions }) =>
      functions.includes("member") && KINDS.includes(group.kind) && !group.archived,
  );
  const clubs = new Set(teams.map(({ club }) => club.id)).size;
  const team = teams.find(({ group }) => group.id === chosen) ?? teams[0];
  return (
    <Screen testID="friend-ask-screen">
      <Body>{t("appTrainingFriends.ask.intro")}</Body>
      {team ? null : <Muted testID="friend-no-teams">{t("appTrainingFriends.ask.noTeams")}</Muted>}
      {teams.length > 1 ? (
        <Choice<string>
          label={t("appTrainingFriends.ask.team")}
          name="friend-team"
          value={team!.group.id}
          onChange={setChosen}
          options={teams.map(({ group, club }) => ({
            value: group.id,
            label: clubs > 1 ? `${group.name}, ${club.name}` : group.name,
          }))}
        />
      ) : null}
      {team ? (
        <Candidates key={team.group.id} groupId={team.group.id} title={team.group.name} />
      ) : null}
    </Screen>
  );
}

function Candidates({ groupId, title }: { groupId: string; title: string }) {
  const t = useTranslations();
  const online = useOnline();
  const list = useFriendCandidates(groupId);
  const ask = useChangeFriends();
  const instead = useInstead(list, "friend-candidates", true);
  if (instead) return instead;
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const asked = ask.variables?.kind === "ask" ? ask.variables.personId : null;
  return (
    <Section title={title} testID="friend-candidates">
      {items.length === 0 ? (
        <Row last>
          <Muted>{t("appTrainingFriends.ask.empty")}</Muted>
        </Row>
      ) : null}
      {items.map(({ person, state }, i) => (
        <Row key={person.id} last={i === items.length - 1} testID={`candidate-${person.id}`}>
          <PersonName person={person} avatar="xs" />
          {state === "asked" || state === "friends" ? (
            <Muted>{t(`appTrainingFriends.ask.${state}`)}</Muted>
          ) : state === "asks" ? (
            <LinkButton
              label={t("appTrainingFriends.ask.asks")}
              onPress={() => router.push("/my-training/friends")}
              testID="candidate-asks"
            />
          ) : state === "none" ? (
            <Button
              kind="secondary"
              label={t("appTrainingFriends.ask.title")}
              accessibilityLabel={t("appTrainingFriends.ask.askOne", {
                name: personLabel(person),
              })}
              disabled={!online || (ask.isPending && asked !== person.id)}
              busy={ask.isPending && asked === person.id}
              onPress={() => ask.mutate({ kind: "ask", personId: person.id })}
              testID="candidate-ask"
            />
          ) : null}
          {asked === person.id ? <FormError errors={formErrorsOf(ask.error)} /> : null}
        </Row>
      ))}
      {list.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("common.loadMore")}
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="candidates-more"
        />
      ) : null}
    </Section>
  );
}
