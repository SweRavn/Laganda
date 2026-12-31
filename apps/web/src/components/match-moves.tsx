// SPDX-License-Identifier: AGPL-3.0-only
// Moving a match between clubs (P3.42 part D, docs/dpia-moving-matches.md):
// asking other teams for a new time, what they answer, and choosing one. What
// is in the way is only ever the own team's. Beside every choice: that the
// federation's rules hold (match-moves-asked.tsx has the side that is asked).
import {
  type ActivityDetail,
  type InTheWay,
  localDate,
  MATCH_MOVE_LIMITS,
  MATCH_MOVE_REASONS,
  type MatchMove,
  type MatchMoveOpponentList,
  type MatchMoveStatus,
  type MatchMoveTeam,
} from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { openerClass, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { requireSession } from "../server/data.ts";
import {
  ASK_FORM,
  chosenTeams,
  type Fields,
  rowsOf,
  startsOf,
  teamValue,
} from "../server/match-move-form.ts";
import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { Copy } from "./copy.tsx";
import { dateAndSpan, timeSpan } from "./facilities.tsx";
import { MatchMoveCheck } from "./match-move-check.tsx";
import { ActivityPlaceStatus } from "./place-booking.tsx";

export const moveCardClass = "space-y-3 rounded-lg border border-border bg-raised p-4";
type Span = { startsAt: string; endsAt: string };

/** The last minute to answer in: a request often ends when a day begins. */
export async function answerUntil(expiresAt: string, timeZone: string): Promise<string> {
  return formatDateTime(new Date(Date.parse(expiresAt) - 60_000).toISOString(), {
    locale: await getLocale(),
    timeZone,
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/** What the own team already has at a time. `null`: not looked at. */
export async function InTheWayList({
  items,
  timeZone,
}: {
  items: readonly InTheWay[] | null;
  timeZone: string;
}) {
  if (items === null) return null;
  const [t, locale] = await Promise.all([getTranslations("matchMoves.inTheWay"), getLocale()]);
  if (items.length === 0) return <p className="text-sm text-muted">{t("nothing")}</p>;
  return (
    <div className="text-sm" data-testid="in-the-way">
      <p>{t("already")}</p>
      <ul className="list-disc ps-5">
        {items.map((a) => (
          <li key={a.activityId}>
            <TextLink href={`/activities/${a.activityId}`}>
              {a.allDay
                ? t("allDay", { title: a.title })
                : t("timed", { title: a.title, span: timeSpan(a, locale, timeZone) })}
            </TextLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** On the activity's own page, for those who plan it. */
export async function ActivityMove({ activity }: { activity: ActivityDetail }) {
  const { move } = activity;
  if (!move) return null;
  const [t, locale] = await Promise.all([getTranslations("matchMoves.onActivity"), getLocale()]);
  const when = move.agreed && dateAndSpan(move.agreed, locale, activity.timeZone);
  const name = activity.matchCalendar?.name;
  return (
    <>
      <dt className="text-muted">{t("label")}</dt>
      <dd data-testid="activity-move-state" data-state={move.state}>
        {!when ? t("open") : name ? t("applying", { when, name }) : t("applyingPlain", { when })}{" "}
        <TextLink href={`/activities/${activity.id}/move`}>
          {t(when ? "seeMore" : "seeAnswers")}
        </TextLink>
      </dd>
    </>
  );
}

// --- Asking --------------------------------------------------------------------------------

export async function MatchMoveAsk({
  activity,
  fields,
  hits,
  inTheWay,
}: {
  activity: ActivityDetail;
  /** What was typed when the form came back; else empty. */
  fields: Fields;
  /** Null: nothing was searched for. */
  hits: MatchMoveOpponentList | null;
  /** By row, where it was looked at without JavaScript. */
  inTheWay: ReadonlyMap<number, readonly InTheWay[]>;
}) {
  const [t, tAll, locale, session] = await Promise.all([
    getTranslations("matchMoves"),
    getTranslations(),
    getLocale(),
    requireSession(),
  ]);
  const { timeZone } = activity;
  const [timeRows, linkRows] = [rowsOf(fields, "timerows", 2), rowsOf(fields, "linkrows", 1)];
  const chosen = chosenTeams(fields);
  const found = (hits?.items ?? []).filter((h) => !chosen.some((c) => c.groupId === h.groupId));
  const today = localDate(new Date(), timeZone);
  const box = (value: string, label: string, checked: boolean) => (
    <li key={value}>
      <label className="flex items-start gap-3 py-1">
        <input
          type="checkbox"
          name="team"
          value={value}
          defaultChecked={checked}
          className="mt-1"
          data-testid="move-team"
        />
        <span className="min-w-0 break-words">{label}</span>
      </label>
    </li>
  );
  const texts = {
    already: t("inTheWay.already"),
    nothing: t("inTheWay.nothing"),
    timed: t("inTheWay.timed", { title: "{title}", span: "{span}" }),
    allDay: t("inTheWay.allDay", { title: "{title}" }),
  };
  return (
    <ActionForm
      action={ASK_FORM}
      to="/actions/match-move"
      back={`/activities/${activity.id}/move`}
      className="space-y-6"
      testId="move-ask"
      guard
    >
      <input type="hidden" name="activityId" value={activity.id} />
      <input type="hidden" name="timeZone" value={timeZone} />
      <input type="hidden" name="timerows" value={timeRows} />
      <input type="hidden" name="linkrows" value={linkRows} />
      <fieldset id="teams" className="space-y-3">
        <legend className="text-lg font-semibold">{t("ask.teams")}</legend>
        <p className="text-sm text-muted">{t("ask.teamsHint")}</p>
        {chosen.length > 0 ? (
          <div data-testid="move-chosen">
            <p className="font-medium">{t("ask.chosen")}</p>
            <ul>{chosen.map((c) => box(teamValue(c), c.label, true))}</ul>
          </div>
        ) : null}
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 space-y-1 text-sm sm:max-w-xs">
            <span className="block font-medium">{t("ask.search")}</span>
            <input
              name="q"
              defaultValue={fields.get("q") || (activity.opponent ?? "")}
              maxLength={80}
              className={inputClass}
            />
          </label>
          <button
            type="submit"
            name="do"
            value="search"
            formNoValidate
            className={secondaryButtonClass}
            data-testid="move-search"
          >
            {t("ask.searchButton")}
          </button>
        </div>
        {hits && hits.items.length === 0 ? (
          <p role="status" className="text-sm" data-testid="move-no-hits">
            {t("ask.noHits")}
          </p>
        ) : null}
        {found.length > 0 ? (
          <div data-testid="move-hits">
            <p role="status" className="font-medium">
              {t("ask.hits")}
            </p>
            <ul>
              {found.map(({ clubId, groupId, team, club }) => {
                const label = t("ask.hit", { team, club });
                return box(teamValue({ clubId, groupId, label }), label, false);
              })}
            </ul>
          </div>
        ) : null}
        <div className="space-y-2">
          <p className="font-medium">{t("ask.links")}</p>
          <p className="text-sm text-muted">{t("ask.linksHint")}</p>
          {Array.from({ length: linkRows }, (_, i) => (
            <label key={i} className="block space-y-1 text-sm sm:max-w-xs">
              <span className="block">{t("ask.linkName")}</span>
              <input
                name={`link.${i}`}
                defaultValue={fields.get(`link.${i}`)}
                maxLength={80}
                className={inputClass}
                data-testid={`move-link-${i}`}
              />
            </label>
          ))}
          {linkRows < MATCH_MOVE_LIMITS.teams ? (
            <button
              type="submit"
              name="do"
              value="linkrows"
              formNoValidate
              className={secondaryButtonClass}
            >
              {t("ask.moreLinks")}
            </button>
          ) : null}
        </div>
      </fieldset>
      <fieldset id="times" className="space-y-3">
        <legend className="text-lg font-semibold">{t("ask.times")}</legend>
        <p className="text-sm text-muted">{t("ask.timesHint")}</p>
        {Array.from({ length: timeRows }, (_, i) => (
          <div key={i} role="group" aria-label={t("ask.time", { number: i + 1 })}>
            <div className="flex flex-wrap items-end gap-2">
              <label className="space-y-1 text-sm">
                <span className="block font-medium">{t("ask.date")}</span>
                <input
                  type="date"
                  name={`date.${i}`}
                  min={today}
                  required={i === 0}
                  defaultValue={fields.get(`date.${i}`)}
                  className={inputClass}
                  data-testid={`move-date-${i}`}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="block font-medium">{t("ask.start")}</span>
                <input
                  type="time"
                  name={`startTime.${i}`}
                  required={i === 0}
                  defaultValue={fields.get(`startTime.${i}`)}
                  className={inputClass}
                  data-testid={`move-start-${i}`}
                />
              </label>
            </div>
            <MatchMoveCheck
              row={i}
              activityId={activity.id}
              csrf={session.record.csrf}
              timeZone={timeZone}
              locale={locale}
              texts={texts}
            >
              <InTheWayList items={inTheWay.get(i) ?? null} timeZone={timeZone} />
            </MatchMoveCheck>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {timeRows < MATCH_MOVE_LIMITS.times ? (
            <button
              type="submit"
              name="do"
              value="timerows"
              formNoValidate
              className={secondaryButtonClass}
              data-testid="move-more-times"
            >
              {t("ask.moreTimes")}
            </button>
          ) : null}
          {/* With JavaScript it is said as soon as a time is written. */}
          <noscript>
            <button
              type="submit"
              name="do"
              value="check"
              formNoValidate
              className={secondaryButtonClass}
              data-testid="move-check"
            >
              {t("ask.check")}
            </button>
          </noscript>
        </div>
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="text-lg font-semibold">{t("reasonLabel")}</legend>
        {MATCH_MOVE_REASONS.map((reason) => (
          <label key={reason} className="flex items-center gap-3 py-1">
            <input
              type="radio"
              name="reason"
              value={reason}
              required
              defaultChecked={fields.get("reason") === reason}
              data-testid={`move-reason-${reason}`}
            />
            {t(`reasons.${reason}`)}
          </label>
        ))}
      </fieldset>
      <Words value={fields.get("words")} label={t("ask.words")} />
      <div className="space-y-2">
        <p className="text-sm">{t("ask.until")}</p>
        <button type="submit" name="do" value="ask" className={buttonClass} data-testid="move-send">
          {t("ask.send")}
        </button>
        <p className="text-sm text-muted">{tAll("matchMoves.rules")}</p>
      </div>
    </ActionForm>
  );
}

async function Words({ value, label }: { value: string; label: string }) {
  const t = await getTranslations("matchMoves.ask");
  return (
    <label className="block space-y-1">
      <span className="block font-medium">{label}</span>
      <textarea
        name="words"
        rows={3}
        maxLength={MATCH_MOVE_LIMITS.words}
        defaultValue={value}
        className={inputClass}
        data-testid="move-words"
      />
      <span className="block text-sm text-muted">{t("wordsHint")}</span>
    </label>
  );
}

/** By row, what the form's times are, for asking what is in the way. */
export function askedTimes(fields: Fields, timeZone: string): { row: number; startsAt: string }[] {
  const starts = startsOf(fields, timeZone);
  return starts.flatMap((startsAt, row) =>
    startsAt && startsAt !== "invalid" && starts.indexOf(startsAt) === row
      ? [{ row, startsAt }]
      : [],
  );
}

// --- The request there is ------------------------------------------------------------------

export async function MatchMoveRequest({
  activity,
  move,
  applyIn,
  links,
}: {
  activity: ActivityDetail;
  move: MatchMove;
  applyIn: MatchMoveStatus["applyIn"];
  /** Made just now, by the question to the team; shown once. */
  links: Readonly<Record<string, string>>;
}) {
  const [t, locale] = await Promise.all([getTranslations("matchMoves"), getLocale()]);
  const { state, timeZone, teams } = move;
  const open = state === "open";
  const when = (span: Span) => dateAndSpan(span, locale, timeZone);
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone, dateStyle: "medium" });
  const chosen = move.times.find((x) => x.id === move.chosenTimeId);
  const own = (
    <>
      <input type="hidden" name="activityId" value={activity.id} />
      <input type="hidden" name="moveId" value={move.id} />
    </>
  );
  const asked = teams.filter((team) => !team.removed);
  return (
    <div className="space-y-6" data-testid="move-request" data-state={state}>
      <section aria-labelledby="move-state" className={moveCardClass}>
        <h2 id="move-state" className="text-lg font-semibold">
          {t(`states.${state}`)}
        </h2>
        {chosen && state === "applying" ? (
          <Applying when={when(chosen)} applyIn={applyIn} />
        ) : chosen && state === "moved" ? (
          <>
            <p data-testid="move-moved">{t("decided.moved", { when: when(chosen) })}</p>
            {/* Whether its place is booked at the new time. */}
            <ActivityPlaceStatus activity={activity} />
            <p className="text-sm">{t("rules")}</p>
          </>
        ) : chosen ? (
          <p>{t("decided.wasMoved", { when: when(chosen) })}</p>
        ) : null}
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted">{t(open ? "matchTime" : "timeWhenAsked")}</dt>
          <dd>{when(move.from)}</dd>
          <dt className="text-muted">{t("reasonLabel")}</dt>
          <dd>
            {t(`reasons.${move.reason}`)}
            {move.words ? (
              <span className="block break-words whitespace-pre-line" data-testid="move-own-words">
                {move.words}
              </span>
            ) : null}
          </dd>
        </dl>
        <p className="text-sm text-muted">
          {t("open.askedBy", {
            name: move.askedBy ? personLabel(move.askedBy) : t("aLeader"),
            date: date(move.askedAt),
          })}{" "}
          {open ? t("open.until", { date: await answerUntil(move.expiresAt, timeZone) }) : null}
        </p>
        {open ? (
          <details data-testid="move-change-words">
            <summary className={openerClass}>{t("open.changeWords")}</summary>
            <ActionForm action="match-move-words" className="mt-2 space-y-2">
              {own}
              <Words value={move.words ?? ""} label={t("open.words")} />
              <button type="submit" className={buttonClass}>
                {t("open.saveWords")}
              </button>
            </ActionForm>
          </details>
        ) : null}
      </section>
      {asked.map((team) =>
        links[team.id] ? (
          <LinkReady
            key={team.id}
            link={links[team.id]!}
            team={team.name}
            own={activity.groups.map((g) => g.name).join(", ")}
            date={date(move.from.startsAt)}
          />
        ) : null,
      )}
      <section aria-labelledby="move-times" className="space-y-3">
        <h2 id="move-times" className="text-lg font-semibold">
          {t("open.times")}
        </h2>
        {open ? (
          <p className="text-sm">
            {applyIn ? t("open.chooseApplies", { name: applyIn.name }) : t("open.chooseMoves")}{" "}
            {t("rules")}
          </p>
        ) : null}
        <ul className="space-y-3">
          {move.times.map((time) => (
            <li
              key={time.id}
              className={moveCardClass}
              data-testid="move-time"
              data-agreed={time.agreed}
            >
              <h3 className="font-medium">{when(time)}</h3>
              {open ? <InTheWayList items={time.inTheWay} timeZone={timeZone} /> : null}
              <ul className="space-y-1 text-sm">
                {asked.map((team) => {
                  const can = team.answers.find((a) => a.timeId === time.id)?.can;
                  return (
                    <li key={team.id} data-testid="move-answer">
                      <span className="break-words">{team.name}</span>
                      {": "}
                      <span className="font-medium">
                        {t(can === undefined ? "notAnswered" : can ? "can" : "cannot")}
                      </span>
                      {can !== undefined && !team.counts ? (
                        <span className="text-muted"> ({t("open.toConfirm")})</span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {open && time.agreed ? (
                <ActionForm action="match-move-choose" className="space-y-2">
                  {own}
                  <input type="hidden" name="timeId" value={time.id} />
                  <p className="text-sm">{t("open.agreed")}</p>
                  <button type="submit" className={buttonClass} data-testid="move-choose">
                    {t("open.choose")}
                  </button>
                </ActionForm>
              ) : null}
            </li>
          ))}
        </ul>
        {open && !move.times.some((x) => x.agreed) ? (
          <p className="text-sm text-muted">{t("open.noneAgreed")}</p>
        ) : null}
      </section>
      <section aria-labelledby="move-teams" className="space-y-3">
        <h2 id="move-teams" className="text-lg font-semibold">
          {t(open ? "open.teams" : "open.answers")}
        </h2>
        <ul className="space-y-3">
          {teams.map((team) => (
            <AskedTeam
              key={team.id}
              team={team}
              own={own}
              open={open}
              date={date}
              removable={asked.length > 1}
              refused={team.answers.length > 0 && team.answers.every((a) => !a.can) && team.counts}
            />
          ))}
        </ul>
      </section>
      {open || state === "applying" ? (
        <details data-testid="move-withdraw">
          <summary className={openerClass}>{t("open.withdraw")}</summary>
          <ActionForm action="match-move-withdraw" className="mt-2 space-y-2">
            {own}
            <p className="text-sm">{t(open ? "open.withdrawHint" : "open.withdrawAgreedHint")}</p>
            <button
              type="submit"
              className={secondaryButtonClass}
              data-testid="move-withdraw-confirm"
            >
              {t("open.withdraw")}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}

/** Agreed, and the federation's system decides: what is left to do. */
async function Applying({ when, applyIn }: { when: string; applyIn: MatchMoveStatus["applyIn"] }) {
  const t = await getTranslations("matchMoves");
  return (
    <div
      className="space-y-2 rounded-md border border-accent bg-accent-soft p-3"
      data-testid="move-applying"
    >
      <p className="font-medium">{t("decided.agreedTime")}</p>
      <p className="rounded-md bg-bg px-3 py-2" data-testid="move-agreed-time">
        {when}
      </p>
      <Copy text={when} what={t("decided.agreedTime")} />
      {applyIn ? (
        <>
          <p className="text-sm">{t("decided.applyText", { name: applyIn.name })}</p>
          {applyIn.link ? (
            <p>
              <TextLink
                href={applyIn.link}
                rel="noopener noreferrer"
                target="_blank"
                data-testid="move-apply"
              >
                {t("decided.apply", { name: applyIn.name })}
              </TextLink>
            </p>
          ) : null}
        </>
      ) : null}
      <p className="text-sm">{t("rules")}</p>
    </div>
  );
}

async function LinkReady({
  link,
  team,
  own,
  date,
}: {
  link: string;
  team: string;
  own: string;
  date: string;
}) {
  const t = await getTranslations("matchMoves.linkReady");
  const message = t("message", { team: own, date, link });
  return (
    <div
      className="space-y-2 rounded-md border border-accent bg-accent-soft p-3"
      data-testid="move-link-ready"
    >
      <p className="font-medium">{t("title", { team })}</p>
      <p className="rounded-md bg-bg px-3 py-2 text-sm break-words">{message}</p>
      <Copy text={message} what={t("what", { team })} />
      <p className="text-sm">{t("once")}</p>
    </div>
  );
}

async function AskedTeam({
  team,
  own,
  open,
  date,
  removable,
  refused,
}: {
  team: MatchMoveTeam;
  own: ReactNode;
  open: boolean;
  date: (iso: string) => string;
  removable: boolean;
  /** It can make none of the times. */
  refused: boolean;
}) {
  const t = await getTranslations("matchMoves");
  const fields = (
    <>
      {own}
      <input type="hidden" name="askId" value={team.id} />
    </>
  );
  const asked = open && !team.removed;
  const name = team.answeredBy?.name ?? t("aLeader");
  return (
    <li className={moveCardClass} data-testid="move-asked-team" data-kind={team.kind}>
      <div>
        <h3 className="font-medium break-words">
          {team.name}
          {team.club ? <span className="text-sm text-muted">, {team.club}</span> : null}
        </h3>
        {team.removed ? (
          <p className="text-sm text-muted">{t("open.removed")}</p>
        ) : team.gone ? (
          <p className="text-sm">{t("open.gone")}</p>
        ) : null}
        {team.answeredAt ? (
          <p className="text-sm" data-testid="move-answered-by">
            {team.answeredBy?.role
              ? t("open.answeredByRole", {
                  name,
                  role: team.answeredBy.role,
                  date: date(team.answeredAt),
                })
              : t("open.answeredBy", { name, date: date(team.answeredAt) })}
            {refused ? ` ${t("open.saidNo")}` : null}
          </p>
        ) : asked && !team.gone ? (
          <p className="text-sm text-muted">{t("open.waits")}</p>
        ) : null}
      </div>
      {asked && team.kind === "link" && team.answeredAt && !team.counts ? (
        <ActionForm action="match-move-confirm" className="space-y-2">
          {fields}
          <input type="hidden" name="answeredAt" value={team.answeredAt} />
          <p className="text-sm">{t("open.confirmText")}</p>
          <button type="submit" className={buttonClass} data-testid="move-confirm">
            {t("open.confirm")}
          </button>
          <p className="text-sm text-muted">{t("open.notRight")}</p>
        </ActionForm>
      ) : null}
      {asked && team.kind === "link" ? (
        <ActionForm action="match-move-link" to="/actions/match-move" className="space-y-1">
          {fields}
          <button type="submit" className={secondaryButtonClass} data-testid="move-new-link">
            {t("open.newLink")}
          </button>
          <p className="text-sm text-muted">{t("open.newLinkHint")}</p>
        </ActionForm>
      ) : null}
      {asked && removable ? (
        <details>
          <summary className={openerClass}>{t("open.remove", { team: team.name })}</summary>
          <ActionForm action="match-move-remove-team" className="mt-2 space-y-2">
            {fields}
            <p className="text-sm">{t("open.removeHint")}</p>
            <button type="submit" className={secondaryButtonClass} data-testid="move-remove-team">
              {t("open.remove", { team: team.name })}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </li>
  );
}
