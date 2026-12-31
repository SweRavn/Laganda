// SPDX-License-Identifier: AGPL-3.0-only
// What another club asks a team about its match (P3.42 part D): can or cannot
// for every time, which match it is in one's own calendar, and what became of
// it. Never which other teams are asked, or what they answer.
import { type AskedMatchMove, type AskedMatchMoveList } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { LinkButton, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "./action-form.tsx";
import { dateAndSpan } from "./facilities.tsx";
import { answerUntil, InTheWayList, moveCardClass } from "./match-moves.tsx";

type Item = AskedMatchMoveList["items"][number];

const statusOf = (a: Pick<Item, "state" | "answeredAt">) =>
  a.state === "open"
    ? a.answeredAt
      ? "answered"
      : "unanswered"
    : a.state === "applying"
      ? "agreed"
      : a.state === "moved"
        ? "moved"
        : "closed";

export async function AskedMatchMoveItem({ groupId, item }: { groupId: string; item: Item }) {
  const [t, locale] = await Promise.all([getTranslations("matchMoves.asked"), getLocale()]);
  const status = statusOf(item);
  return (
    <li className={moveCardClass} data-testid="asked-move" data-status={status}>
      <div>
        <p className="font-medium break-words">
          <TextLink href={`/groups/${groupId}/match-moves/${item.id}`}>
            {t("question", { team: item.team })}
          </TextLink>
        </p>
        <p className="text-sm break-words">
          {item.club}
          {" · "}
          {dateAndSpan(item.from, locale, item.timeZone)}
        </p>
        <p className="text-sm text-muted">
          {t(`status.${status}`)}
          {item.state === "open"
            ? ` · ${t("until", { date: await answerUntil(item.expiresAt, item.timeZone) })}`
            : null}
        </p>
      </div>
    </li>
  );
}

export async function AskedMatchMoveView({
  groupId,
  asked,
}: {
  groupId: string;
  asked: AskedMatchMove;
}) {
  const [t, locale] = await Promise.all([getTranslations("matchMoves"), getLocale()]);
  const { timeZone } = asked;
  const open = asked.state === "open";
  const until = open ? await answerUntil(asked.expiresAt, timeZone) : null;
  return (
    <div className="space-y-6" data-testid="asked-move-page" data-state={asked.state}>
      <section aria-labelledby="asked-match" className={moveCardClass}>
        <h2 id="asked-match" className="text-lg font-semibold break-words">
          {t("asked.from", { team: asked.team, club: asked.club })}
        </h2>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted">{t("asked.match")}</dt>
          <dd>
            {t("asked.matchOf", {
              when: dateAndSpan(asked.from, locale, timeZone),
              opponent: asked.opponent ?? "none",
            })}
          </dd>
          <dt className="text-muted">{t("reasonLabel")}</dt>
          <dd>
            {t(`reasons.${asked.reason}`)}
            {asked.words ? (
              <span className="block break-words whitespace-pre-line">{asked.words}</span>
            ) : null}
          </dd>
        </dl>
        <p className="text-sm text-muted">
          {t("asked.askedBy", { name: sentence(asked.askedBy?.name ?? t("aLeader")) })}{" "}
          {asked.otherTeams > 0 ? t("asked.otherTeams", { count: asked.otherTeams }) : null}{" "}
          {until ? t("asked.until", { date: until }) : null}
        </p>
      </section>
      {open ? null : <Ended groupId={groupId} asked={asked} />}
      {asked.answeredAt ? <Answered asked={asked} /> : null}
      {open ? <AnswerForm groupId={groupId} asked={asked} /> : null}
    </div>
  );
}

/** "en ledare i laget" first in a sentence. */
export const sentence = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/** What the team has answered: also a colleague's, seen before it is changed. */
async function Answered({ asked }: { asked: AskedMatchMove }) {
  const [t, locale] = await Promise.all([getTranslations("matchMoves"), getLocale()]);
  const { timeZone, answeredAt, answeredBy } = asked;
  const date = formatDateTime(answeredAt!, {
    locale,
    timeZone,
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <section aria-labelledby="our-answer" className="space-y-2" data-testid="asked-answered">
      <h2 id="our-answer" className="text-lg font-semibold">
        {t("asked.yourAnswer")}
      </h2>
      <ul>
        {asked.times.map((time) => (
          <li key={time.id}>
            {dateAndSpan(time, locale, timeZone)}
            {": "}
            <span className="font-medium">{t(time.can ? "can" : "cannot")}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted">
        {answeredBy
          ? t("asked.answeredBy", { name: personLabel(answeredBy), date })
          : t("asked.answeredBySomeone", { date })}
      </p>
    </section>
  );
}

async function AnswerForm({ groupId, asked }: { groupId: string; asked: AskedMatchMove }) {
  const [t, locale] = await Promise.all([getTranslations("matchMoves"), getLocale()]);
  const { timeZone, candidates } = asked;
  const answered = asked.answeredAt !== null;
  // Likely the one: the match that begins just then, or the only one. It is shown before the answer is sent.
  const matches = candidates.filter((c) => c.kind === "match");
  const sameTime = matches.filter(
    (c) => Date.parse(c.startsAt) === Date.parse(asked.from.startsAt),
  );
  const [likely, ...others] = sameTime.length > 0 ? sameTime : matches;
  const pointed =
    asked.calendar === "not_there"
      ? "none"
      : (asked.activityId ?? (!answered && others.length === 0 ? likely?.activityId : null));
  return (
    <ActionForm
      action="match-move-answer"
      back={`/groups/${groupId}/match-moves/${asked.id}`}
      className="space-y-4"
      testId="asked-answer"
    >
      <input type="hidden" name="groupId" value={groupId} />
      <input type="hidden" name="askId" value={asked.id} />
      <input type="hidden" name="seenAnsweredAt" value={asked.answeredAt ?? ""} />
      <div>
        <h2 className="text-lg font-semibold">{t(answered ? "asked.change" : "asked.answer")}</h2>
        <p className="text-sm text-muted">
          {t("asked.answerHint")} {t("asked.allNo")}
        </p>
      </div>
      {asked.times.map((time) => (
        <div key={time.id} className={moveCardClass} data-testid="asked-time">
          <fieldset className="space-y-2">
            <legend className="font-medium">{dateAndSpan(time, locale, timeZone)}</legend>
            <InTheWayList items={time.inTheWay} timeZone={timeZone} />
            <CanOrCannot timeId={time.id} can={time.can} />
          </fieldset>
        </div>
      ))}
      {candidates.length === 0 ? (
        <>
          <input type="hidden" name="match" value="none" />
          <p className="text-sm">{t("asked.noCandidate")}</p>
        </>
      ) : (
        <div className={moveCardClass}>
          <fieldset className="space-y-2">
            <legend className="font-medium">{t("asked.calendar")}</legend>
            <p className="text-sm text-muted">{t("asked.calendarHint")}</p>
            {candidates.map((c) => (
              <label key={c.activityId} className="flex items-start gap-3 py-1">
                <input
                  type="radio"
                  name="match"
                  value={c.activityId}
                  defaultChecked={pointed === c.activityId}
                  className="mt-1"
                  data-testid="asked-candidate"
                />
                <span className="min-w-0 break-words">
                  {t("asked.candidate", {
                    title: c.title,
                    opponent: c.opponent ?? "none",
                    when: dateAndSpan(c, locale, timeZone),
                  })}
                </span>
              </label>
            ))}
            <label className="flex items-start gap-3 py-1">
              <input
                type="radio"
                name="match"
                value="none"
                defaultChecked={pointed === "none"}
                className="mt-1"
                data-testid="asked-not-there"
              />
              {t("asked.notThere")}
            </label>
          </fieldset>
        </div>
      )}
      <button type="submit" className={buttonClass} data-testid="asked-send">
        {t("asked.send")}
      </button>
      <p className="text-sm text-muted">{t("rules")}</p>
    </ActionForm>
  );
}

/** The two answers to a time, alike: neither is the one we want. */
export async function CanOrCannot({ timeId, can }: { timeId: string; can: boolean | null }) {
  const t = await getTranslations("matchMoves");
  return (
    <div className="flex flex-wrap gap-x-6">
      <input type="hidden" name="times" value={timeId} />
      {([true, false] as const).map((value) => (
        <label key={String(value)} className="flex items-center gap-3 py-1">
          <input
            type="radio"
            name={`can.${timeId}`}
            value={value ? "yes" : "no"}
            required
            defaultChecked={can === value}
            data-testid={value ? "move-can" : "move-cannot"}
          />
          {t(value ? "can" : "cannot")}
        </label>
      ))}
    </div>
  );
}

/** The request is over: what was agreed on, and what became of the match in our own calendar. */
async function Ended({ groupId, asked }: { groupId: string; asked: AskedMatchMove }) {
  const [t, locale] = await Promise.all([getTranslations("matchMoves.asked"), getLocale()]);
  const { state, outcome, activityId } = asked;
  const chosen = asked.times.find((x) => x.id === asked.chosenTimeId);
  const when = chosen ? dateAndSpan(chosen, locale, asked.timeZone) : "";
  if (state === "open") return null;
  const how = chosen && state === "moved" ? (outcome ?? "pending") : null;
  return (
    <section
      role="status"
      className="space-y-2 rounded-md border border-accent bg-accent-soft p-3"
      data-testid="asked-ended"
      data-outcome={how}
    >
      <p className="font-medium">{t(`ended.${state}`, { when })}</p>
      {how ? <p>{t(`outcomes.${how}`)}</p> : null}
      {how === "none" || how === "gone" ? (
        <LinkButton href={`/groups/${groupId}/activities/new`}>{t("addMatch")}</LinkButton>
      ) : activityId ? (
        <TextLink href={`/activities/${activityId}`}>{t("openMatch")}</TextLink>
      ) : null}
    </section>
  );
}
