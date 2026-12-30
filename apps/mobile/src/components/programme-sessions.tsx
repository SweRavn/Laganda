// SPDX-License-Identifier: AGPL-3.0-only
// The sessions of a training programme by week and day (P3.38), each with its
// exercises: of one's own, a copy, or one that a leader has given.
import type { ProgrammeContent, ProgrammeSession, TrainingMedia } from "@laganda/shared";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import type { FreshMedia } from "../api/training-programmes.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { Markdown } from "./markdown.tsx";
import { usePlannedSets } from "./planned-sets.ts";
import {
  ExerciseGuide,
  exercisesOf,
  hasGuide,
  sessionsByWeek,
  useProgrammeLabels,
} from "./programmes.tsx";
import { Body, Button, EmptyState, Heading, Muted, Row, Section } from "./ui.tsx";

/** All sessions are open in a short programme; in a long one the next to do. */
const OPEN_ALL = 3;

export function ProgrammeSessions({
  content,
  media,
  fresh,
  done = null,
  onStart = null,
}: {
  content: ProgrammeContent;
  media: readonly TrainingMedia[];
  fresh?: FreshMedia | undefined;
  /** When each was done; null where that is not the reader's to know, or there is nothing to say. */
  done?: ((sessionId: string) => Date | null) | null;
  onStart?: ((session: ProgrammeSession) => void) | null;
}) {
  const t = useTranslations();
  const labels = useProgrammeLabels();
  const weeks = sessionsByWeek(content.sessions);
  const inOrder = weeks.flatMap((w) => w.sessions);
  const time = (s: ProgrammeSession) => done?.(s.id)?.getTime() ?? 0;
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
          fresh={fresh}
          lastDone={done ? done(session.id) : undefined}
          initiallyOpen={inOrder.length <= OPEN_ALL || session === next}
          onStart={onStart ? () => onStart(session) : null}
        />
      ))}
    </View>
  ));
}

function Session({
  session,
  media,
  fresh,
  lastDone,
  initiallyOpen,
  onStart,
}: {
  session: ProgrammeSession;
  media: readonly TrainingMedia[];
  fresh: FreshMedia | undefined;
  /** Null: never; undefined: not said. */
  lastDone: Date | null | undefined;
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
        {lastDone === undefined ? null : (
          <Muted testID="session-last-done">
            {lastDone
              ? t("trainingProgrammes.lastDone", {
                  date: format.dateTime(lastDone, { dateStyle: "medium" }),
                })
              : t("trainingProgrammes.notDone")}
          </Muted>
        )}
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
            {hasGuide(exercise) ? (
              <ExerciseGuide exercise={exercise} media={media} fresh={fresh} />
            ) : null}
          </Row>
        ))}
      </View>
    </Section>
  );
}
