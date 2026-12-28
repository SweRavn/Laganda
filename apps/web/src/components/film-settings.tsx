// SPDX-License-Identifier: AGPL-3.0-only
// What the club's and the group's film settings share (P4.1 part A): for how
// long films are kept, and what the sport's own body says about children.
import { type ClubFilmSettings, FILM_LIMITS } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { ActionForm, inputClass, secondaryButtonClass } from "./action-form.tsx";

export async function FilmAdvice({ advice }: { advice: ClubFilmSettings["advice"] }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return (
    <blockquote className="space-y-1 border-l-2 border-border pl-3 text-sm">
      <p>{advice.text}</p>
      <footer className="text-muted">
        {t("film.group.age.source", {
          name: advice.source.name,
          title: advice.source.title,
          date: formatDateTime(advice.source.date, {
            locale,
            timeZone: "UTC",
            dateStyle: "medium",
          }),
        })}
      </footer>
    </blockquote>
  );
}

export async function FilmDays({
  action,
  title,
  hint,
  value,
  applied,
  children,
}: {
  action: string;
  title: string;
  hint: string;
  value: number | null;
  /** What applies while the field is empty. */
  applied: number;
  /** Whose settings: hidden fields. */
  children: ReactNode;
}) {
  const t = await getTranslations();
  return (
    <section
      aria-labelledby="film-days"
      className="space-y-3 rounded-lg border border-border bg-raised p-4"
    >
      <h2 id="film-days" className="text-lg font-semibold">
        {title}
      </h2>
      <ActionForm action={action} className="space-y-2">
        {children}
        <label className="block space-y-1 text-sm">
          <span className="block font-medium">
            {t("film.group.days.label", { max: FILM_LIMITS.keepDays })}
          </span>
          <input
            type="number"
            name="days"
            min={1}
            max={FILM_LIMITS.keepDays}
            inputMode="numeric"
            defaultValue={value ?? ""}
            placeholder={String(applied)}
            className={`${inputClass} max-w-28`}
            data-testid="film-days-field"
          />
          <span className="block text-muted">{hint}</span>
        </label>
        <button type="submit" className={secondaryButtonClass}>
          {t("film.group.days.save")}
        </button>
      </ActionForm>
    </section>
  );
}
