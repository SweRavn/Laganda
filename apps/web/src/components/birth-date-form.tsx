// SPDX-License-Identifier: AGPL-3.0-only
// A member's missing birth date, filled in by the club's registrars (ADR
// 0057, second factor). They can correct their own mistake for two weeks;
// after that the form is gone: only the person changes it.
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "./action-form.tsx";

export async function BirthDateForm({
  personId,
  clubId,
  current,
  until,
}: {
  personId: string;
  clubId: string;
  /** The date the club filled in, and the last day to correct it. */
  current?: string | null | undefined;
  until?: string | undefined;
}) {
  const t = await getTranslations();
  return (
    <ActionForm action="add-birth-date" className="space-y-3" testId="birth-date-form">
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="clubId" value={clubId} />
      <p className="text-muted">
        {until ? t("contact.birthDate.correctText", { until }) : t("contact.birthDate.text")}
      </p>
      <label className="block space-y-1">
        <span className="font-medium">{t("person.birthDate")}</span>
        <input
          type="date"
          name="birthDate"
          required
          autoComplete="off"
          defaultValue={current ?? undefined}
          className={inputClass}
        />
      </label>
      <button type="submit" className={buttonClass}>
        {t("contact.birthDate.save")}
      </button>
    </ActionForm>
  );
}
