// SPDX-License-Identifier: AGPL-3.0-only
// One training programme (P3.38): its sessions by week and day, each with its
// exercises, and "Starta passet". What was written here is shown at once; if
// it was changed on another device too, both are shown and the person chooses.
import type { ProgrammeContent, ProgrammeSession, TrainingMedia } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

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
import { Markdown } from "../../../../components/markdown.tsx";
import { usePlannedSets } from "../../../../components/planned-sets.ts";
import {
  ExerciseGuide,
  exercisesOf,
  hasGuide,
  sessionsByWeek,
  useProgrammeLabels,
  useSessionsDone,
} from "../../../../components/programmes.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Body,
  Button,
  EmptyState,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useFormatter } from "../../../../i18n/use-formatter.ts";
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
  const both = unsent?.conflict === true && server !== null;
  const content = both && version === "theirs" ? server.content : view.content;
  const audience =
    server?.audience === "guardians" ? "guardians" : server?.audience === "self" ? "self" : null;
  const ask = () =>
    Alert.alert(t("trainingProgrammes.remove"), t("trainingProgrammes.removeQuestion"), [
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
      {unsent ? <Unsent view={view} version={version} onVersion={setVersion} /> : null}
      {content.text ? <Markdown source={content.text} testID="programme-text" /> : null}
      <Sessions
        key={version}
        view={view}
        content={content}
        media={server?.media ?? []}
        // For another than whoever is asked for by "viewing as" the workout says whose it is.
        workoutFor={view.personId === (viewingAs ?? me) ? null : view.personId}
        canStart={view.canManage && !both}
      />
      {view.canManage && !both ? (
        <>
          <Button
            kind="secondary"
            label={t("trainingProgrammes.edit")}
            onPress={() => router.push(`/my-training/programmes/edit/${view.key}`)}
            testID="programme-edit"
          />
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
      {server ? (
        <Muted testID="programme-audience">
          {t(
            audience === "guardians"
              ? "trainingProgrammes.app.seenByGuardians"
              : audience === "self"
                ? "trainingProgrammes.app.seenBySelf"
                : "trainingProgrammes.introLimited",
          )}
        </Muted>
      ) : null}
    </Screen>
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

/** All sessions are open in a short programme; in a long one the next to do. */
const OPEN_ALL = 3;

function Sessions({
  view,
  content,
  media,
  workoutFor,
  canStart,
}: {
  view: ProgrammeView;
  content: ProgrammeContent;
  media: readonly TrainingMedia[];
  workoutFor: string | null;
  canStart: boolean;
}) {
  const t = useTranslations();
  const labels = useProgrammeLabels();
  const done = useSessionsDone(view);
  const weeks = sessionsByWeek(content.sessions);
  const inOrder = weeks.flatMap((w) => w.sessions);
  const time = (s: ProgrammeSession) => done(s.id)?.getTime() ?? 0;
  const next = inOrder.reduce<ProgrammeSession | undefined>(
    (best, s) => (best && time(best) <= time(s) ? best : s),
    undefined,
  );
  if (inOrder.length === 0) {
    return <EmptyState title={t("trainingProgrammes.sessionCount", { count: 0 })} />;
  }
  return weeks.map(({ week, sessions }) => (
    <View key={week ?? "any"} style={{ gap: 12 }} testID="programme-week">
      {weeks.length > 1 || week !== null ? <Heading level={2}>{labels.week(week)}</Heading> : null}
      {sessions.map((session) => (
        <Session
          key={session.id}
          session={session}
          media={media}
          lastDone={done(session.id)}
          initiallyOpen={inOrder.length <= OPEN_ALL || session === next}
          onStart={
            canStart
              ? () => {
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
      ))}
    </View>
  ));
}

function Session({
  session,
  media,
  lastDone,
  initiallyOpen,
  onStart,
}: {
  session: ProgrammeSession;
  media: readonly TrainingMedia[];
  lastDone: Date | null;
  initiallyOpen: boolean;
  onStart: (() => void) | null;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const labels = useProgrammeLabels();
  const planned = usePlannedSets();
  const exercises = exercisesOf(session);
  return (
    <Section
      title={session.title}
      collapsible
      initiallyCollapsed={!initiallyOpen}
      testID={`session-${session.id}`}
    >
      <View style={{ paddingVertical: theme.space(3), gap: theme.space(2) }}>
        <Muted>{labels.when(session)}</Muted>
        <Muted testID="session-last-done">
          {lastDone
            ? t("trainingProgrammes.lastDone", {
                date: format.dateTime(lastDone, { dateStyle: "medium" }),
              })
            : t("trainingProgrammes.notDone")}
        </Muted>
        {session.text ? <Markdown source={session.text} /> : null}
        {onStart ? (
          <Button
            label={t("trainingProgrammes.start")}
            accessibilityLabel={`${t("trainingProgrammes.start")}: ${session.title}`}
            onPress={onStart}
            testID="session-start"
          />
        ) : null}
        {exercises.map((exercise, i) => (
          <Row key={exercise.id} last={i === exercises.length - 1} testID="programme-exercise">
            <Body style={{ fontWeight: "600" }}>{exercise.name}</Body>
            {exercise.sets.length > 0 ? <Body>{planned.text(exercise.sets)}</Body> : null}
            {hasGuide(exercise) ? <ExerciseGuide exercise={exercise} media={media} /> : null}
          </Row>
        ))}
      </View>
    </Section>
  );
}
