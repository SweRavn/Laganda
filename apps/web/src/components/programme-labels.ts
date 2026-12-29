// SPDX-License-Identifier: AGPL-3.0-only
// The planned sets of a training programme (P3.38) in the reader's language.
import type { PlannedSet } from "@laganda/shared";
import { getLocale, getTranslations } from "next-intl/server";

import { plannedText } from "./programme-sets.ts";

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
