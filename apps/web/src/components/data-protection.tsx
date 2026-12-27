// SPDX-License-Identifier: AGPL-3.0-only
// What the pages about assessments and personal data breaches share (P3.31,
// ADR 0091): "write an assessment first, or go on and say why" where a
// function is turned on, and a time in a form's field.
import {
  type AssessedFunction,
  ASSESSMENT_REASON_MAX,
  localDate,
  localTime,
} from "@laganda/shared";
import { foldClass, LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";

/** A datetime-local field's value for an instant, in the club's time zone. */
export function minuteValue(iso: string | null, timeZone: string): string {
  if (!iso) return "";
  const at = new Date(iso);
  return `${localDate(at, timeZone)}T${localTime(at, timeZone).slice(0, 5)}`;
}

/**
 * Before a sensitive function is turned on (part B): the way to its
 * assessment, and the same action with a reason. It recommends and never
 * stops anybody.
 */
export async function AssessmentGate({
  clubId,
  fn,
  action,
  name,
  value,
  label,
  children,
}: {
  clubId: string;
  fn: AssessedFunction;
  /** The action that turns it on, and the button's name and value in it. */
  action: string;
  name: string;
  value: string;
  label: string;
  children: ReactNode;
}) {
  const t = await getTranslations("dataProtection.assessments");
  return (
    <div className="space-y-3 rounded-md border border-border p-3" data-testid={`gate-${fn}`}>
      <p className="font-medium">{t("gate.title")}</p>
      <p className="text-sm">{t("gate.text")}</p>
      <LinkButton
        href={`/clubs/${clubId}/data-protection/assessments/${fn}`}
        className={buttonClass}
        data-testid="gate-write"
      >
        {t("write")}
      </LinkButton>
      <details>
        <summary className={foldClass}>{t("gate.anyway")}</summary>
        <ActionForm action={action} className="mt-2 space-y-2" guard>
          {children}
          <label className="block space-y-1 text-sm">
            <span>{t("gate.reason")}</span>
            <textarea
              name="withoutAssessment"
              rows={2}
              required
              maxLength={ASSESSMENT_REASON_MAX}
              className={inputClass}
              data-testid="gate-reason"
            />
          </label>
          <button
            type="submit"
            name={name}
            value={value}
            className={secondaryButtonClass}
            data-testid="gate-anyway"
          >
            {label}
          </button>
        </ActionForm>
      </details>
    </div>
  );
}
