// SPDX-License-Identifier: AGPL-3.0-only
// "Film för lagets eget lärande" in a group (P4.1 part A), for its leaders: on
// or off, who may film, how long films are kept, why a group with young
// children films anyway, and other teams that ask to film a match against it.
import { FILM_MAKERS } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { TextLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FilmAdvice, FilmDays } from "../../../../../components/film-settings.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../components/tap-choice.tsx";
import {
  getFilmQuestions,
  getGroup,
  getGroupFilmSettings,
  getGroupMembers,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("film.group.title") };
}

const sectionClass = "space-y-3 rounded-lg border border-border bg-raised p-4";

export default async function GroupFilmPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const [group, settings] = await Promise.all([getGroup(groupId), getGroupFilmSettings(groupId)]);
  if (!settings) notFound();
  const [questions, members] = await Promise.all([
    getFilmQuestions(groupId),
    settings.applied.whoMayFilm === "chosen" ? getGroupMembers(groupId, 200) : null,
  ]);
  const { applied, furthest, advice } = settings;
  const choices = FILM_MAKERS.slice(0, FILM_MAKERS.indexOf(furthest) + 1);
  const chosen = new Set(settings.chosen.map((p) => p.id));
  const own = <input type="hidden" name="groupId" value={group.id} />;
  return (
    <div className="max-w-3xl space-y-6" data-testid="group-film-page">
      <div className="space-y-2">
        <PageHeading helpTopic="film.group">{t("film.group.title")}</PageHeading>
        <p className="text-muted">{t("film.group.intro")}</p>
        <FormError code={query.error} />
      </div>
      {settings.clubOn ? (
        <>
          <section aria-labelledby="film-on" className={sectionClass}>
            <h2 id="film-on" className="text-lg font-semibold" data-testid="group-film-now">
              {t("film.group.now", { on: String(applied.on) })}
            </h2>
            <p className="text-sm">{t("film.group.told")}</p>
            <ActionForm action="film-group-settings" className="flex flex-wrap gap-2">
              {own}
              <TapChoice
                name="on"
                value="true"
                chosen={settings.learningOn === true}
                testId="group-film-on"
              >
                {t("film.group.on")}
              </TapChoice>
              <TapChoice
                name="on"
                value="false"
                chosen={
                  settings.learningOn === false ||
                  (settings.learningOn === null && !settings.choiceAbove)
                }
                testId="group-film-off"
              >
                {t("film.group.off")}
              </TapChoice>
              {settings.choiceAbove ? (
                <TapChoice name="on" value="inherit" chosen={settings.learningOn === null}>
                  {t("film.group.inherit")}
                </TapChoice>
              ) : null}
            </ActionForm>
          </section>
          {settings.underAge || settings.underAgeReason !== null || query.why !== undefined ? (
            <section aria-labelledby="film-age" className={sectionClass} data-testid="film-age">
              <h2 id="film-age" className="text-lg font-semibold">
                {t("film.group.age.title", { age: advice.learningAge })}
              </h2>
              <FilmAdvice advice={advice} />
              <p className="text-sm">
                {t(settings.underAge ? "film.group.age.hint" : "film.group.age.other", {
                  age: advice.learningAge,
                })}
              </p>
              <ActionForm action="film-group-settings" className="space-y-2" guard>
                {own}
                <label className="block space-y-1 text-sm">
                  <span className="block font-medium">{t("film.group.age.why")}</span>
                  <textarea
                    name="reason"
                    rows={4}
                    maxLength={2000}
                    defaultValue={settings.underAgeReason ?? ""}
                    className={inputClass}
                    data-testid="film-reason"
                  />
                </label>
                <button type="submit" className={secondaryButtonClass}>
                  {t("film.group.age.save")}
                </button>
              </ActionForm>
            </section>
          ) : null}
          <section aria-labelledby="film-who" className={sectionClass}>
            <h2 id="film-who" className="text-lg font-semibold">
              {t("film.group.who.title")}
            </h2>
            <ActionForm action="film-group-settings" className="flex flex-wrap gap-2">
              {own}
              {choices.map((who) => (
                <TapChoice
                  key={who}
                  name="who"
                  value={who}
                  chosen={applied.whoMayFilm === who}
                  testId={`film-who-${who}`}
                >
                  {t(`film.who.${who}`)}
                </TapChoice>
              ))}
            </ActionForm>
            {furthest === "everyone" ? null : (
              <p className="text-sm text-muted">
                {t("film.group.who.furthest", { who: t(`film.who.${furthest}`) })}
              </p>
            )}
            {members ? (
              <ActionForm action="film-group-settings" className="space-y-2" testId="film-chosen">
                {own}
                <input type="hidden" name="chosen" value="1" />
                <h3 className="font-medium">{t("film.group.chosen.title")}</h3>
                <p className="text-sm text-muted">{t("film.group.chosen.hint")}</p>
                <ul className="grid gap-x-4 sm:grid-cols-2">
                  {[...new Map(members.items.map((m) => [m.person.id, m.person])).values()].map(
                    (person) => (
                      <li key={person.id}>
                        <label className="flex min-h-11 items-center gap-2">
                          <input
                            type="checkbox"
                            name="person"
                            value={person.id}
                            defaultChecked={chosen.has(person.id)}
                          />
                          {personLabel(person)}
                        </label>
                      </li>
                    ),
                  )}
                </ul>
                <button type="submit" className={secondaryButtonClass}>
                  {t("film.group.chosen.save")}
                </button>
              </ActionForm>
            ) : null}
          </section>
          <FilmDays
            action="film-group-settings"
            title={t("film.group.days.title")}
            hint={t("film.group.days.hint")}
            value={settings.keepDays}
            applied={applied.keepDays}
          >
            {own}
          </FilmDays>
        </>
      ) : (
        <p data-testid="film-club-off">{t("film.group.clubOff")}</p>
      )}
      <section aria-labelledby="film-questions" className={sectionClass}>
        <h2 id="film-questions" className="text-lg font-semibold">
          {t("film.questions.title")}
        </h2>
        {questions.items.length === 0 ? (
          <p className="text-sm text-muted">{t("film.questions.none")}</p>
        ) : (
          <ul className="space-y-4">
            {questions.items.map((q) => (
              <li key={q.id} className="space-y-2" data-testid="film-question">
                <p>
                  {t("film.questions.text", {
                    team: q.team,
                    club: q.club,
                    days: q.keepDays,
                    date: formatDateTime(q.startsAt, {
                      locale,
                      timeZone: q.timeZone,
                      dateStyle: "medium",
                    }),
                  })}
                </p>
                <p className="text-sm text-muted">{t("film.questions.answerFor")}</p>
                {q.refusing.length > 0 ? (
                  <p className="text-sm" data-testid="film-question-refusing">
                    {t("film.questions.refusing")}
                  </p>
                ) : null}
                <ActionForm action="film-question-answer" className="flex flex-wrap gap-2">
                  {own}
                  <input type="hidden" name="agreementId" value={q.id} />
                  <TapChoice name="answer" value="yes" chosen={q.answer === "yes"}>
                    {t("film.questions.yes")}
                  </TapChoice>
                  <TapChoice name="answer" value="no" chosen={q.answer === "no"}>
                    {t("film.questions.no")}
                  </TapChoice>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-sm">
        <TextLink href="/me/film">{t("film.own.link")}</TextLink> {t("film.own.linkText")}
      </p>
    </div>
  );
}
