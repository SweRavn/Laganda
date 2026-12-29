// SPDX-License-Identifier: AGPL-3.0-only
// A training programme while it is written (P3.38): the fields as they are
// typed, and what is sent or what is wrong per field. Plain values only.
import {
  hasExercises,
  type ProgrammeContent,
  ProgrammeContentSchema,
  type ProgrammeExercise,
  type ProgrammeSession,
} from "@laganda/shared";

import { readPlannedSets } from "./planned-sets.ts";

export interface TypedExercise extends Omit<ProgrammeExercise, "sets"> {
  /** "3 × 10, 20 kg", one line for each kind of set. */
  sets: string;
}
export interface TypedSession extends Omit<ProgrammeSession, "week" | "exercises"> {
  week: string;
  exercises: TypedExercise[];
}
export interface TypedProgramme extends Omit<ProgrammeContent, "sessions"> {
  sessions: TypedSession[];
}

export function typedProgramme(
  content: ProgrammeContent | null,
  sets: (sets: ProgrammeExercise["sets"]) => string,
): TypedProgramme {
  return {
    title: content?.title ?? "",
    text: content?.text ?? "",
    sessions: (content?.sessions ?? []).map((s) => ({
      ...s,
      week: s.week === null ? "" : String(s.week),
      exercises: s.exercises.map((e) => ({ ...e, sets: sets(e.sets) })),
    })),
  };
}

/** The name of a field in `errors`: the session's ID, or the exercise's, and what it is. */
export const fieldOf = (id: string, what: string): string => `${id}.${what}`;

export function readProgramme(
  typed: TypedProgramme,
): { content: ProgrammeContent } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (typed.title.trim() === "") errors.title = "required";
  const content = {
    title: typed.title,
    text: typed.text,
    sessions: typed.sessions.map((session) => {
      if (session.title.trim() === "") errors[fieldOf(session.id, "title")] = "required";
      const week = session.week.trim();
      if (week !== "" && !/^\d{1,2}$/.test(week)) {
        errors[fieldOf(session.id, "week")] = "invalid_number";
      }
      return {
        ...session,
        week: week === "" ? null : Number(week),
        exercises: (hasExercises(session.form) ? session.exercises : []).map((exercise) => {
          if (exercise.name.trim() === "") errors[fieldOf(exercise.id, "name")] = "required";
          const sets = readPlannedSets(exercise.sets);
          if (sets === "invalid") errors[fieldOf(exercise.id, "sets")] = "invalid";
          return {
            ...exercise,
            sets: sets === "invalid" ? [] : sets,
            // An empty field is a link that was taken away.
            links: exercise.links
              .filter((l) => l.url.trim() !== "")
              .map((l) => ({ ...l, url: l.url.trim() })),
          };
        }),
      };
    }),
  };
  if (Object.keys(errors).length > 0) return { errors };
  const read = ProgrammeContentSchema.safeParse(content);
  if (read.success) return { content: read.data };
  for (const { path, code } of read.error.issues) {
    const [first, i, what, j, inside] = path as (string | number)[];
    const session = first === "sessions" ? content.sessions[Number(i)] : undefined;
    const exercise = what === "exercises" ? session?.exercises[Number(j)] : undefined;
    const field =
      exercise && inside
        ? fieldOf(exercise.id, String(inside))
        : session && what
          ? fieldOf(session.id, String(what))
          : String(first ?? "title");
    errors[field] ??= code === "too_big" || field === "sessions" ? "too_big" : "invalid";
  }
  return { errors };
}

/** Moves one a step up (-1) or down (1); the same list at its end. */
export function moved<T>(list: readonly T[], at: number, by: -1 | 1): T[] {
  const to = at + by;
  const next = [...list];
  if (to < 0 || to >= list.length) return next;
  [next[at], next[to]] = [next[to]!, next[at]!];
  return next;
}
