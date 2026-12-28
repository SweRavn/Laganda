// SPDX-License-Identifier: AGPL-3.0-only
// "Film" of a training or a match (P4.1 part A, ADR 0090): the films for those
// who took part and the leaders, and for leaders what is missing before it can
// be filmed. Filming is done in the app. Nobody but the leaders is told why
// something cannot be filmed.
import { TextLink } from "@laganda/ui/links";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { FilmAsk, FilmCheck, FilmItem } from "../../../../../components/films.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { FILM_LINK_COOKIE } from "../../../../../server/cookies.ts";
import { getActivity, getActivityFilms, getFilmOpponents } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ activityId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("film.title") };
}

export default async function ActivityFilmsPage({ params, searchParams }: Props) {
  const [{ activityId }, query, t, jar] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    cookies(),
  ]);
  const [activity, films] = await Promise.all([
    getActivity(activityId),
    getActivityFilms(activityId),
  ]);
  if (!films?.on) notFound();
  const { kind } = films;
  const leads = films.check !== null;
  const asks = films.agreement !== null || (films.check?.missing.includes("opponent") ?? false);
  const q = typeof query.q === "string" ? query.q.trim() : "";
  const hits = asks && q.length >= 2 ? await getFilmOpponents(activityId, q) : null;
  const link = query.created ? (jar.get(FILM_LINK_COOKIE)?.value ?? null) : null;
  return (
    <div className="max-w-3xl space-y-6" data-testid="films-page">
      <div className="space-y-2">
        <PageHeading helpTopic="film.activity">{t("film.title")}</PageHeading>
        <p className="text-muted">
          {t("film.intro")} {t("film.childNote")}
        </p>
        <FormError code={query.error} />
        {query.reported ? <Notice>{t("forms.done")}</Notice> : null}
        {films.canFilm === null ? null : (
          <p data-testid="film-can">
            {films.canFilm
              ? t(films.windowOpen ? "film.can" : "film.closed", { kind })
              : t("film.cannot", { kind })}
          </p>
        )}
      </div>
      <FilmCheck films={films} activity={activity} />
      {asks ? <FilmAsk films={films} activity={activity} link={link} q={q} hits={hits} /> : null}
      <section aria-labelledby="films" className="space-y-3">
        <h2 id="films" className="text-lg font-semibold">
          {t("film.films")}
        </h2>
        {films.items.length === 0 ? (
          <p className="text-muted" data-testid="films-empty">
            {t("film.none")}
          </p>
        ) : (
          <ul className="space-y-4">
            {films.items.map((film, i) => (
              <FilmItem
                key={film.id}
                film={film}
                name={t("film.name", { number: films.items.length - i })}
                activity={activity}
                leads={leads}
                learningAge={films.check?.learningAge ?? 0}
              />
            ))}
          </ul>
        )}
      </section>
      <p className="text-sm">
        <TextLink href="/me/film" data-testid="film-objection-link">
          {t("film.own.link")}
        </TextLink>{" "}
        {t("film.own.linkText")}
      </p>
    </div>
  );
}
