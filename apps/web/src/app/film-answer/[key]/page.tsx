// SPDX-License-Identifier: AGPL-3.0-only
// Another club's question whether a match may be filmed (P4.1 part A, ADR
// 0090), opened by its link without a login: the two teams, the day, who sees
// the film and for how long, and yes or no with a name and a role. Opening it
// answers nothing. No answer is a no. Below, also after the match: the way to
// have its films taken away.
import { formatDateTime } from "@laganda/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "../../../components/action-form.tsx";
import { FilmRemoval } from "../../../components/film-removal.tsx";
import { getFilmQuestion } from "../../../server/film-public.ts";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ key: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getTranslations())("film.answer.title"),
    robots: { index: false },
    // Never to another site. Not "no-referrer": the form would then come without its origin.
    referrer: "same-origin",
  };
}

export default async function FilmAnswerPage({ params, searchParams }: Props) {
  const [{ key }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations("film.answer"),
    getLocale(),
  ]);
  const asked = await getFilmQuestion(key);
  if (!asked) notFound();
  const date = formatDateTime(asked.startsAt, {
    locale,
    timeZone: asked.timeZone,
    dateStyle: "medium",
  });
  return (
    <main id="main" className="mx-auto w-full max-w-lg flex-1 space-y-4 px-4 py-8">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="text-lg" data-testid="film-answer-question">
        {t("question", {
          team: asked.team,
          club: asked.club,
          opponent: asked.opponent ?? "none",
          date,
        })}
      </p>
      <p>{t("who", { days: asked.keepDays })}</p>
      {asked.answer ? (
        <p
          role="status"
          className="rounded-md bg-accent-soft px-3 py-2"
          data-testid="film-answer-given"
        >
          {t("answered", { answer: asked.answer })}
          {asked.open ? ` ${t("change")}` : null}
        </p>
      ) : null}
      {query.error ? (
        <p role="alert" className="rounded-md bg-protected-soft px-3 py-2">
          {t(query.error === "invalid" ? "invalid" : "failed")}
        </p>
      ) : null}
      {asked.open ? (
        <form
          method="post"
          action={`/film-answer/${key}/send`}
          className="space-y-4 rounded-lg border border-border bg-raised p-4"
          data-testid="film-answer-form"
        >
          <p className="text-sm">{t("for")}</p>
          <label className="block space-y-1">
            <span className="block font-medium">{t("name")}</span>
            <input
              name="name"
              required
              maxLength={100}
              autoComplete="name"
              className={inputClass}
            />
          </label>
          <label className="block space-y-1">
            <span className="block font-medium">{t("role")}</span>
            <span className="block text-sm text-muted">{t("roleHint")}</span>
            <input name="role" required maxLength={100} className={inputClass} />
          </label>
          <p className="text-sm text-muted">{t("kept")}</p>
          {/* Alike: neither answer is the one we want. */}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              name="answer"
              value="yes"
              className={secondaryButtonClass}
              data-testid="film-answer-yes"
            >
              {t("yes")}
            </button>
            <button
              type="submit"
              name="answer"
              value="no"
              className={secondaryButtonClass}
              data-testid="film-answer-no"
            >
              {t("no")}
            </button>
          </div>
        </form>
      ) : asked.answer ? null : (
        <p>{t("closed")}</p>
      )}
      <FilmRemoval action={`/film-answer/${key}/remove`} match query={query} />
    </main>
  );
}
