// SPDX-License-Identifier: AGPL-3.0-only
// "Ge till en vän" (P3.38 part C): one's own programme as it is now, to the
// friends one ticks, and to whom it is given. What stays behind and who reads
// it is said before. At once or not at all; and never what a friend did with it.
import { FRIEND_PROGRAMMES_A_DAY, programmeMediaIds } from "@laganda/shared";
import { randomUUID } from "expo-crypto";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useGivenToFriends, useGiveToFriends } from "../../../../../api/friend-programmes.ts";
import { isCopy } from "../../../../../api/programme-outbox.ts";
import { useTrainingFriends } from "../../../../../api/training-friends.ts";
import { type ProgrammeView, useProgramme } from "../../../../../api/training-programmes.ts";
import { ErrorView } from "../../../../../components/error-view.tsx";
import {
  FormError,
  formErrorsOf,
  SwitchField,
  useOnline,
} from "../../../../../components/form.tsx";
import {
  GivenRows,
  isPast,
  useBeforeGiving,
} from "../../../../../components/friend-programmes.tsx";
import { useIdParam } from "../../../../../components/route-id.ts";
import {
  FriendsConsent,
  FriendsGate,
  hasAgreed,
  NeedsConnection,
  useInstead,
} from "../../../../../components/training-friends.tsx";
import {
  Body,
  Button,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../../../components/ui.tsx";
import { useSession } from "../../../../../state/session.tsx";
import { useTheme } from "../../../../../theme.ts";
import NotFound from "../../../../+not-found.tsx";

export default function GiveProgrammeScreen() {
  const id = useIdParam("programmeId");
  if (!id) return <NotFound />;
  return (
    <FriendsGate>
      <GiveProgramme id={id} />
    </FriendsGate>
  );
}

function GiveProgramme({ id }: { id: string }) {
  const t = useTranslations();
  const { personId: me, viewingAs } = useSession();
  const found = useProgramme(id);
  const mine = useTrainingFriends(null, !viewingAs);
  const { view } = found;
  if (viewingAs || found.data === null) return <NotFound />;
  if (!view || !mine.data) {
    const failed = !view && found.isError ? found : mine;
    return failed.isError ? (
      <Screen>
        <ErrorView error={failed.error} onRetry={() => void failed.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  // Only what one has written oneself, and only to one's own friends.
  if (view.personId !== me || (view.server && isCopy(view.server)) || !mine.data.canChange) {
    return <NotFound />;
  }
  if (!hasAgreed(mine.data.sharing)) {
    return (
      <Screen testID="give-consent">
        <FriendsConsent data={mine.data} />
      </Screen>
    );
  }
  return <Give view={view} friends={mine.data.friends} young={mine.data.guardiansRead} />;
}

function Give({
  view: { server, unsent, content },
  friends,
  young,
}: {
  view: ProgrammeView;
  friends: readonly { personId: string; name: string }[];
  young: boolean;
}) {
  const t = useTranslations();
  const g = useTranslations("appFriendProgrammes");
  const theme = useTheme();
  const online = useOnline();
  const list = useGivenToFriends(null);
  const instead = useInstead(list, "give-programme", true);
  const programmeId = server?.id ?? null;
  const give = useGiveToFriends(programmeId ?? "");
  const [chosen, setChosen] = useState<readonly string[]>([]);
  // Kept until there is an answer: sent again, nobody gets it twice.
  const [clientId, setClientId] = useState(randomUUID);
  const before = useBeforeGiving()(young, programmeMediaIds(content).length > 0);
  const lines =
    list.data?.pages.flatMap((p) => p.items).filter((i) => i.programmeId === programmeId) ?? [];
  // Follows the time alone, for every friend: it tells nothing of what they did.
  const have = new Set(lines.filter((l) => !isPast(l)).map((l) => l.person.personId));
  const left = friends.filter((f) => !have.has(f.personId));
  const personIds = chosen.filter((id) => left.some((f) => f.personId === id));
  const errors = formErrorsOf(give.error);
  const done = (give.data?.items ?? []).filter((i) => lines.some((l) => l.id === i.id));
  const ready = programmeId !== null && !unsent;
  return (
    <Screen
      testID="give-programme-screen"
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
    >
      <Heading>{content.title}</Heading>
      {done.length > 0 ? (
        <View style={{ gap: theme.space(1) }} testID="give-done">
          <Body style={{ fontWeight: "600" }}>
            {g("give.done", { names: done.map((i) => i.person.name).join(", ") })}
          </Body>
          {done.some((i) => i.mediaLeftOut) ? <Body>{g("given.leftOut")}</Body> : null}
        </View>
      ) : null}
      {instead ?? (
        <>
          <Section title={g("give.whom")} testID="give-whom">
            <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
              {left.length === 0 ? (
                <Body testID="give-nobody">
                  {g(friends.length === 0 ? "give.noFriends" : "give.allHave")}
                </Body>
              ) : (
                left.map(({ personId, name }) => (
                  <SwitchField
                    key={personId}
                    label={name}
                    name={`give-to-${personId}`}
                    value={personIds.includes(personId)}
                    onChange={(yes) =>
                      setChosen(
                        yes ? [...personIds, personId] : personIds.filter((id) => id !== personId),
                      )
                    }
                  />
                ))
              )}
              {friends.length === 0 ? (
                <LinkButton
                  label={t("appTrainingFriends.become.title")}
                  onPress={() => router.push("/my-training/friends")}
                  testID="give-find-friends"
                />
              ) : null}
            </View>
          </Section>
          {left.length > 0 ? (
            <View style={{ gap: theme.space(2) }} testID="give-before">
              <Body>{g("give.copy")}</Body>
              {before.media ? (
                <Body style={{ fontWeight: "600" }} testID="give-media">
                  {before.media}
                </Body>
              ) : null}
              <Body style={{ fontWeight: "600" }} testID="give-readers">
                {before.readers}
              </Body>
              <Muted>{g("give.notTold")}</Muted>
            </View>
          ) : null}
          {ready ? null : <Body testID="give-not-saved">{g("give.notSaved")}</Body>}
          {personIds.length > FRIEND_PROGRAMMES_A_DAY ? (
            <Body testID="give-too-many">
              {g("give.tooMany", { count: FRIEND_PROGRAMMES_A_DAY })}
            </Body>
          ) : null}
          {/* This app has the newest text it knows, and the server wants another. */}
          {errors.form === "training_friends_text" ? (
            <Body testID="give-old-app">{t("appTrainingFriends.consent.updateApp")}</Body>
          ) : (
            <FormError errors={errors} />
          )}
          {left.length > 0 ? (
            <Button
              label={g("give.confirm")}
              disabled={
                !online ||
                !ready ||
                personIds.length === 0 ||
                personIds.length > FRIEND_PROGRAMMES_A_DAY
              }
              busy={give.isPending}
              onPress={() =>
                give.mutate(
                  { clientId, personIds },
                  {
                    onSuccess: () => {
                      setChosen([]);
                      setClientId(randomUUID());
                    },
                  },
                )
              }
              testID="give-confirm"
            />
          ) : null}
          {lines.length > 0 ? (
            <Section title={g("given.toTitle")} testID="give-given">
              <GivenRows items={lines} canChange young={young} titled={false} />
            </Section>
          ) : null}
          {list.hasNextPage ? (
            <Button
              kind="secondary"
              label={t("common.loadMore")}
              busy={list.isFetchingNextPage}
              onPress={() => void list.fetchNextPage()}
              testID="give-more"
            />
          ) : null}
          <LinkButton
            label={g("given.title")}
            onPress={() => router.push("/my-training/friends/given")}
            testID="give-all-given"
          />
        </>
      )}
      <NeedsConnection />
    </Screen>
  );
}
