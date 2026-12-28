// SPDX-License-Identifier: AGPL-3.0-only
// The films of a training or a match (P4.1 part A): one film with what may be
// done with it, and for leaders what stands in the way of filming, with the
// question to the other club.
import {
  type ActivityDetail,
  type Film,
  FILM_LIMITS,
  type FilmList,
  type FilmOpponentList,
  localDate,
  refusingNames,
} from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { LinkButton, openerClass } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";
import { Fragment } from "react";

import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { Copy } from "./copy.tsx";
import { FilmPlayer } from "./film-player.tsx";
import { filmPlayerTexts } from "./reported-film.tsx";

/** 7 seconds is "0:07", a minute and a half "1:30". */
export const filmLength = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}`;

const day = (date: string, days: number) => {
  const at = new Date(`${date}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

type Unnamed = Parameters<typeof refusingNames>[0];
/** Those who "ska inte filmas": by name where the leader sees everybody, else how many. */
function refusingLines(
  t: Awaited<ReturnType<typeof getTranslations<never>>>,
  people: Unnamed,
): string[] {
  const { names, unnamed } = refusingNames(people);
  return [
    ...(names.length > 0 ? [t("film.look.names", { names: names.join(", ") })] : []),
    ...(unnamed > 0 ? [t("film.look.unnamed", { count: unnamed })] : []),
  ];
}

function Hidden({ activityId, filmId }: { activityId: string; filmId: string }) {
  return (
    <>
      <input type="hidden" name="activityId" value={activityId} />
      <input type="hidden" name="filmId" value={filmId} />
    </>
  );
}

export async function FilmItem({
  film,
  name,
  activity,
  leads,
  learningAge,
}: {
  film: Film;
  name: string;
  activity: ActivityDetail;
  leads: boolean;
  learningAge: number;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const until = formatDateTime(film.keepUntil, {
    locale,
    timeZone: "UTC",
    dateStyle: "medium",
  });
  const { look } = film;
  const today = localDate(new Date(), activity.timeZone);
  const facts = [
    film.mine
      ? t("film.mine")
      : film.madeBy
        ? t("film.madeBy", { name: personLabel(film.madeBy) })
        : null,
    t("film.length", { length: filmLength(film.seconds) }),
    film.hasSound ? t("film.withSound") : null,
  ].filter(Boolean);
  return (
    <li
      className="space-y-3 rounded-lg border border-border bg-raised p-4"
      data-testid="film"
      data-state={film.state}
    >
      <div>
        <h3 className="font-semibold">{name}</h3>
        <p className="text-sm text-muted">{facts.join(" · ")}</p>
      </div>
      {film.state === "ready" ? null : (
        <p className="text-sm" data-testid="film-state">
          {t(`film.state.${film.state}`)}
        </p>
      )}
      {film.canWatch ? (
        <FilmPlayer
          filmId={film.id}
          name={name}
          still={film.stillUrl}
          texts={await filmPlayerTexts()}
        />
      ) : null}
      {look ? (
        <div className="space-y-2 rounded-md bg-surface p-3" data-testid="film-look">
          <p className="font-medium">{t("film.look.title")}</p>
          {look.opponent ? <p className="text-sm">{t("film.look.other")}</p> : null}
          {look.removalAsked ? <p className="text-sm">{t("film.look.removalAsked")}</p> : null}
          {look.reason ? (
            <>
              <p className="text-sm">{t("film.look.reason", { age: learningAge })}</p>
              <ReasonButton activity={activity} />
            </>
          ) : null}
          {look.refusing.length + look.underAge > 0 ? (
            // Somebody more to look for: what was ticked no longer counts.
            <Fragment key={look.seen}>
              <ul className="text-sm">
                {refusingLines(t, look.refusing).map((line) => (
                  <li key={line}>{line}</li>
                ))}
                {look.underAge > 0 ? (
                  <li>{t("film.look.underAge", { count: look.underAge, age: learningAge })}</li>
                ) : null}
              </ul>
              <p className="text-sm">{t("film.look.text")}</p>
              <ActionForm action="film-keep" className="space-y-2">
                <Hidden activityId={activity.id} filmId={film.id} />
                <input type="hidden" name="seen" value={look.seen} />
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="looked" value="1" required className="mt-1" />
                  {t("film.look.confirm")}
                </label>
                <button type="submit" className={secondaryButtonClass} data-testid="film-keep">
                  {t("film.look.keep")}
                </button>
              </ActionForm>
            </Fragment>
          ) : null}
        </div>
      ) : null}
      <p className="text-sm text-muted">{t("film.keepUntil", { date: until })}</p>
      <div className="flex flex-wrap items-start gap-2">
        {film.canTakeDown ? (
          <details>
            <summary className={openerClass} data-testid="film-take-down">
              {t("film.takeDown.open")}
            </summary>
            <ActionForm action="film-take-down" className="mt-2 max-w-prose space-y-2">
              <Hidden activityId={activity.id} filmId={film.id} />
              <p className="text-sm">{t("film.takeDown.text")}</p>
              <button type="submit" className={buttonClass} data-testid="film-take-down-confirm">
                {t("film.takeDown.confirm")}
              </button>
            </ActionForm>
          </details>
        ) : null}
        {leads && film.state === "ready" ? (
          <details>
            <summary className={openerClass} data-testid="film-longer">
              {t("film.longer.open")}
            </summary>
            <ActionForm action="film-keep-longer" className="mt-2 max-w-prose space-y-2">
              <Hidden activityId={activity.id} filmId={film.id} />
              <p className="text-sm">{t("film.longer.text")}</p>
              <label className="block space-y-1 text-sm">
                <span className="block font-medium">{t("film.longer.date")}</span>
                <input
                  type="date"
                  name="keepUntil"
                  required
                  min={today}
                  max={day(
                    localDate(new Date(film.createdAt), activity.timeZone),
                    FILM_LIMITS.keepLongerDays,
                  )}
                  defaultValue={film.keepUntil}
                  className={`${inputClass} sm:w-auto`}
                />
              </label>
              <button type="submit" className={secondaryButtonClass}>
                {t("film.longer.save")}
              </button>
            </ActionForm>
          </details>
        ) : null}
        {film.canWatch && !film.mine ? (
          <details>
            <summary className={openerClass} data-testid="film-report">
              {t("film.report.open")}
            </summary>
            <ActionForm action="film-report" className="mt-2 max-w-prose space-y-2" guard>
              <Hidden activityId={activity.id} filmId={film.id} />
              <p className="text-sm">{t("film.report.text")}</p>
              <label className="block space-y-1 text-sm">
                <span className="block font-medium">{t("film.report.about")}</span>
                <textarea name="about" rows={3} required maxLength={1000} className={inputClass} />
              </label>
              <button type="submit" className={secondaryButtonClass}>
                {t("film.report.send")}
              </button>
            </ActionForm>
          </details>
        ) : null}
      </div>
    </li>
  );
}

/** For leaders: what is missing before it can be filmed, one line and one thing to do for each. */
export async function FilmCheck({
  films,
  activity,
}: {
  films: FilmList;
  activity: ActivityDetail;
}) {
  const { check } = films;
  if (!check || check.missing.length === 0) return null;
  const t = await getTranslations();
  const group = activity.groups[0];
  const toGroup = group ? (
    <LinkButton href={`/groups/${group.id}/film`}>{t("film.check.toSettings")}</LinkButton>
  ) : null;
  return (
    <section
      aria-labelledby="film-check"
      className="space-y-3 rounded-lg border border-border bg-raised p-4"
      data-testid="film-check"
    >
      <h2 id="film-check" className="text-lg font-semibold">
        {t("film.check.title")}
      </h2>
      <ul className="space-y-3">
        {check.missing.map((line) => (
          <li key={line} className="space-y-1" data-testid={`film-check-${line}`}>
            {line === "people" ? (
              <>
                {refusingLines(t, check.refusing).map((text) => (
                  <p key={text}>{text}</p>
                ))}
                <p className="text-sm text-muted">{t("film.check.peopleHint")}</p>
              </>
            ) : (
              <p>{t(`film.check.${line}`, { age: check.learningAge })}</p>
            )}
            {line === "off" || line === "not_allowed" ? toGroup : null}
            {line === "age" ? <ReasonButton activity={activity} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** To where the group writes why it films children, its own or the other team's. */
async function ReasonButton({ activity }: { activity: ActivityDetail }) {
  const t = await getTranslations();
  const group = activity.groups[0];
  return group ? (
    <LinkButton href={`/groups/${group.id}/film?why=1#film-age`}>
      {t("film.check.toSettings")}
    </LinkButton>
  ) : null;
}

/** "Fråga motståndarna": the answer so far, a team in the service, or a link to send. */
export async function FilmAsk({
  films,
  activity,
  link,
  q,
  hits,
}: {
  films: FilmList;
  activity: ActivityDetail;
  /** Made just now; shown once. */
  link: string | null;
  q: string;
  hits: FilmOpponentList | null;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const { agreement } = films;
  const when = (iso: string, dateStyle: "medium" | "full") =>
    formatDateTime(iso, { locale, timeZone: activity.timeZone, dateStyle });
  const message = link
    ? t("film.ask.message", {
        team: activity.groups.map((g) => g.name).join(", "),
        date: when(activity.startsAt, "medium"),
        days: films.keepDays,
        link,
      })
    : null;
  const ways = (
    <div className="space-y-4">
      <form method="get" className="space-y-2" role="search" data-testid="film-search">
        <p className="text-sm">{t("film.ask.search")}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 space-y-1 text-sm sm:max-w-xs">
            <span className="block font-medium">{t("film.ask.searchLabel")}</span>
            <input name="q" defaultValue={q} minLength={2} maxLength={80} className={inputClass} />
          </label>
          <button type="submit" className={secondaryButtonClass}>
            {t("film.ask.searchButton")}
          </button>
        </div>
      </form>
      {hits && hits.items.length === 0 ? (
        <p className="text-sm" data-testid="film-no-hits">
          {t("film.ask.noHits")}
        </p>
      ) : null}
      {hits && hits.items.length > 0 ? (
        <ul className="divide-y divide-border" data-testid="film-hits">
          {hits.items.map((hit) => (
            <li key={hit.groupId} className="flex flex-wrap items-center gap-3 py-2">
              <span className="min-w-0">
                {hit.team} <span className="text-sm text-muted">{hit.club}</span>
              </span>
              <ActionForm action="film-ask-team" back={`/activities/${activity.id}/films`}>
                <input type="hidden" name="activityId" value={activity.id} />
                <input type="hidden" name="teamClubId" value={hit.clubId} />
                <input type="hidden" name="teamGroupId" value={hit.groupId} />
                <button type="submit" className={secondaryButtonClass}>
                  {t("film.ask.askTeam", { team: hit.team })}
                </button>
              </ActionForm>
            </li>
          ))}
        </ul>
      ) : null}
      <ActionForm
        action="film-link"
        to="/actions/film-link"
        back={`/activities/${activity.id}/films`}
        className="space-y-2"
      >
        <input type="hidden" name="activityId" value={activity.id} />
        <p className="text-sm">{t("film.ask.linkHint")}</p>
        <button type="submit" className={secondaryButtonClass} data-testid="film-link">
          {t("film.ask.link")}
        </button>
      </ActionForm>
    </div>
  );
  return (
    <section
      aria-labelledby="film-ask"
      className="space-y-3 rounded-lg border border-border bg-raised p-4"
      data-testid="film-ask"
    >
      <h2 id="film-ask" className="text-lg font-semibold">
        {t("film.ask.title")}
      </h2>
      {agreement ? (
        <div data-testid="film-agreement" data-state={agreement.state}>
          <p className="font-medium">{t(`film.ask.state.${agreement.state}`)}</p>
          <p className="text-sm text-muted">
            {agreement.askedTeam
              ? t("film.ask.askedTeam", agreement.askedTeam)
              : t("film.ask.askedLink")}
          </p>
          {agreement.answeredBy && agreement.answeredAt ? (
            <p className="text-sm text-muted">
              {t("film.ask.answeredBy", {
                ...agreement.answeredBy,
                date: when(agreement.answeredAt, "medium"),
              })}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-sm">{t("film.ask.text")}</p>
      )}
      {message ? (
        <div
          className="space-y-2 rounded-md border border-accent bg-accent-soft p-3"
          data-testid="film-link-ready"
        >
          <p className="font-medium">{t("film.ask.linkReady")}</p>
          <p className="break-words rounded-md bg-bg px-3 py-2 text-sm">{message}</p>
          <Copy text={message} what={t("film.ask.title")} />
          <p className="text-sm">{t("film.ask.linkOnce")}</p>
        </div>
      ) : null}
      {agreement && !hits ? (
        <details>
          <summary className={openerClass}>{t("film.ask.again")}</summary>
          <div className="mt-3">{ways}</div>
        </details>
      ) : (
        ways
      )}
    </section>
  );
}
