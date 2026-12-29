// SPDX-License-Identifier: AGPL-3.0-only
// What "Min träning" (P3.25) says in the reader's language. No components here:
// a page for writing a programme does not load the fields of a workout.
import { enumKey } from "@laganda/i18n";
import { trainingFacts, trainingRowFacts } from "@laganda/shared/training-forms";
import { getLocale, getTranslations } from "next-intl/server";

/** Names and figures of workouts in the reader's language. */
export async function trainingLabels() {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const formName = (form: string) => {
    const key = enumKey("myTraining.forms", form);
    return key === "common.other" ? t("myTraining.otherForm") : t(key);
  };
  const named = (facts: ReturnType<typeof trainingFacts>) =>
    facts.map((f) => ({
      label: t(`myTraining.facts.${f.label}`),
      value: f.unit ? t(`myTraining.units.${f.unit}`, { value: f.value }) : f.value,
    }));
  const facts = (workout: Parameters<typeof trainingFacts>[0]) =>
    named(trainingFacts(workout, locale));
  const rowFacts = (workout: Parameters<typeof trainingFacts>[0]) =>
    named(trainingRowFacts(workout, locale)).map((f) => f.value);
  /** "1 h 20 min": for sums, where seconds say nothing. */
  const hours = (seconds: number) => {
    const minutes = Math.round(seconds / 60);
    return minutes >= 60
      ? t("myTraining.units.hours", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
      : t("myTraining.units.minutes", { minutes });
  };
  return { t, locale, formName, facts, rowFacts, hours };
}
