// SPDX-License-Identifier: AGPL-3.0-only
// How a club films for its teams' own learning (P4.1 part A, ADR 0090): where
// the sign's QR code leads. No login, no cookie, no script; below, the way to
// have a film taken down for those without an account.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { FilmRemoval } from "../../../components/film-removal.tsx";
import { getFilmInfo } from "../../../server/film-public.ts";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [{ slug }, t] = await Promise.all([params, getTranslations("film")]);
  const info = await getFilmInfo(slug);
  return {
    title: info ? t("info.title", { club: info.club }) : t("title"),
    robots: { index: false },
  };
}

export default async function FilmingPage({ params, searchParams }: Props) {
  const [{ slug }, query, t] = await Promise.all([
    params,
    searchParams,
    getTranslations("film.info"),
  ]);
  const info = await getFilmInfo(slug);
  if (!info) notFound();
  return (
    <main id="main" className="mx-auto w-full max-w-2xl flex-1 space-y-6 px-4 py-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">{t("title", { club: info.club })}</h1>
        <p>{t("intro", { club: info.club })}</p>
      </div>
      {(["who", "long", "no", "right"] as const).map((part) => (
        <section key={part} aria-labelledby={part} className="space-y-1">
          <h2 id={part} className="text-lg font-semibold">
            {t(`${part}.title`)}
          </h2>
          <p>{t(`${part}.text`, { days: info.keepDays })}</p>
        </section>
      ))}
      {info.contactEmail ? (
        <p className="break-words">{t("contact", { email: info.contactEmail })}</p>
      ) : null}
      <FilmRemoval action={`/filming/${slug}/send`} match={false} query={query} />
    </main>
  );
}
