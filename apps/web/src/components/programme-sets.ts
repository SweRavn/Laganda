// SPDX-License-Identifier: AGPL-3.0-only
// The sets of a training programme (P3.38) as people plan them: "3 × 10
// gånger, 20 kg" is one row to fill in, not three. The programme keeps every
// set by itself, so that one can be different. Plain values, and in the
// browser too: nothing from the root of @laganda/shared but types.
import type { PlannedSet, ProgrammeSession } from "@laganda/shared";
import { setText, type SetWords } from "@laganda/shared/training-forms";

export const SET_MEASURES = ["reps", "weightG", "seconds", "distanceM"] as const;

/** Sets that are alike and follow each other. */
export interface SetGroup {
  count: number;
  set: PlannedSet;
}

const same = (a: PlannedSet, b: PlannedSet) => SET_MEASURES.every((m) => a[m] === b[m]);

export function groupSets(sets: readonly PlannedSet[]): SetGroup[] {
  const groups: SetGroup[] = [];
  for (const set of sets) {
    const last = groups.at(-1);
    if (last && same(last.set, set)) last.count += 1;
    else groups.push({ count: 1, set });
  }
  return groups;
}

export const ungroupSets = (groups: readonly SetGroup[]): PlannedSet[] =>
  groups.flatMap(({ count, set }) => Array.from({ length: count }, () => ({ ...set })));

export type PlannedWords = Pick<SetWords, "weight" | "reps" | "seconds" | "minutes"> & {
  metres: (count: string) => string;
  /** "3 × 10 gånger, 20 kg". */
  planned: (count: number, what: string) => string;
};

/** "3 × 10 gånger, 20 kg; 8 gånger, 25 kg". Empty when no sets are planned. */
export function plannedText(
  sets: readonly PlannedSet[],
  locale: string,
  words: PlannedWords,
): string {
  const one = (set: Partial<PlannedSet>) =>
    setText({ reps: null, weightG: null, seconds: null, ...set }, locale, {
      ...words,
      sets: (_, text) => text,
    });
  return groupSets(sets)
    .map(({ count, set }) => {
      const what = [
        one({ reps: set.reps }),
        one({ seconds: set.seconds }),
        set.distanceM === null
          ? ""
          : words.metres(new Intl.NumberFormat(locale).format(set.distanceM)),
        one({ weightG: set.weightG }),
      ]
        .filter(Boolean)
        .join(", ");
      return count > 1 ? words.planned(count, what) : what;
    })
    .join("; ");
}

/**
 * The sessions by week, and by day within it, each day's as they were
 * written. First those for every week, last in a week those for any day.
 */
export function byWeek<S extends Pick<ProgrammeSession, "week" | "weekday">>(
  sessions: readonly S[],
): { week: number | null; sessions: S[] }[] {
  const weeks = [...new Set(sessions.map((s) => s.week))].sort((a, b) => (a ?? 0) - (b ?? 0));
  return weeks.map((week) => ({
    week,
    sessions: sessions
      .filter((s) => s.week === week)
      .sort((a, b) => (a.weekday ?? 8) - (b.weekday ?? 8)),
  }));
}
