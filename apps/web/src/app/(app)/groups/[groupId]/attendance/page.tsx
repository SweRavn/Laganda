// SPDX-License-Identifier: AGPL-3.0-only
// A group's attendance over a period, for leaders, owners, club managers and
// registrars: as a grid of people by sessions (P3.40, ADR 0102), or in numbers
// (`view=numbers`, P1.5): each member's sessions, present / absent / excused
// and rate, and per session the number present with the LOK-stöd hints. The
// period defaults to the last 90 days. Each view reads only what it shows.
import { enumKey } from "@laganda/i18n";
import { localDate, zonedTime } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { Choices, LinkButton, RowLink, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { buttonClass, inputClass } from "../../../../../components/action-form.tsx";
import { AttendanceGrid } from "../../../../../components/attendance-grid.tsx";
import { ClubTime } from "../../../../../components/club-time.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { clubZone } from "../../../../../server/club-today.ts";
import {
  getAttendanceGrid,
  getGroup,
  getGroupAttendance,
  getMemberQuestions,
  requireId,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

interface Period {
  groupId: string;
  /** As chosen, and as the API takes them. */
  fromDay: string;
  toDay: string;
  from: string;
  to: string;
  /** The pages: of people, and of sessions back in time. */
  cursor: string | null;
  before: string | null;
}

/** This page for the same period. */
function address(
  { groupId, fromDay, toDay }: Period,
  more: { view?: string; cursor?: string | null; before?: string | null },
): string {
  const query = new URLSearchParams({ from: fromDay, to: toDay });
  for (const [key, value] of Object.entries(more)) if (value) query.set(key, value);
  return `/groups/${groupId}/attendance?${query.toString()}`;
}

const DAY = 86_400_000;
const isDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

export async function generateMetadata() {
  return { title: (await getTranslations())("attendance.summary") };
}

export default async function GroupAttendancePage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  // The days are the club's: a session just after midnight there belongs to the new day.
  const zone = await clubZone((await getGroup(groupId)).clubId);
  const now = Date.now();
  const fromDay = isDate(query.from) ? query.from : localDate(new Date(now - 90 * DAY), zone);
  const toDay = isDate(query.to) ? query.to : localDate(new Date(now), zone);
  const start = (day: string) => zonedTime(day, "00:00", zone) ?? new Date(`${day}T00:00:00Z`);
  const dayAfter = new Date(Date.parse(`${toDay}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
  const cursor = typeof query.cursor === "string" ? requireId(query.cursor) : null;
  const before = typeof query.before === "string" ? requireId(query.before) : null;
  const view = query.view === "numbers" ? "numbers" : "grid";
  const period: Period = {
    groupId,
    fromDay,
    toDay,
    from: start(fromDay).toISOString(),
    to: start(dayAfter).toISOString(),
    cursor,
    before,
  };
  const t = await getTranslations();

  return (
    <div className="space-y-6">
      <PageHeading helpTopic="attendance.summary">{t("attendance.summary")}</PageHeading>
      <Questions groupId={groupId} />
      <form
        method="get"
        className="flex flex-wrap items-end gap-3"
        aria-label={t("attendance.period")}
      >
        <label className="space-y-1">
          <span className="block text-sm">{t("attendance.from")}</span>
          <input type="date" name="from" defaultValue={fromDay} className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm">{t("attendance.to")}</span>
          <input type="date" name="to" defaultValue={toDay} className={inputClass} />
        </label>
        {view === "numbers" ? <input type="hidden" name="view" value="numbers" /> : null}
        <button type="submit" className={buttonClass}>
          {t("attendance.show")}
        </button>
      </form>
      <Choices aria-label={t("attendance.grid.view")} data-testid="attendance-view">
        <a href={address(period, {})} aria-current={view === "grid" ? "page" : undefined}>
          {t("attendance.grid.table")}
        </a>
        <a
          href={address(period, { view: "numbers" })}
          aria-current={view === "numbers" ? "page" : undefined}
        >
          {t("attendance.grid.numbers")}
        </a>
      </Choices>
      {view === "grid" ? <InGrid period={period} /> : <InNumbers period={period} />}
    </div>
  );
}

/** The club asks whether somebody is still here (P3.40): the way there, only while it does. */
async function Questions({ groupId }: { groupId: string }) {
  const group = await getGroup(groupId);
  if (!group.canAnswerMemberQuestions) return null;
  const questions = await getMemberQuestions(group.clubId, groupId);
  if (!questions?.items.length) return null;
  const t = await getTranslations();
  return (
    <p>
      <TextLink href={`/groups/${groupId}/member-questions`} data-testid="member-questions-link">
        {t("fees.memberQuestions.open")}
      </TextLink>
    </p>
  );
}

/** People by sessions, the newest session first. */
async function InGrid({ period }: { period: Period }) {
  const { groupId, from, to, cursor, before } = period;
  const [t, grid] = await Promise.all([
    getTranslations(),
    getAttendanceGrid(groupId, from, to, cursor, before),
  ]);
  if (grid.sessionCount === 0) return <p className="text-muted">{t("attendance.noSessions")}</p>;
  if (grid.people.length === 0) return <p className="text-muted">{t("attendance.grid.nobody")}</p>;
  const paged = before !== null || grid.olderCursor !== null;
  return (
    <section aria-labelledby="attendance-grid-heading" className="space-y-3">
      <h2 id="attendance-grid-heading" className="sr-only">
        {t("attendance.grid.table")}
      </h2>
      <p className="text-sm text-muted">{t("attendance.grid.hint")}</p>
      <AttendanceGrid grid={grid} />
      {paged ? (
        <p className="text-sm text-muted">
          {t("attendance.grid.shown", { shown: grid.sessions.length, total: grid.sessionCount })}
        </p>
      ) : null}
      {paged || grid.nextCursor ? (
        <div className="flex flex-wrap gap-3">
          {before !== null ? (
            <LinkButton href={address(period, { cursor })}>
              {t("attendance.grid.newest")}
            </LinkButton>
          ) : null}
          {grid.olderCursor ? (
            <LinkButton href={address(period, { cursor, before: grid.olderCursor })}>
              {t("attendance.grid.older")}
            </LinkButton>
          ) : null}
          {grid.nextCursor ? (
            <LinkButton href={address(period, { cursor: grid.nextCursor, before })}>
              {t("attendance.grid.morePeople")}
            </LinkButton>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Each member's and each session's numbers. */
async function InNumbers({ period }: { period: Period }) {
  const [t, summary] = await Promise.all([
    getTranslations(),
    getGroupAttendance(period.groupId, period.from, period.to, period.cursor),
  ]);
  const protectedLabel = t("protected.tooltip");
  const percent = (rate: number | null) => (rate === null ? "–" : `${Math.round(rate * 100)} %`);
  return (
    <>
      <section aria-labelledby="attendance-members" className="space-y-2">
        <h2 id="attendance-members" className="text-lg font-semibold">
          {t("attendance.member")}
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="attendance-members">
            <thead className="text-left text-muted">
              <tr>
                <th className="py-1 pr-3">{t("attendance.member")}</th>
                <th className="py-1 pr-3 text-right">{t("attendance.sessions")}</th>
                <th className="py-1 pr-3 text-right">{t("attendance.present")}</th>
                <th className="py-1 pr-3 text-right">{t("attendance.absent")}</th>
                <th className="py-1 pr-3 text-right">{t("attendance.excused")}</th>
                <th className="py-1 text-right">{t("attendance.rate")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {summary.members.map((m) => (
                <tr key={m.person.id}>
                  <td className="py-1 pr-3">
                    <PersonName avatar="xs" person={m.person} protectedLabel={protectedLabel} />
                  </td>
                  <td className="py-1 pr-3 text-right tabular-nums">{m.sessions}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{m.present}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{m.absent}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{m.excused}</td>
                  <td className="py-1 text-right tabular-nums">{percent(m.rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {summary.nextCursor ? (
          <LinkButton href={address(period, { view: "numbers", cursor: summary.nextCursor })}>
            {t("schedule.later")}
          </LinkButton>
        ) : null}
      </section>

      <section aria-labelledby="attendance-sessions" className="space-y-2">
        <h2 id="attendance-sessions" className="text-lg font-semibold">
          {t("attendance.sessions")}
        </h2>
        {summary.sessions.length === 0 ? (
          <p className="text-muted">{t("attendance.noSessions")}</p>
        ) : (
          <ul
            className="divide-y divide-border rounded-lg border border-border bg-raised"
            data-testid="attendance-sessions"
          >
            {summary.sessions.map((s) => (
              <li key={s.activityId} className="px-3 py-2">
                <RowLink href={`/activities/${s.activityId}/attendance`}>{s.title}</RowLink>{" "}
                <span className="text-sm text-muted">
                  <ClubTime
                    value={s.startsAt}
                    timeZone={summary.timeZone}
                    dateStyle="medium"
                    timeStyle="short"
                  />
                  {" · "}
                  {s.recorded
                    ? t("attendance.presentCount", {
                        present: s.present,
                        leaders: s.leadersPresent,
                      })
                    : t("attendance.notRecorded")}
                </span>
                {s.hints.map((h) => (
                  <span key={h.code} className="block text-xs">
                    {t(enumKey("grantHints.lok", h.code))}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
