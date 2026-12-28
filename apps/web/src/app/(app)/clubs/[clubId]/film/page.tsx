// SPDX-License-Identifier: AGPL-3.0-only
// "Film för lagens eget lärande" in the club (P4.1 part A, ADR 0090): whether
// the teams may film, how far they may go and for how long films are kept.
// The first time it is turned on an assessment is asked for (ADR 0091). For
// club.film.configure, which follows from the club's settings.
import { FILM_MAKERS } from "@laganda/shared";
import { LinkButton } from "@laganda/ui/links";
import { forbidden, notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { AssessmentGate } from "../../../../../components/data-protection.tsx";
import { FilmAdvice, FilmDays } from "../../../../../components/film-settings.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../components/tap-choice.tsx";
import {
  getClubFilmSettings,
  getEntitlements,
  getMyPermissions,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("film.club.title") };
}

const sectionClass = "space-y-3 rounded-lg border border-border bg-raised p-4";

export default async function ClubFilmPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const [mine, entitlements] = await Promise.all([
    getMyPermissions(clubId),
    getEntitlements(clubId),
  ]);
  if (!mine.permissions.some((p) => p === "club.settings.update")) forbidden();
  if (entitlements?.features.streaming !== true) notFound();
  const settings = await getClubFilmSettings(clubId);
  const base = `/clubs/${clubId}/film`;
  const club = <input type="hidden" name="clubId" value={clubId} />;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const { hours, learningOn, advice } = settings;
  const furthest = settings.whoMayFilm ?? "everyone";
  return (
    <div className="max-w-3xl space-y-6" data-testid="club-film-page">
      <div className="space-y-2">
        <PageHeading helpTopic="film.club">{t("film.club.title")}</PageHeading>
        <p className="text-muted">{t("film.club.intro")}</p>
        <p className="flex flex-wrap gap-2">
          <LinkButton href={`${base}/requests`} data-testid="film-to-requests">
            {t("film.club.toRequests")}
          </LinkButton>
          {learningOn ? (
            <LinkButton href={`${base}/sign`} data-testid="film-to-sign">
              {t("film.club.toSign")}
            </LinkButton>
          ) : null}
        </p>
        <FormError code={query.error} />
      </div>
      <section aria-labelledby="film-on" className={sectionClass} data-testid="club-film-on">
        <h2 id="film-on" className="text-lg font-semibold">
          {t("film.club.onTitle", { on: String(learningOn) })}
        </h2>
        <p className="text-sm">{t(learningOn ? "film.club.offText" : "film.club.onText")}</p>
        {!learningOn && !settings.assessed ? (
          <AssessmentGate
            clubId={clubId}
            fn="film_learning"
            action="film-club-settings"
            name="on"
            value="true"
            label={t("film.club.turnOn")}
          >
            {club}
          </AssessmentGate>
        ) : (
          <ActionForm action="film-club-settings">
            {club}
            <button
              type="submit"
              name="on"
              value={String(!learningOn)}
              data-now=""
              className={learningOn ? secondaryButtonClass : buttonClass}
              data-testid="club-film-turn"
            >
              {t(learningOn ? "film.club.turnOff" : "film.club.turnOn")}
            </button>
          </ActionForm>
        )}
      </section>
      <section aria-labelledby="film-advice" className={sectionClass}>
        <h2 id="film-advice" className="text-lg font-semibold">
          {t("film.club.adviceTitle", { age: advice.learningAge })}
        </h2>
        <FilmAdvice advice={advice} />
      </section>
      <section aria-labelledby="film-who" className={sectionClass}>
        <h2 id="film-who" className="text-lg font-semibold">
          {t("film.club.who.title")}
        </h2>
        <p className="text-sm">{t("film.club.who.hint")}</p>
        <ActionForm action="film-club-settings" className="flex flex-wrap gap-2">
          {club}
          {FILM_MAKERS.map((who) => (
            <TapChoice
              key={who}
              name="who"
              value={who}
              chosen={furthest === who}
              testId={`club-film-who-${who}`}
            >
              {t(`film.who.${who}`)}
            </TapChoice>
          ))}
        </ActionForm>
      </section>
      <FilmDays
        action="film-club-settings"
        title={t("film.club.days.title")}
        hint={t("film.club.days.hint")}
        value={settings.keepDays}
        applied={settings.keepDays ?? 90}
      >
        {club}
      </FilmDays>
      <div className="space-y-1 text-sm text-muted">
        <p data-testid="film-hours">
          {t("film.club.hours", {
            used: number.format(hours.used),
            limit: hours.limit === null ? "none" : number.format(hours.limit),
          })}
        </p>
        <p data-testid="film-backups">{t("film.club.backups")}</p>
      </div>
    </div>
  );
}
