// SPDX-License-Identifier: AGPL-3.0-only
// One's own training programmes (P3.38 part A, ADR 0100), on the server: a
// programme as it is read, and the form it is written in (programme-form.tsx).
import {
  type ProgrammeContent,
  type ProgrammeExercise,
  type ProgrammeSession,
  type TrainingProgramme,
  videoHost,
} from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { foldClass, LinkButton, TextLink } from "@laganda/ui/links";

import { Markdown } from "./markdown.tsx";
import { mediaTexts, programmeLabels } from "./programme-labels.ts";
import { ProgrammeMedia } from "./programme-media.tsx";
import { byWeek } from "./programme-sets.ts";

type Labels = Awaited<ReturnType<typeof programmeLabels>>;

/** With more sessions than this, each one's exercises are opened by themselves. */
const OPEN_SESSIONS = 3;

/** What is shown of a programme: one's own, or one that is only read. */
export type ReadProgramme = Pick<TrainingProgramme, "id" | "content" | "media"> & {
  /** Absent: nothing is said about what was done (P3.38 part B). */
  done?: TrainingProgramme["done"];
  canManage?: boolean;
};

/** A copy without its pictures and films, where they are not shown. */
export const withoutPictures = (content: ProgrammeContent): ProgrammeContent => ({
  ...content,
  sessions: content.sessions.map((s) => ({
    ...s,
    exercises: s.exercises.map((e) => ({ ...e, media: [] })),
  })),
});

/** The sessions by week and day, each with a button that starts it. */
export async function ProgrammeSessions({
  programme,
  timeZone,
  person,
  mediaFrom,
}: {
  programme: ReadProgramme;
  timeZone: string;
  /** Whose, when it is not one's own. */
  person: string | null;
  /** The address new addresses of its pictures are asked for at, when they are somebody else's. */
  mediaFrom?: string;
}) {
  const labels = await programmeLabels();
  const { t, locale, formName, weekdays } = labels;
  const { sessions } = programme.content;
  if (sessions.length === 0)
    return (
      <p className="text-muted" data-testid="programme-empty">
        {t("trainingProgrammes.web.noSessions")}
      </p>
    );
  const done = programme.done
    ? new Map(programme.done.map((d) => [d.sessionId, d.startedAt]))
    : null;
  const weeks = byWeek(sessions);
  // Nothing has been put in a week: there is nothing to say about weeks.
  const plain = weeks.length === 1 && weeks[0]!.week === null;
  const [Session, Exercise] = plain ? (["h2", "h3"] as const) : (["h3", "h4"] as const);
  const start = (session: ProgrammeSession) => {
    const query = new URLSearchParams({ programme: programme.id, session: session.id });
    if (person) query.set("person", person);
    return `/me/training/new?${query}`;
  };
  const list = (inWeek: readonly ProgrammeSession[]) => (
    <ul className="space-y-4">
      {inWeek.map((session) => {
        const last = done?.get(session.id);
        const exercises = (
          <ol className="space-y-5">
            {session.exercises.map((exercise) => (
              <li key={exercise.id} data-testid="programme-exercise">
                <Exercise className="break-words font-semibold">{exercise.name}</Exercise>
                <ExerciseBody {...{ exercise, programme, labels, mediaFrom }} />
              </li>
            ))}
          </ol>
        );
        return (
          <li
            key={session.id}
            id={`session-${session.id}`}
            className="space-y-3 rounded-lg border border-border bg-raised p-4"
            data-testid="programme-session"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <Session className="break-words text-lg font-semibold">{session.title}</Session>
                <p className="text-sm text-muted first-letter:uppercase">
                  {[
                    ...(session.weekday ? [weekdays[session.weekday - 1]] : []),
                    formName(session.form),
                    ...(!done
                      ? []
                      : last
                        ? [
                            t("trainingProgrammes.lastDone", {
                              date: formatDateTime(last, {
                                locale,
                                timeZone,
                                dateStyle: "medium",
                              }),
                            }),
                          ]
                        : [t("trainingProgrammes.notDone")]),
                  ].join(" · ")}
                </p>
              </div>
              {programme.canManage ? (
                <LinkButton
                  {...(sessions.length === 1 ? { look: "primary" as const } : {})}
                  href={start(session)}
                  aria-label={`${t("trainingProgrammes.start")}: ${session.title}`}
                  data-testid="programme-start"
                >
                  {t("trainingProgrammes.start")}
                </LinkButton>
              ) : null}
            </div>
            {session.text ? (
              <div className="max-w-prose">
                <Markdown source={session.text} />
              </div>
            ) : null}
            {session.exercises.length === 0 ? null : sessions.length > OPEN_SESSIONS ? (
              <details>
                <summary className={foldClass} data-testid="programme-exercises">
                  {t("trainingProgrammes.web.showExercises", { count: session.exercises.length })}
                </summary>
                <div className="mt-3">{exercises}</div>
              </details>
            ) : (
              exercises
            )}
          </li>
        );
      })}
    </ul>
  );
  if (plain) return list(weeks[0]!.sessions);
  return (
    <div className="space-y-6">
      {weeks.map((w) => (
        <section key={w.week ?? 0} className="space-y-3" data-testid="programme-week">
          <h2 className="text-xl font-semibold">
            {w.week === null
              ? t("trainingProgrammes.anyWeek")
              : t("trainingProgrammes.weekNumber", { week: w.week })}
          </h2>
          {list(w.sessions)}
        </section>
      ))}
    </div>
  );
}

function ExerciseBody({
  exercise,
  programme,
  labels: { t, sets },
  mediaFrom,
}: {
  exercise: ProgrammeExercise;
  programme: ReadProgramme;
  labels: Labels;
  mediaFrom: string | undefined;
}) {
  const planned = sets(exercise.sets);
  return (
    <div className="mt-1 space-y-3">
      {planned ? (
        <p className="text-muted" data-testid="programme-sets">
          {planned}
        </p>
      ) : null}
      {exercise.text ? (
        <div className="max-w-prose">
          <Markdown source={exercise.text} />
        </div>
      ) : null}
      {exercise.media.length > 0 ? (
        <ul className="flex flex-wrap gap-3">
          {exercise.media.map(({ mediaId, alt }) => {
            const first = programme.media.find((m) => m.id === mediaId) ?? null;
            return (
              <li key={mediaId} className="max-w-full">
                <ProgrammeMedia
                  first={first}
                  alt={alt}
                  name={exercise.name}
                  texts={{
                    ...mediaTexts(t),
                    // A leader's (part B): not how it is checked, only that it is on its way.
                    ...(mediaFrom
                      ? {
                          processing: t(
                            `givenProgrammes.preparing.${first?.kind === "film" ? "film" : "picture"}`,
                          ),
                        }
                      : {}),
                  }}
                  {...(mediaFrom ? { from: mediaFrom } : {})}
                />
              </li>
            );
          })}
        </ul>
      ) : null}
      {exercise.links.length > 0 ? (
        <ul className="space-y-1 text-sm">
          {exercise.links.map((link, i) => (
            <li key={i}>
              <TextLink
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="programme-link"
              >
                {t("training.video", { host: videoHost(link.url) })}
              </TextLink>
              {link.caption ? ` ${link.caption}` : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
