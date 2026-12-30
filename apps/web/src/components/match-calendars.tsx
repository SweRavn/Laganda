// SPDX-License-Identifier: AGPL-3.0-only
// A team's matches from a calendar link (P3.43 part A, ADR 0105): the guide
// and the field, what a calendar holds before anyone says yes, the links the
// team has with what waits for an answer, and what an activity's form says
// about a match whose time is decided elsewhere. Server components; the lists
// need no script of their own.
import { enumKey, type MessageKey } from "@laganda/i18n";
import {
  type ActivityDetail,
  MATCH_CALENDAR_LIMITS,
  MATCH_LEFT_REASONS,
  MATCH_SYSTEMS,
  type MatchCalendar,
  type MatchCalendarEntry,
  type MatchCalendarPreview,
} from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { openerClass, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { TapChoice } from "./tap-choice.tsx";

const cardClass = "space-y-4 rounded-lg border border-border bg-raised p-4";
const rowClass = "space-y-2 border-t border-border pt-3 first:border-t-0 first:pt-0";

/** Dates and times in the club's zone, whatever the viewer's. */
async function times(timeZone: string) {
  const locale = await getLocale();
  return (iso: string) =>
    formatDateTime(iso, { locale, dateStyle: "medium", timeStyle: "short", timeZone });
}

const versus = (m: { home: string; away: string }) => `${m.home} – ${m.away}`;

/** Where to find the link, and the field for it. */
export async function AddMatchCalendar({ groupId }: { groupId: string }) {
  const t = await getTranslations();
  return (
    <div className="space-y-4">
      {MATCH_SYSTEMS.map((system) => (
        <section key={system.key} aria-labelledby={`guide-${system.key}`} className="space-y-2">
          <h3 id={`guide-${system.key}`} className="font-medium">
            {t("matchCalendar.guide", { name: system.name })}
          </h3>
          <ol className="list-decimal space-y-1 pl-5">
            {Array.from({ length: system.steps }, (_, i) => (
              <li key={i}>{t(`matchCalendar.guides.${system.key}.${i + 1}` as MessageKey)}</li>
            ))}
          </ol>
        </section>
      ))}
      <ActionForm action="match-calendar-preview" className="space-y-3" testId="match-calendar-add">
        <input type="hidden" name="groupId" value={groupId} />
        <label className="block space-y-1">
          <span className="text-sm">{t("matchCalendar.address")}</span>
          {/* Not type="url": "webcal://" is a fine beginning, and spaces are taken away. */}
          <input
            name="address"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            required
            maxLength={MATCH_CALENDAR_LIMITS.address}
            className={inputClass}
            data-testid="match-calendar-address"
          />
          <span className="block text-xs text-muted">{t("matchCalendar.addressHint")}</span>
        </label>
        <button type="submit" className={buttonClass} data-testid="match-calendar-show">
          {t("matchCalendar.show")}
        </button>
        <p className="text-sm text-muted">{t("matchCalendar.otherSystems")}</p>
      </ActionForm>
    </div>
  );
}

/** What the calendar holds; nothing is stored until the button at the end. */
export async function MatchCalendarPreviewView({
  groupId,
  preview,
}: {
  groupId: string;
  preview: MatchCalendarPreview;
}) {
  const [t, when] = await Promise.all([getTranslations(), times(preview.timeZone)]);
  const { teamName, matches, left } = preview;
  const own = (
    <>
      <input type="hidden" name="groupId" value={groupId} />
      <input type="hidden" name="calendar" value={preview.token} />
    </>
  );
  return (
    <section aria-labelledby="match-preview" className={cardClass} data-testid="match-preview">
      <div>
        <h2 id="match-preview" className="text-lg font-semibold">
          {t("matchCalendar.preview.title", { name: preview.name })}
        </h2>
        <p className="text-sm text-muted">{t("matchCalendar.preview.nothingYet")}</p>
      </div>
      {preview.teamNames.length > 0 ? (
        <ActionForm action="match-calendar-preview" className="space-y-2">
          {own}
          <fieldset className="space-y-2">
            <legend className="font-medium">{t("matchCalendar.preview.team")}</legend>
            <div className="flex flex-wrap gap-2">
              {preview.teamNames.map((name) => (
                <TapChoice
                  key={name}
                  name="teamName"
                  value={name}
                  chosen={name === teamName}
                  testId="match-preview-team"
                >
                  {name}
                </TapChoice>
              ))}
            </div>
            <p className="text-sm text-muted">{t("matchCalendar.preview.teamHint")}</p>
          </fieldset>
        </ActionForm>
      ) : null}
      {teamName ? (
        <ActionForm action="match-calendar-connect" className="space-y-3">
          {own}
          <input type="hidden" name="teamName" value={teamName} />
          <div>
            <h3 className="font-medium" data-testid="match-preview-count">
              {t("matchCalendar.preview.matches", { count: matches.length })}
            </h3>
            {matches.length > 0 ? (
              <p className="text-sm text-muted">{t("matchCalendar.preview.leaveOutHint")}</p>
            ) : null}
          </div>
          <ul className="space-y-3">
            {matches.map((m) => (
              <li key={m.key} className={rowClass} data-testid="match-preview-match">
                <label className="flex items-start gap-3">
                  <input type="hidden" name="match" value={m.key} />
                  <input
                    type="checkbox"
                    name="take"
                    value={m.key}
                    defaultChecked
                    className="mt-1"
                  />
                  <span className="min-w-0">
                    <span className="block font-medium break-words">{versus(m)}</span>
                    <span className="block text-sm">
                      {when(m.startsAt)}
                      {" · "}
                      {t(enumKey("homeAway", m.homeAway))}
                      {m.locationName || m.place ? ` · ${m.locationName ?? m.place}` : null}
                    </span>
                    {m.existing ? (
                      <span className="block text-sm text-muted">
                        {t("matchCalendar.preview.existing", {
                          title: m.existing.title,
                          when: when(m.existing.startsAt),
                        })}
                      </span>
                    ) : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Left left={left} />
          <p className="text-sm text-muted">{t("matchCalendar.preview.told")}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className={buttonClass}
              disabled={matches.length === 0}
              data-testid="match-preview-connect"
            >
              {t("matchCalendar.preview.connect")}
            </button>
            <TextLink href={`/groups/${groupId}/match-calendars`}>
              {t("matchCalendar.preview.back")}
            </TextLink>
          </div>
        </ActionForm>
      ) : (
        <Left left={left} />
      )}
    </section>
  );
}

/** What is not taken in, by the reason why. */
async function Left({ left }: { left: MatchCalendarPreview["left"] }) {
  if (left.length === 0) return null;
  const t = await getTranslations("matchCalendar");
  return (
    <details data-testid="match-preview-left">
      <summary className={openerClass}>{t("preview.left", { count: left.length })}</summary>
      <dl className="mt-2 space-y-2 text-sm">
        {MATCH_LEFT_REASONS.map((reason) => ({
          reason,
          entries: left.filter((l) => l.reason === reason),
        }))
          .filter(({ entries }) => entries.length > 0)
          .map(({ reason, entries }) => (
            <div key={reason}>
              <dt className="font-medium">{t(`reasons.${reason}`)}</dt>
              {entries.slice(0, 20).map((e, i) => (
                <dd key={i} className="break-words text-muted">
                  {e.title ?? t("preview.untitled")}
                </dd>
              ))}
              {entries.length > 20 ? <dd className="text-muted">…</dd> : null}
            </div>
          ))}
      </dl>
    </details>
  );
}

/** One of the team's links: what waits, what has moved, what is coming, and taking it away. */
export async function MatchCalendarCard({
  calendar,
  timeZone,
}: {
  calendar: MatchCalendar;
  timeZone: string;
}) {
  const [t, when] = await Promise.all([getTranslations("matchCalendar"), times(timeZone)]);
  const { entries, name } = calendar;
  const asks = entries.filter((e) => e.missing || e.state === "waiting");
  const coming = entries.filter((e) => e.state === "linked" && !e.missing);
  const leftOut = entries.filter((e) => e.state === "left_out");
  const own = (
    <>
      <input type="hidden" name="groupId" value={calendar.groupId} />
      <input type="hidden" name="calendarId" value={calendar.id} />
    </>
  );
  const heading = `calendar-${calendar.id}`;
  return (
    <section aria-labelledby={heading} className={cardClass} data-testid="match-calendar">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id={heading} className="text-lg font-semibold break-words">
            {name}
          </h2>
          <p className="text-sm">{t("calledThere", { team: calendar.teamName })}</p>
          {calendar.failingSince ? (
            <p
              role="status"
              className="rounded-md bg-protected-soft px-3 py-2 text-sm"
              data-testid="match-calendar-failing"
            >
              {t("failing", { when: when(calendar.failingSince) })}
            </p>
          ) : calendar.checkedAt ? (
            <p className="text-sm text-muted">{t("checked", { when: when(calendar.checkedAt) })}</p>
          ) : null}
          {calendar.notUnderstood > 0 ? (
            <p className="text-sm text-muted">
              {t("notUnderstood", { count: calendar.notUnderstood })}
            </p>
          ) : null}
        </div>
        <ActionForm action="match-calendar-check">
          {own}
          <button type="submit" className={secondaryButtonClass} data-testid="match-calendar-check">
            {t("checkNow")}
          </button>
        </ActionForm>
      </div>
      {asks.length > 0 ? (
        <div className="space-y-2">
          <h3 className="font-medium">{t("asks.title")}</h3>
          <ul className="space-y-3 rounded-md border border-accent p-3">
            {asks.map((e) => (
              <li key={e.id} className={rowClass} data-testid="match-calendar-ask">
                <Match entry={e} name={name} when={when} />
                <p className="text-sm">
                  {e.missing
                    ? t("asks.missing", { name })
                    : e.waitingFor === "begun"
                      ? t("asks.begun")
                      : e.existing
                        ? t("asks.same_day", {
                            title: e.existing.title,
                            when: when(e.existing.startsAt),
                          })
                        : t("asks.same_day_gone")}
                </p>
                <Decide own={own} entry={e} options={optionsOf(e)} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {coming.length > 0 ? (
        <div className="space-y-2">
          <h3 className="font-medium">{t("coming")}</h3>
          <ul className="space-y-3">
            {coming.map((e) => (
              <li key={e.id} className={rowClass} data-testid="match-calendar-match">
                <Match entry={e} name={name} when={when} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {leftOut.length > 0 ? (
        <details data-testid="match-calendar-left-out">
          <summary className={openerClass}>{t("leftOut")}</summary>
          <ul className="mt-2 space-y-3">
            {leftOut.map((e) => (
              <li key={e.id} className={rowClass}>
                <Match entry={e} name={name} when={when} />
                <Decide own={own} entry={e} options={optionsOf(e)} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <details data-testid="match-calendar-remove">
        <summary className={openerClass}>{t("remove.title")}</summary>
        <ActionForm action="match-calendar-remove" className="mt-2 space-y-3">
          {own}
          <p>{t("remove.question")}</p>
          {(["keep", "remove"] as const).map((matches) => (
            <div key={matches} className="space-y-1">
              <button
                type="submit"
                name="coming"
                value={matches}
                className={secondaryButtonClass}
                data-testid={`match-calendar-remove-${matches}`}
              >
                {t(`remove.${matches}`)}
              </button>
              <p className="text-sm text-muted">{t(`remove.${matches}Hint`)}</p>
            </div>
          ))}
        </ActionForm>
      </details>
    </section>
  );
}

/** What a leader may say about a match, the likeliest first. */
function optionsOf(e: MatchCalendarEntry): { value: string; label: string }[] {
  if (e.missing) {
    return [
      { value: "cancel", label: "actions.cancel" },
      { value: "keep", label: "actions.keep" },
    ];
  }
  const out = e.state === "waiting" ? [{ value: "leave_out", label: "actions.leaveOut" }] : [];
  return e.existing
    ? [
        { value: `link:${e.existing.id}`, label: "actions.link" },
        { value: "add", label: "actions.addOther" },
        ...out,
      ]
    : [{ value: "add", label: "actions.add" }, ...out];
}

async function Decide({
  own,
  entry,
  options,
}: {
  own: ReactNode;
  entry: MatchCalendarEntry;
  options: readonly { value: string; label: string }[];
}) {
  const t = await getTranslations();
  return (
    <ActionForm action="match-calendar-decide" className="flex flex-wrap gap-2">
      {own}
      <input type="hidden" name="entryId" value={entry.id} />
      {options.map((o) => (
        <button
          key={o.value}
          type="submit"
          name="decision"
          value={o.value}
          className={secondaryButtonClass}
          data-testid={`match-calendar-${o.value.split(":")[0]}`}
        >
          {t(`matchCalendar.${o.label}` as MessageKey)}
        </button>
      ))}
    </ActionForm>
  );
}

/** One match: who, when and where, how it has moved, and its page over there. */
async function Match({
  entry: e,
  name,
  when,
}: {
  entry: MatchCalendarEntry;
  name: string;
  when: (iso: string) => string;
}) {
  const t = await getTranslations("matchCalendar");
  const from = e.moved?.fromStartsAt ? when(e.moved.fromStartsAt) : null;
  const place = e.moved?.fromPlace ?? null;
  return (
    <div>
      <p className="font-medium break-words">
        {e.activityId ? (
          <TextLink href={`/activities/${e.activityId}`}>{versus(e)}</TextLink>
        ) : (
          versus(e)
        )}
      </p>
      <p className="text-sm">
        {when(e.startsAt)}
        {e.place ? ` · ${e.place}` : null}
      </p>
      {from || place ? (
        <p className="text-sm text-muted" data-testid="match-calendar-moved">
          {from && place
            ? t("moves.both", { from, place })
            : from
              ? t("moves.time", { from })
              : t("moves.place", { place: place! })}
        </p>
      ) : null}
      {e.link ? (
        <TextLink href={e.link} className="text-sm" rel="noopener noreferrer" target="_blank">
          {t("pageThere", { name })}
        </TextLink>
      ) : null}
    </div>
  );
}

/** Above the fields of a match whose time and place come from its calendar: what they are, and why. */
export async function DecidedElsewhere({ activity }: { activity: ActivityDetail }) {
  const link = activity.matchCalendar;
  if (!link) return null;
  const [t, when] = await Promise.all([getTranslations(), times(activity.timeZone)]);
  const place = activity.location?.name ?? activity.locationText;
  return (
    <div className="space-y-1 rounded-md bg-accent-soft px-3 py-2" data-testid="match-decided">
      <p className="font-medium">
        {when(activity.startsAt)}
        {activity.opponent ? ` · ${activity.opponent}` : null}
        {activity.homeAway ? ` (${t(enumKey("homeAway", activity.homeAway))})` : null}
        {link.place && place ? ` · ${place}` : null}
      </p>
      <p className="text-sm">
        {t(link.place ? "matchCalendar.activity.fromPlace" : "matchCalendar.activity.from", {
          name: link.name,
        })}{" "}
        {t("matchCalendar.activity.rest")}
      </p>
      {link.link ? (
        <TextLink href={link.link} className="text-sm" rel="noopener noreferrer" target="_blank">
          {t("matchCalendar.pageThere", { name: link.name })}
        </TextLink>
      ) : null}
    </div>
  );
}

/** Below the form: the team decides everything about the match itself again. */
export async function UnlinkMatch({ activity }: { activity: ActivityDetail }) {
  const link = activity.matchCalendar;
  if (!link?.entry) return null;
  const t = await getTranslations("matchCalendar");
  return (
    <ActionForm action="match-calendar-unlink" className="space-y-1">
      <input type="hidden" name="groupId" value={link.entry.groupId} />
      <input type="hidden" name="calendarId" value={link.entry.calendarId} />
      <input type="hidden" name="entryId" value={link.entry.entryId} />
      <input type="hidden" name="activityId" value={activity.id} />
      <button type="submit" className={secondaryButtonClass} data-testid="match-unlink">
        {t("activity.unlink")}
      </button>
      <p className="text-sm text-muted">{t("activity.unlinkHint", { name: link.name })}</p>
    </ActionForm>
  );
}
