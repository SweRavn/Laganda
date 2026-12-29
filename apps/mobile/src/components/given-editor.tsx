// SPDX-License-Identifier: AGPL-3.0-only
// A leader writes a programme for a team or for one person, or changes one
// that is given (P3.38 part B), with the editor of one's own programmes. It is
// given or changed with one button and only with coverage: people are told.
import { router } from "expo-router";
import { type ReactNode, useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  changedElsewhere,
  changeDraft,
  type DraftStore,
  type Giving,
  newDraft,
  ON_PHONE,
  useDraftsInMemory,
  useGive,
  useGivenProgramme,
} from "../api/given-programmes.ts";
import { useGroup } from "../api/queries.ts";
import { useProgrammes } from "../api/training-programmes.ts";
import NotFound from "../app/+not-found.tsx";
import { useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import { ErrorView } from "./error-view.tsx";
import { Choice } from "./form.tsx";
import { OnePersonRules } from "./given-list.tsx";
import { type GivenEditing, type Origin, ProgrammeEditor } from "./programme-editor.tsx";
import { ProgrammeSessions } from "./programme-sessions.tsx";
import { Body, Button, Heading, LinkButton, Loading, Muted, Screen, Section } from "./ui.tsx";

/** The pictures and films are kept in the leader's own "Min träning", which takes a yes. */
function useOwnMedia(): { canAddMedia: boolean | undefined; without: ReactNode } {
  const t = useTranslations("givenProgrammes");
  const { personId: me } = useSession();
  return {
    canAddMedia: useProgrammes(me ?? "").data?.canAddMedia,
    without: (
      <>
        <Muted testID="given-media-needs-training">{t("leader.mediaNeedsTraining")}</Muted>
        <LinkButton
          label={t("mine.toTraining")}
          onPress={() => router.push("/my-training?back=1")}
          testID="given-media-to-training"
        />
      </>
    ),
  };
}

/** A new one. */
export function WriteGiven({ to }: { to: Exclude<Giving["to"], { kind: "change" }> }) {
  const t = useTranslations();
  const { personId: me } = useSession();
  const { groupId } = to;
  const group = useGroup(groupId);
  const { canAddMedia, without } = useOwnMedia();
  const draftKey = newDraft(to.kind, groupId, to.kind === "person" ? to.personId : "");
  const give = useGive(ON_PHONE, draftKey);
  if (!group.data)
    return group.isError ? (
      <ErrorView error={group.error} onRetry={() => void group.refetch()} />
    ) : (
      <Loading label={t("common.loading")} />
    );
  const given: GivenEditing = {
    clubId: group.data.clubId,
    drafts: ON_PHONE,
    draftKey,
    label: t("givenProgrammes.leader.give"),
    send: ({ clientId, content }, done) =>
      give.mutate(
        { to, clientId, content },
        {
          onSuccess: (id) => {
            done();
            router.replace(`/my-training/given/${id}?done=given`);
          },
        },
      ),
    busy: give.isPending,
    error: give.error,
    replaces: false,
    withoutMedia: without,
  };
  return (
    <>
      {to.kind === "person" ? (
        <OnePersonRules />
      ) : (
        <Muted>{t("givenProgrammes.leader.groupIntro")}</Muted>
      )}
      <ProgrammeEditor
        start={null}
        personId={me ?? ""}
        media={[]}
        canAddMedia={canAddMedia}
        given={given}
        onSaved={() => undefined}
      />
    </>
  );
}

/** One that is given, from how it was when the editor opened. */
export function ChangeGiven({ id }: { id: string }) {
  const t = useTranslations();
  const inMemory = useDraftsInMemory();
  const found = useGivenProgramme(id);
  const [view, setView] = useState(found.data);
  if (!view && found.data) setView(found.data);
  // Gone, or not one's own to change any more: nothing of it stays on the screen.
  if (found.data === null || (view && !view.canChange)) return <NotFound />;
  if (!view)
    return found.isError ? (
      <Screen>
        <ErrorView error={found.error} onRetry={() => void found.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  // What is read of one for one person is never written to the phone.
  return (
    <Change opened={view} now={found.data ?? view} drafts={view.toOne ? inMemory : ON_PHONE} />
  );
}

type Opened = NonNullable<ReturnType<typeof useGivenProgramme>["data"]>;

function Change({ opened, now, drafts }: { opened: Opened; now: Opened; drafts: DraftStore }) {
  const t = useTranslations();
  const theme = useTheme();
  const { personId: me } = useSession();
  const { canAddMedia, without } = useOwnMedia();
  const { id, toOne } = opened;
  const draftKey = changeDraft(id);
  const [start] = useState<Origin>(() => ({
    key: id,
    id,
    clientId: id,
    base: opened.revision,
    from: opened.content,
  }));
  const give = useGive(drafts, draftKey);
  const [version, setVersion] = useState<"mine" | "theirs">("mine");
  // Stays until it is saved: another try is against what is there now.
  const [conflict, setConflict] = useState(false);
  if (!conflict && changedElsewhere(give.error)) setConflict(true);
  const given: GivenEditing = {
    clubId: opened.clubId,
    drafts,
    draftKey,
    label: t(conflict ? "trainingProgrammes.app.conflict.keepMine" : "common.save"),
    send: ({ base, ...written }, done) =>
      give.mutate(
        { to: { kind: "change", id, revision: conflict ? now.revision : (base ?? 1) }, ...written },
        {
          onSuccess: () => {
            done();
            router.back();
          },
        },
      ),
    busy: give.isPending,
    error: conflict && changedElsewhere(give.error) ? null : give.error,
    replaces: conflict,
    withoutMedia: without,
  };
  const theirs = conflict && version === "theirs";
  return (
    <Screen testID="given-edit-screen">
      {toOne ? <OnePersonRules /> : null}
      {toOne ? <Muted>{t("givenProgrammesApp.draftNotKept")}</Muted> : null}
      <Body>{t("givenProgrammes.leader.changeText")}</Body>
      <Muted>{t("givenProgrammes.leader.changeNotice")}</Muted>
      {conflict ? (
        <Section title={t("trainingProgrammes.app.conflict.title")} testID="given-conflict">
          <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
            <Body>{t("trainingProgrammes.app.conflict.text")}</Body>
            <Choice<"mine" | "theirs">
              label={t("trainingProgrammes.app.conflict.show")}
              name="given-version"
              value={version}
              onChange={setVersion}
              options={[
                { value: "mine", label: t("trainingProgrammes.app.conflict.mine") },
                { value: "theirs", label: t("trainingProgrammes.app.conflict.theirs") },
              ]}
            />
          </View>
        </Section>
      ) : null}
      {theirs ? (
        <>
          <Heading level={2}>{now.content.title}</Heading>
          <ProgrammeSessions content={now.content} media={now.media} />
          <Button
            label={t("trainingProgrammes.app.conflict.useTheirs")}
            onPress={() => {
              drafts.drop(draftKey);
              router.back();
            }}
            testID="given-use-theirs"
          />
        </>
      ) : null}
      {/* Hidden and not taken away: what is typed stays in it. */}
      <View style={{ display: theirs ? "none" : "flex" }}>
        <ProgrammeEditor
          start={start}
          personId={me ?? ""}
          media={now.media}
          canAddMedia={canAddMedia}
          given={given}
          onSaved={() => router.back()}
        />
      </View>
    </Screen>
  );
}
