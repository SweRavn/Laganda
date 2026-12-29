// SPDX-License-Identifier: AGPL-3.0-only
// The sets of a training programme's exercise as people write them (P3.38):
// "3 × 10, 20 kg", one line for each kind of set. Read and written the same
// way, so that what is shown can be changed and saved again.
import {
  clockTime,
  EXERCISE_SETS_MAX,
  type PlannedSet,
  SET_MAX,
  typedNumber,
} from "@laganda/shared";
import { useLocale, useTranslations } from "use-intl";

const DISTANCE_MAX = 1_000_000;
const NOTHING: PlannedSet = { reps: null, weightG: null, seconds: null, distanceM: null };
const FIELDS = ["reps", "distanceM", "seconds", "weightG"] as const;

/** A number with its unit, and what stands between them. */
const PART = /^(\d+:\d{2}|\d+(?:[.,]\d+)?)\s*([a-zåäöæø]*)\.?(?:\s*[,×x*]\s*|\s+|$)/i;
const COUNT = /^(\d+)\s*(?:×|x|\*|set\s+om|sets?\s+of|sett\s+av)\s*/i;

const whole = (value: number, most: number): number | null =>
  Number.isInteger(value) && value >= 1 && value <= most ? value : null;

/** One part: which measure it is and its value; null when it cannot be read. */
function measured(value: string, unit: string): Partial<PlannedSet> | null {
  const clock = /^(\d+):(\d{2})$/.exec(value);
  const number = clock ? Number(clock[1]) * 60 + Number(clock[2]) : typedNumber(value);
  if (number === null) return null;
  const found = (key: keyof PlannedSet, amount: number, most: number) => {
    const read = whole(Math.round(amount * 1000) / 1000, most);
    return read === null ? null : { [key]: read };
  };
  const name = unit.toLowerCase();
  if (clock) return ["", "min"].includes(name) ? found("seconds", number, SET_MAX.seconds) : null;
  if (name === "") return found("reps", number, SET_MAX.reps);
  if (/^(ggr|g[aå]nger|g[aå]ng|reps?|times|time|ganger|gang)$/.test(name)) {
    return found("reps", number, SET_MAX.reps);
  }
  if (/^(kg|kilo)$/.test(name)) return found("weightG", number * 1000, SET_MAX.weightG);
  if (/^(s|sek|sec|sekunder|seconds)$/.test(name)) return found("seconds", number, SET_MAX.seconds);
  if (/^(min|minuter|minutter|minutes)$/.test(name)) {
    return found("seconds", number * 60, SET_MAX.seconds);
  }
  if (/^(m|meter|metres|meters)$/.test(name)) return found("distanceM", number, DISTANCE_MAX);
  if (name === "km") return found("distanceM", number * 1000, DISTANCE_MAX);
  return null;
}

/** One line; null when it cannot be read. */
function readLine(line: string): PlannedSet[] | null {
  const first = COUNT.exec(line);
  const count = first ? Number(first[1]) : 1;
  let rest = first ? line.slice(first[0].length) : line;
  const set: PlannedSet = { ...NOTHING };
  while (rest !== "") {
    const part = PART.exec(rest);
    if (!part) return null;
    const read = measured(part[1]!, part[2]!);
    if (!read) return null;
    const [key, value] = Object.entries(read)[0] as [keyof PlannedSet, number];
    if (set[key] !== null) return null;
    set[key] = value;
    rest = rest.slice(part[0].length);
  }
  if (FIELDS.every((f) => set[f] === null) || count < 1 || count > EXERCISE_SETS_MAX) return null;
  return Array.from({ length: count }, () => ({ ...set }));
}

/** The sets that were written; "invalid" when a line cannot be read. */
export function readPlannedSets(text: string): PlannedSet[] | "invalid" {
  const sets: PlannedSet[] = [];
  for (const line of text.split(/[\n;]/)) {
    // A space in a number ("1 200 m"), narrow or not, is not between two of them.
    const plain = line.trim().replace(/(\d)[\u00a0\u202f](?=\d{3}(?!\d))/g, "$1");
    if (plain === "") continue;
    const read = readLine(plain.replace(/[\u00a0\u202f]/g, " "));
    if (!read) return "invalid";
    sets.push(...read);
  }
  return sets.length > EXERCISE_SETS_MAX ? "invalid" : sets;
}

const same = (a: PlannedSet, b: PlannedSet) => FIELDS.every((f) => a[f] === b[f]);

/** "3 × 10, 20 kg" in the reader's language: one line for each kind of set. */
export function usePlannedSets() {
  const t = useTranslations();
  const locale = useLocale();
  const what = (set: PlannedSet): string =>
    [
      set.reps === null ? null : String(set.reps),
      set.distanceM === null
        ? null
        : t("trainingProgrammes.metres", { count: String(set.distanceM) }),
      set.seconds === null
        ? null
        : set.seconds < 60
          ? t("myTraining.exercises.units.seconds", { count: String(set.seconds) })
          : t("myTraining.exercises.units.clock", { clock: clockOf(set.seconds) }),
      set.weightG === null
        ? null
        : t("myTraining.exercises.units.weight", {
            // Without spaces or commas in the thousands, which would be read as something else.
            value: new Intl.NumberFormat(locale, {
              maximumFractionDigits: 3,
              useGrouping: false,
            }).format(set.weightG / 1000),
          }),
    ]
      .filter((part) => part !== null)
      .join(", ");
  const lines = (sets: readonly PlannedSet[]): string[] => {
    const groups: { set: PlannedSet; count: number }[] = [];
    for (const set of sets) {
      const last = groups.at(-1);
      if (last && same(last.set, set)) last.count += 1;
      else groups.push({ set, count: 1 });
    }
    return groups.map((g) =>
      t("trainingProgrammes.planned", { sets: String(g.count), what: what(g.set) }),
    );
  };
  return {
    /** As it is written in the field. */
    typed: (sets: readonly PlannedSet[]) => lines(sets).join("\n"),
    /** As it is read. */
    text: (sets: readonly PlannedSet[]) => lines(sets).join(" · "),
  };
}

/** Always minutes and seconds: "90:00", never "1:30:00", which would be read as something else. */
const clockOf = (seconds: number): string =>
  seconds < 3600
    ? clockTime(seconds)
    : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
