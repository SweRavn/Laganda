// SPDX-License-Identifier: AGPL-3.0-only
// One training programme (P3.38): its sessions by week and day, each with its
// exercises, and "Starta passet". What was written here is shown at once; if
// it was changed on another device too, both are shown and the person chooses.
import { type FriendProgrammeOrigin, personLabel, type ProgrammeOrigin } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import { isCopy } from "../../../../api/programme-outbox.ts";
import { useMyWards } from "../../../../api/queries.ts";
import { useFriendsOn, useTrainingFriends } from "../../../../api/training-friends.ts";
import {
  type ProgrammeView,
  useProgramme,
  useProgrammeActions,
} from "../../../../api/training-programmes.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import {
  Choice,
  FormError,
  formErrorsOf,
  useFieldMessage,
  useOnline,
} from "../../../../components/form.tsx";
import { ReportFriendProgramme, useFromFriend } from "../../../../components/friend-programmes.tsx";
import { AboutGiven, ReportGiven, useFrom } from "../../../../components/given-programmes.tsx";
import { Markdown } from "../../../../components/markdown.tsx";
import { ProgrammeSessions } from "../../../../components/programme-sessions.tsx";
import { useSessionsDone } from "../../../../components/programmes.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Body,
  Button,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useSharingTexts } from "../../../../components/workout-sharing.tsx";
import { useSession } from "../../../../state/session.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function ProgrammeScreen() {
  const programmeId = useIdParam("programmeId");
  if (!programmeId) return <NotFound />;
  return <Programme id={programmeId} />;
}

type Version = "mine" | "theirs";

function Programme({ id }: { id: string }) {
  const t = useTranslations();
  const online = useOnline();
  const { personId: me, viewingAs } = useSession();
  const found = useProgramme(id);
  const { remove, discard } = useProgrammeActions();
  const [version, setVersion] = useState<Version>("mine");
  const { view } = found;
  const done = useSessionsDone(view);
  const friendsOn = useFriendsOn() === true;
  if (!view) {
    if (found.isError)
      return (
        <Screen>
          <ErrorView error={found.error} onRetry={() => void found.refetch()} />
        </Screen>
      );
    // Read and not there: deleted, or not for this reader any more.
    if (found.data === null) return <NotFound />;
    return <Loading label={t("common.loading")} />;
  }
  const { server, unsent } = view;
  // What a leader gave (part B): read, done and deleted here, never changed.
  const given = server?.given ?? null;
  // And what a friend gave (part C).
  const fromFriend = server?.fromFriend ?? null;
  const copy = server !== null && isCopy(server);
  // Somebody under 13, whose guardians see everything, has no friends here.
  const mayGive =
    friendsOn &&
    server !== null &&
    !copy &&
    !viewingAs &&
    view.personId === me &&
    server.audience !== "guardians";
  const canManage = view.canManage && unsent?.conflict !== true;
  const both = unsent?.conflict === true && server !== null;
  const content = both && version === "theirs" ? server.content : view.content;
  const audience =
    server?.audience === "guardians" ? "guardians" : server?.audience === "self" ? "self" : null;
  const removeQuestion = [
    t(
      fromFriend
        ? "appFriendProgrammes.copy.remove"
        : given
          ? given.toOne
            ? "givenProgrammes.copy.removeOne"
            : "givenProgrammes.copy.removeGroup"
          : "trainingProgrammes.removeQuestion",
    ),
    // What friends have stays with them, whether anything was given or not.
    ...(mayGive ? [t("appFriendProgrammes.give.stays")] : []),
  ].join(" ");
  // For another than whoever is asked for by "viewing as" the workout says whose it is.
  const workoutFor = view.personId === (viewingAs ?? me) ? null : view.personId;
  const ask = () =>
    Alert.alert(t("trainingProgrammes.remove"), removeQuestion, [
      { text: t("mobile.cancelAction"), style: "cancel" },
      {
        text: t("trainingProgrammes.remove"),
        style: "destructive",
        onPress: () => {
          const gone = unsent?.id ?? server?.id;
          // Never sent: there is nothing to delete anywhere else.
          if (gone) return remove.mutate(gone, { onSuccess: () => router.back() });
          discard(view.key);
          router.back();
        },
      },
    ]);
  const needsServer = server !== null || unsent?.id != null;
  return (
    <Screen
      testID="programme-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <DataAge updatedAt={server ? found.dataUpdatedAt : 0} />
      <Heading>{content.title}</Heading>
      {given ? <Given given={given} self={view.personId === me} /> : null}
      {fromFriend ? <FromFriend origin={fromFriend} self={view.personId === me} /> : null}
      {unsent ? <Unsent view={view} version={version} onVersion={setVersion} /> : null}
      {content.text ? <Markdown source={content.text} testID="programme-text" /> : null}
      <ProgrammeSessions
        key={version}
        content={content}
        media={server?.media ?? []}
        fresh={found.fresh}
        // When it was done is not a guardian's to know from 13: then nothing is said of it.
        done={view.canManage ? done : null}
        onStart={
          canManage
            ? (session) => {
                const query = new URLSearchParams({
                  programmeId: view.key,
                  sessionId: session.id,
                  ...(workoutFor ? { personId: workoutFor } : {}),
                });
                router.push(`/my-training/new?${query.toString()}`);
              }
            : null
        }
      />
      {canManage ? (
        <>
          {copy ? (
            <Muted testID="programme-fixed">
              {t(given ? "givenProgrammes.copy.fixed" : "appFriendProgrammes.copy.fixed")}
            </Muted>
          ) : (
            <Button
              kind="secondary"
              label={t("trainingProgrammes.edit")}
              onPress={() => router.push(`/my-training/programmes/edit/${view.key}`)}
              testID="programme-edit"
            />
          )}
          {mayGive ? (
            <>
              <Button
                kind="secondary"
                label={t("appFriendProgrammes.give.title")}
                onPress={() => router.push(`/my-training/programmes/give/${server.id}`)}
                testID="programme-give"
              />
              <Muted>{t("appFriendProgrammes.give.hint")}</Muted>
            </>
          ) : null}
          <Button
            kind="danger"
            label={t("trainingProgrammes.remove")}
            disabled={needsServer && !online}
            busy={remove.isPending}
            onPress={ask}
            testID="programme-remove"
          />
          {needsServer && !online ? <Muted>{t("mobile.needsConnection")}</Muted> : null}
          <FormError errors={formErrorsOf(remove.error)} />
        </>
      ) : null}
      {given ? (
        <>
          {given.toOne ? <OnlyTwo personId={view.personId} /> : null}
          <ReportGiven
            givenId={given.givenProgrammeId}
            copyId={server!.id}
            onSent={() => router.back()}
          />
        </>
      ) : server ? (
        <Muted testID="programme-audience">
          {t(
            audience === "guardians"
              ? "trainingProgrammes.app.seenByGuardians"
              : audience === "self"
                ? fromFriend
                  ? "appFriendProgrammes.copy.seenBySelf"
                  : "trainingProgrammes.app.seenBySelf"
                : "trainingProgrammes.introLimited",
          )}
        </Muted>
      ) : null}
      {fromFriend?.friendProgrammeId && friendsOn ? (
        <ReportCopy
          id={fromFriend.friendProgrammeId}
          self={view.personId === me}
          onSent={() => router.back()}
        />
      ) : null}
    </Screen>
  );
}

/** "Anmäl" on a copy of what a friend gave: who gets it depends on their age. */
function ReportCopy({ id, self, onSent }: { id: string; self: boolean; onSent: () => void }) {
  const mine = useTrainingFriends(null, self);
  // For another than oneself it is a guardian who reads.
  const young = !self || mine.data?.guardiansRead !== false;
  return <ReportFriendProgramme id={id} copy young={young} onSent={onSent} />;
}

/** Whose it was, while that is said, and the friend's newer version, which nobody has to take. */
function FromFriend({ origin, self }: { origin: FriendProgrammeOrigin; self: boolean }) {
  const t = useTranslations();
  const theme = useTheme();
  const texts = useSharingTexts();
  const from = useFromFriend();
  const online = useOnline();
  const { friendProgrammeId, newer, givenAt } = origin;
  return (
    <>
      <Muted testID="programme-from">
        {[from(origin), t("appFriendProgrammes.given.on", { date: texts.date(givenAt) })].join(
          " · ",
        )}
      </Muted>
      {newer && friendProgrammeId ? (
        <Section title={t("givenProgrammes.newer.title")} testID="programme-newer">
          <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
            <Body>{t(self ? "givenProgrammes.newer.text" : "givenProgrammes.newer.textWard")}</Body>
            <Button
              kind="secondary"
              label={t("givenProgrammes.newer.show")}
              disabled={!online}
              onPress={() => router.push(`/my-training/friends/programmes/${friendProgrammeId}`)}
              testID="programme-newer-show"
            />
          </View>
        </Section>
      ) : null}
    </>
  );
}

/** Who wrote it, and the leader's newer version, which nobody has to take. */
function Given({ given, self }: { given: ProgrammeOrigin; self: boolean }) {
  const t = useTranslations("givenProgrammes");
  const theme = useTheme();
  const from = useFrom();
  const { givenProgrammeId, newer } = given;
  return (
    <>
      <Muted testID="programme-from">{from(given)}</Muted>
      <AboutGiven origin={given} givenAt={given.givenAt} />
      {newer && givenProgrammeId ? (
        <Section title={t("newer.title")} testID="programme-newer">
          <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
            <Body>{t(self ? "newer.text" : "newer.textWard")}</Body>
            <Button
              kind="secondary"
              label={t("newer.show")}
              onPress={() => router.push(`/my-training/given/${givenProgrammeId}`)}
              testID="programme-newer-show"
            />
          </View>
        </Section>
      ) : null}
    </>
  );
}

/** Who can read one that is for one person. */
function OnlyTwo({ personId }: { personId: string }) {
  const t = useTranslations("givenProgrammes.mine");
  const { personId: me } = useSession();
  const ward = useMyWards().data?.wards.find((w) => w.person.id === personId)?.person;
  if (personId !== me && !ward) return null;
  return (
    <Muted testID="programme-only-two">
      {personId === me ? t("onlyTwo") : t("onlyTwoWard", { name: personLabel(ward!) })}
    </Muted>
  );
}

/** What was written here and is not saved yet, and what the person has to decide. */
function Unsent({
  view: { key, unsent, server },
  version,
  onVersion,
}: {
  view: ProgrammeView;
  version: Version;
  onVersion: (version: Version) => void;
}) {
  const t = useTranslations("trainingProgrammes.app");
  const common = useTranslations("common");
  const theme = useTheme();
  const message = useFieldMessage();
  const { choose, discard, asNew } = useProgrammeActions();
  if (!unsent) return null;
  if (unsent.conflict && server) {
    return (
      <Section title={t("conflict.title")} testID="programme-conflict">
        <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
          <Body>{t("conflict.text")}</Body>
          <Choice<Version>
            label={t("conflict.show")}
            name="programme-version"
            value={version}
            onChange={onVersion}
            options={[
              { value: "mine", label: t("conflict.mine") },
              { value: "theirs", label: t("conflict.theirs") },
            ]}
          />
          <Button
            label={t(version === "mine" ? "conflict.keepMine" : "conflict.useTheirs")}
            onPress={() => {
              choose(key, version);
              onVersion("mine");
            }}
            testID="programme-choose"
          />
        </View>
      </Section>
    );
  }
  if (unsent.refused === "not_found") {
    return (
      <Section title={t("gone.title")} testID="programme-gone">
        <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
          <Body>{t("gone.text")}</Body>
          <Button
            label={t("gone.asNew")}
            onPress={() => router.replace(`/my-training/programmes/${asNew(key)}`)}
            testID="programme-as-new"
          />
          <Button
            kind="danger"
            label={t("discard")}
            onPress={() => {
              discard(key);
              router.back();
            }}
            testID="programme-discard"
          />
        </View>
      </Section>
    );
  }
  if (!unsent.refused) return <Muted testID="programme-waiting">{t("waiting")}</Muted>;
  return (
    <>
      <Muted testID="programme-refused">{t("refused", { why: message(unsent.refused) })}</Muted>
      <Button
        kind="secondary"
        label={common("retry")}
        onPress={() => choose(key, "mine")}
        testID="programme-again"
      />
      {/* A new one that was never received is deleted instead. */}
      {server ? (
        <LinkButton label={t("discard")} onPress={() => discard(key)} testID="programme-discard" />
      ) : null}
    </>
  );
}
