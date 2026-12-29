// SPDX-License-Identifier: AGPL-3.0-only
// What a training programme says in the app (P3.38): its sessions by week and
// day, and how an exercise is done, in the programme and during the session.
import { weekdayName } from "@laganda/i18n";
import {
  hasExercises,
  type ProgrammeExercise,
  type ProgrammeSession,
  type TrainingMedia,
  videoHost,
} from "@laganda/shared";
import { Linking, View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { usePendingWrites } from "../api/outbox.ts";
import type { FreshMedia, ProgrammeView } from "../api/training-programmes.ts";
import { useTheme } from "../theme.ts";
import { Markdown } from "./markdown.tsx";
import { useTrainingLabels } from "./my-training.tsx";
import { ProgrammeMedia } from "./programme-media.tsx";
import { LinkButton } from "./ui.tsx";

/** The sessions of every week first, then week by week; within one by day, those of any day last. */
export function sessionsByWeek(
  sessions: readonly ProgrammeSession[],
): { week: number | null; sessions: ProgrammeSession[] }[] {
  const weeks = [...new Set(sessions.map((s) => s.week))].sort((a, b) => (a ?? 0) - (b ?? 0));
  return weeks.map((week) => ({
    week,
    sessions: sessions
      .filter((s) => s.week === week)
      // Stable: those of the same day keep the order they were given.
      .sort((a, b) => (a.weekday ?? 8) - (b.weekday ?? 8)),
  }));
}

/** The latest time each session was done, with the workouts that wait for the network. */
export function useSessionsDone(
  programme: ProgrammeView | null,
): (sessionId: string) => Date | null {
  const waiting = usePendingWrites();
  const ids = [programme?.key, programme?.server?.id, programme?.clientId];
  const done = new Map<string, number>();
  const add = (sessionId: string, at: string) =>
    done.set(sessionId, Math.max(done.get(sessionId) ?? 0, Date.parse(at)));
  for (const { sessionId, startedAt } of programme?.server?.done ?? []) add(sessionId, startedAt);
  for (const write of waiting) {
    const of = write.kind === "workout" ? write.workout.programme : null;
    if (write.kind === "workout" && of && ids.includes(of.programmeId)) {
      add(of.sessionId, write.workout.startedAt);
    }
  }
  return (sessionId) => {
    const at = done.get(sessionId);
    return at === undefined ? null : new Date(at);
  };
}

export function useProgrammeLabels() {
  const t = useTranslations();
  const locale = useLocale();
  const { formName } = useTrainingLabels();
  const week = (number: number | null) =>
    number === null
      ? t("trainingProgrammes.anyWeek")
      : t("trainingProgrammes.weekNumber", { week: number });
  const day = (weekday: number | null) => {
    if (weekday === null) return t("trainingProgrammes.fields.anyDay");
    const name = weekdayName(locale, weekday);
    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
  };
  return {
    week,
    day,
    /** "Måndag · Gym" under the session's name. */
    when: (session: Pick<ProgrammeSession, "weekday" | "form">) =>
      [...(session.weekday === null ? [] : [day(session.weekday)]), formName(session.form)].join(
        " · ",
      ),
  };
}

export const exercisesOf = (session: ProgrammeSession): ProgrammeExercise[] =>
  hasExercises(session.form) ? session.exercises : [];

/** Whether there is anything to open about how it is done. */
export const hasGuide = (exercise: ProgrammeExercise): boolean =>
  exercise.text !== "" || exercise.media.length > 0 || exercise.links.length > 0;

/** How an exercise is done: its text, pictures, films and links. */
export function ExerciseGuide({
  exercise,
  media,
  fresh,
}: {
  exercise: ProgrammeExercise;
  media: readonly TrainingMedia[];
  /** For what a leader gave (ProgrammeMedia). */
  fresh?: FreshMedia | undefined;
}) {
  const t = useTranslations();
  const theme = useTheme();
  return (
    <View style={{ gap: theme.space(2) }} testID="exercise-guide">
      {exercise.text ? <Markdown source={exercise.text} /> : null}
      {exercise.media.map((ref) => (
        <ProgrammeMedia
          key={ref.mediaId}
          media={ref}
          known={media.find((m) => m.id === ref.mediaId)}
          fresh={fresh}
        />
      ))}
      {exercise.links.map((link, i) => (
        <LinkButton
          key={i}
          label={link.caption ?? t("training.video", { host: videoHost(link.url) })}
          onPress={() => void Linking.openURL(link.url)}
          testID="exercise-link"
        />
      ))}
    </View>
  );
}
