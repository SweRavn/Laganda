// SPDX-License-Identifier: AGPL-3.0-only
// One programme between friends (P3.38 part C): as it is offered, with "Lägg
// till", "Inte nu" and "Anmäl"; or as one gave it, with "Ta tillbaka". The
// guardians of somebody aged 13–17 read both. One that is taken back, reported
// or for somebody else is not found, and nothing says which. Never on the
// phone, nor its pictures and films: whoever adds it has a copy that is.
import { type FriendProgramme, personLabel } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  useAnswerFriendProgramme,
  useChangeGivenToFriend,
  useFriendProgramme,
} from "../../../../../api/friend-programmes.ts";
import { useMyWards } from "../../../../../api/queries.ts";
import { useTrainingFriends } from "../../../../../api/training-friends.ts";
import { FormError, formErrorsOf, useOnline } from "../../../../../components/form.tsx";
import {
  ReportFriendProgramme,
  useFromFriend,
} from "../../../../../components/friend-programmes.tsx";
import { Markdown } from "../../../../../components/markdown.tsx";
import { NotOnPhone } from "../../../../../components/programme-media.tsx";
import { ProgrammeSessions } from "../../../../../components/programme-sessions.tsx";
import { useIdParam } from "../../../../../components/route-id.ts";
import { FriendsGate, useInstead, useSure } from "../../../../../components/training-friends.tsx";
import {
  Body,
  Button,
  Heading,
  LinkButton,
  Muted,
  Screen,
  Section,
} from "../../../../../components/ui.tsx";
import { useSharingTexts } from "../../../../../components/workout-sharing.tsx";
import { useSession } from "../../../../../state/session.tsx";
import { useTheme } from "../../../../../theme.ts";
import NotFound from "../../../../+not-found.tsx";

export default function FriendProgrammeScreen() {
  const id = useIdParam("friendProgrammeId");
  if (!id) return <NotFound />;
  return (
    <FriendsGate>
      <Programme id={id} />
    </FriendsGate>
  );
}

function Programme({ id }: { id: string }) {
  const t = useTranslations("appFriendProgrammes");
  const online = useOnline();
  const texts = useSharingTexts();
  const from = useFromFriend();
  const { personId: me } = useSession();
  const found = useFriendProgramme(id);
  const mine = useTrainingFriends(null, found.data?.personId === me);
  const wards = useMyWards().data?.wards;
  const instead = useInstead(found, "friend-programme");
  const { data } = found;
  if (online && data === null) return <NotFound />;
  if (instead || !data) return instead;
  const self = data.personId === me;
  const child = self ? undefined : wards?.find((w) => w.person.id === data.personId)?.person;
  // For another than oneself it is a guardian who reads.
  const young = !self || mine.data?.guardiansRead !== false;
  const { given, friend, content } = data;
  return (
    <Screen
      testID="friend-programme-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <Heading>{data.title}</Heading>
      <Muted testID="friend-programme-who">
        {given ? t("given.to", { name: friend.name }) : from({ person: friend })}
      </Muted>
      <Muted>{t("given.on", { date: texts.date(data.givenAt) })}</Muted>
      {given ? null : (
        <Answer
          programme={data}
          child={child ? personLabel(child) : null}
          young={mine.data?.guardiansRead === true}
        />
      )}
      {content?.text ? <Markdown source={content.text} testID="programme-text" /> : null}
      {content ? (
        <NotOnPhone.Provider value={true}>
          <ProgrammeSessions content={content} media={data.media} fresh={found.fresh} />
        </NotOnPhone.Provider>
      ) : (
        <Body testID="friend-programme-past">{t("given.past")}</Body>
      )}
      {given && data.canChange ? <TakeBack programme={data} /> : null}
      {data.canReport ? (
        <ReportFriendProgramme id={id} copy={false} young={young} onSent={() => router.back()} />
      ) : null}
    </Screen>
  );
}

function TakeBack({ programme: { id, title, friend } }: { programme: FriendProgramme }) {
  const t = useTranslations("appFriendProgrammes.takeBack");
  const online = useOnline();
  const sure = useSure();
  const change = useChangeGivenToFriend();
  return (
    <>
      <Button
        kind="danger"
        label={t("title")}
        disabled={!online}
        busy={change.isPending}
        onPress={() =>
          sure(t("from", { title, name: friend.name }), t("text"), t("title"), () =>
            change.mutate({ kind: "takeBack", id }, { onSuccess: () => router.back() }),
          )
        }
        testID="friend-programme-take-back"
      />
      <FormError errors={formErrorsOf(change.error)} />
    </>
  );
}

/** "Lägg till" and "Inte nu"; or that it is added, and a newer version of it. */
function Answer({
  programme: { id, revision, state, programmeId, newer, canAnswer },
  child,
  young,
}: {
  programme: FriendProgramme;
  /** For a guardian: whose answer it is. */
  child: string | null;
  young: boolean;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const answer = useAnswerFriendProgramme(id);
  const [done, setDone] = useState<"added" | "newer" | null>(null);
  const added = state === "added";
  const add = (label: string) => (
    <Button
      label={label}
      disabled={!online}
      busy={answer.isPending && answer.variables.kind === "add"}
      onPress={() =>
        answer.mutate(
          { kind: "add", revision },
          { onSuccess: () => setDone(added ? "newer" : "added") },
        )
      }
      testID="friend-programme-add"
    />
  );
  return (
    <Section testID="friend-programme-answer">
      <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
        {added ? (
          <>
            <Body testID="friend-programme-added">
              {t(
                done === "newer"
                  ? "givenProgrammes.newer.done"
                  : done === "added"
                    ? "givenProgrammes.mine.added"
                    : "givenProgrammes.mine.alreadyAdded",
              )}
            </Body>
            {programmeId ? (
              <LinkButton
                label={t(
                  canAnswer ? "givenProgrammes.mine.openCopy" : "givenProgrammes.mine.openCopyWard",
                )}
                onPress={() => router.push(`/my-training/programmes/${programmeId}`)}
                testID="friend-programme-open-copy"
              />
            ) : null}
            {newer ? (
              <View style={{ gap: theme.space(2) }} testID="friend-programme-newer">
                <Body style={{ fontWeight: "600" }}>{t("givenProgrammes.newer.this")}</Body>
                <Muted>
                  {t(canAnswer ? "givenProgrammes.newer.text" : "givenProgrammes.newer.textWard")}
                </Muted>
                {canAnswer ? (
                  <>
                    <Muted>{t("givenProgrammes.newer.useText")}</Muted>
                    {add(t("givenProgrammes.newer.use"))}
                  </>
                ) : null}
              </View>
            ) : null}
          </>
        ) : canAnswer ? (
          <>
            <Body>{t("appFriendProgrammes.answer.free")}</Body>
            {young ? <Muted>{t("appFriendProgrammes.answer.readersYoung")}</Muted> : null}
            {state === "put_aside" ? (
              <Muted testID="friend-programme-put-aside">
                {t("appFriendProgrammes.answer.putAside")}
              </Muted>
            ) : null}
            {add(t("givenProgrammes.mine.add"))}
            {state === "put_aside" ? null : (
              <Button
                kind="secondary"
                label={t("givenProgrammes.mine.notNow")}
                disabled={!online}
                busy={answer.isPending && answer.variables.kind === "putAside"}
                onPress={() => answer.mutate({ kind: "putAside" })}
                testID="friend-programme-not-now"
              />
            )}
          </>
        ) : child ? (
          <Body testID="friend-programme-child-answers">
            {t("givenProgrammes.mine.childAnswers", { name: child })}
          </Body>
        ) : null}
        <FormError errors={formErrorsOf(answer.error)} />
      </View>
    </Section>
  );
}
