// SPDX-License-Identifier: AGPL-3.0-only
// What training programmes (P3.38) say in the reader's language, and where they
// are. No components here: a page for writing one loads no player.
import type { PlannedSet } from "@laganda/shared";
import { getLocale, getTranslations } from "next-intl/server";

import { plannedText } from "./programme-sets.ts";
import { trainingLabels } from "./training-labels.ts";

/** "3 × 10 gånger, 20 kg" */
export async function plannedLabels() {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return (sets: readonly PlannedSet[]) =>
    plannedText(sets, locale, {
      weight: (value) => t("myTraining.exercises.units.weight", { value }),
      reps: (count) => t("myTraining.exercises.units.reps", { count }),
      seconds: (count) => t("myTraining.exercises.units.seconds", { count }),
      minutes: (clock) => t("myTraining.exercises.units.clock", { clock }),
      metres: (count) => t("trainingProgrammes.metres", { count }),
      planned: (count, what) => t("trainingProgrammes.planned", { sets: count, what }),
    });
}

export const PROGRAMMES = "/me/training/programmes";
/** `person`: whose, when it is not one's own. */
export const programmesHref = (person: string | null) =>
  `${PROGRAMMES}${person ? `?person=${person}` : ""}`;

/** What programmes say in the reader's language. */
export async function programmeLabels() {
  const [{ t, locale, formName }, sets] = await Promise.all([trainingLabels(), plannedLabels()]);
  // 2024-01-01 was a Monday.
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    weekday.format(new Date(Date.UTC(2024, 0, 1 + i))),
  );
  return {
    t,
    locale,
    formName,
    weekdays,
    sets,
  };
}
type Labels = Awaited<ReturnType<typeof programmeLabels>>;

export const mediaTexts = (t: Labels["t"]) => ({
  processing: t("trainingProgrammes.media.processing"),
  refused: t("trainingProgrammes.media.refused"),
  gone: t("trainingProgrammes.media.gone"),
  open: t("training.openPicture"),
});
