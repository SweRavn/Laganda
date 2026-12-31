// SPDX-License-Identifier: AGPL-3.0-only
// Whether a team outside can play a match at another time (P3.42 part D, ADR
// 0104), opened by its link without a login: which match, why, and can or
// cannot for every time with a name and a role. Opening it answers nothing.
// Nothing here says whether other teams are asked.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { buttonClass, inputClass } from "../../../components/action-form.tsx";
import { dateAndSpan } from "../../../components/facilities.tsx";
import { answerUntil, moveCardClass } from "../../../components/match-moves.tsx";
import { CanOrCannot, sentence } from "../../../components/match-moves-asked.tsx";
import { getMatchMoveQuestion } from "../../../server/match-move-public.ts";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ key: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getTranslations())("matchMoves.public.title"),
    robots: { index: false },
    // Never to another site. Not "no-referrer": the form would then come without its origin.
    referrer: "same-origin",
  };
}

export default async function MatchMoveAnswerPage({ params, searchParams }: Props) {
  const [{ key }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations("matchMoves"),
    getLocale(),
  ]);
  const asked = await getMatchMoveQuestion(key);
  if (!asked) notFound();
  const { club, team, timeZone } = asked;
  return (
    <main id="main" className="mx-auto w-full max-w-lg flex-1 space-y-4 px-4 py-8">
      <h1 className="text-2xl font-semibold">{t("public.title")}</h1>
      <p className="text-lg break-words" data-testid="match-move-question">
        {t("public.question", {
          team,
          club,
          opponent: asked.opponent ?? "none",
          when: dateAndSpan(asked.from, locale, timeZone),
        })}
      </p>
      <p>
        {t("reasonLabel")}: {t(`reasons.${asked.reason}`)}
        {asked.words ? (
          <span className="mt-1 block break-words whitespace-pre-line">{asked.words}</span>
        ) : null}
      </p>
      <p className="text-sm text-muted">
        {t("public.askedBy", { name: sentence(asked.askedBy?.name ?? t("aLeader")) })}{" "}
        {t("public.until", { date: await answerUntil(asked.expiresAt, timeZone) })}
      </p>
      {asked.answered ? (
        <p
          role="status"
          className="rounded-md bg-accent-soft px-3 py-2"
          data-testid="match-move-answered"
        >
          {query.sent ? `${t("public.saved")} ` : null}
          {t("public.answered")}
        </p>
      ) : null}
      {query.error ? (
        <p role="alert" className="rounded-md bg-protected-soft px-3 py-2">
          {t(query.error === "invalid" ? "public.invalid" : "public.failed")}
        </p>
      ) : null}
      <form
        method="post"
        action={`/match-move/${key}/send`}
        className="space-y-4"
        data-testid="match-move-form"
      >
        <p>{t("public.for")}</p>
        {asked.times.map((time) => (
          <div key={time.id} className={moveCardClass} data-testid="match-move-time">
            <fieldset>
              <legend className="font-medium">{dateAndSpan(time, locale, timeZone)}</legend>
              <CanOrCannot timeId={time.id} can={time.can} />
            </fieldset>
          </div>
        ))}
        <label className="block space-y-1">
          <span className="block font-medium">{t("public.name")}</span>
          <input name="name" required maxLength={100} autoComplete="name" className={inputClass} />
        </label>
        <label className="block space-y-1">
          <span className="block font-medium">{t("public.role")}</span>
          <span className="block text-sm text-muted">{t("public.roleHint")}</span>
          <input name="role" required maxLength={100} className={inputClass} />
        </label>
        <p className="text-sm text-muted">
          {t("public.kept", { club })} {t("public.ask")}
        </p>
        <button type="submit" className={buttonClass} data-testid="match-move-send">
          {t("public.send")}
        </button>
      </form>
      <p className="text-sm text-muted">{t("rules")}</p>
    </main>
  );
}
