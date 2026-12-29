// SPDX-License-Identifier: AGPL-3.0-only
// A group's attendance as a grid (P3.40, ADR 0102): people in rows, sessions
// in columns with the newest next to the names, the share at the end of the
// row and the guests last. An ordinary table that needs no scripts: the
// browser scrolls it (`.marks` in globals.css), and a screen reader says the
// person and the date of each cell. Each mark has a sign and a text.

import type { AttendanceGrid as Grid, AttendanceGridMark } from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import { CODES, SIGNS } from "./attendance-marks.ts";
import { AttendanceTable, type TableRow } from "./attendance-table.tsx";

export async function AttendanceGrid({ grid }: { grid: Grid }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const { timeZone } = grid;
  const marks: Record<AttendanceGridMark, string> = {
    present: t("attendanceStatus.present"),
    absent: t("attendanceStatus.absent"),
    excused: t("attendanceStatus.excused"),
    unmarked: t("attendanceMarks.notMarked"),
  };
  const protectedLabel = t("protected.tooltip");
  const day = new Intl.DateTimeFormat(locale, { timeZone, day: "numeric" });
  const month = new Intl.DateTimeFormat(locale, { timeZone, month: "short" });
  const rows = (guest: boolean): TableRow[] =>
    grid.people
      .filter((p) => p.guest === guest)
      .map((p) => ({
        name: <PersonName person={p.person} protectedLabel={protectedLabel} />,
        marks: p.marks.map((mark) => (mark ? CODES[mark] : "-")).join(""),
        rate: p.rate === null ? null : `${Math.round(p.rate * 100)} %`,
      }));
  return (
    <>
      <ul
        className="flex flex-wrap gap-x-4 gap-y-1 text-sm"
        aria-label={t("attendance.grid.marks")}
        data-testid="attendance-marks"
      >
        {(Object.keys(SIGNS) as AttendanceGridMark[]).map((mark) => (
          <li key={mark} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="mark" data-mark={mark}>
              {SIGNS[mark]}
            </span>
            {marks[mark]}
          </li>
        ))}
      </ul>
      {/* Focusable, so that the arrow keys scroll it. */}
      <div
        className="marks relative w-fit max-w-full overflow-auto rounded-lg border border-border"
        role="region"
        aria-labelledby="attendance-grid-caption"
        tabIndex={0}
        data-testid="attendance-grid"
      >
        <AttendanceTable
          sessions={grid.sessions.map((s) => {
            const when = new Date(s.startsAt);
            const name = `${formatDateTime(when, { locale, timeZone })}, ${s.title}`;
            return [s.activityId, day.format(when), month.format(when), name] as const;
          })}
          people={rows(false)}
          guests={rows(true)}
          marks={marks}
          texts={{
            caption: t("attendance.grid.caption"),
            person: t("attendance.member"),
            rate: t("attendance.rate"),
            guests: t("attendance.guests"),
            notOnList: t("attendance.grid.notOnList"),
            noMarks: t("attendance.grid.noMarks"),
          }}
        />
      </div>
    </>
  );
}
