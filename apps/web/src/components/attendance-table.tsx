// SPDX-License-Identifier: AGPL-3.0-only
"use client";

// The table of the attendance grid (P3.40, attendance-grid.tsx). It does
// nothing in the browser and arrives whole without scripts. It is a client
// component only for its size: what the server draws itself is written once
// more in the page's data, 23 KB compressed for 40 people and 100 sessions,
// against a letter per cell here (docs/performance.md).

import type { AttendanceGridMark } from "@laganda/shared";
import { TextLink } from "@laganda/ui/links";
import type { ReactNode } from "react";

import { CODES, SIGNS } from "./attendance-marks.ts";

export interface TableRow {
  /** The name, from the server. */
  name: ReactNode;
  /** A letter (`CODES`) for each session, in their order. */
  marks: string;
  /** Null: no marks to count. */
  rate: string | null;
}

export interface TableTexts {
  caption: string;
  person: string;
  rate: string;
  guests: string;
  notOnList: string;
  noMarks: string;
}

const MARK_OF = new Map(
  (Object.keys(CODES) as AttendanceGridMark[]).map((mark) => [CODES[mark], mark]),
);

export function AttendanceTable({
  sessions,
  people,
  guests,
  marks,
  texts,
}: {
  /** ID, day, month, and the session's name with its date. */
  sessions: readonly (readonly [id: string, day: string, month: string, name: string])[];
  people: readonly TableRow[];
  guests: readonly TableRow[];
  marks: Record<AttendanceGridMark, string>;
  texts: TableTexts;
}) {
  const row = (r: TableRow, index: number) => (
    <tr key={index}>
      <th scope="row">{r.name}</th>
      {Array.from(r.marks, (code, i) => {
        const mark = MARK_OF.get(code);
        return (
          <td key={i}>
            {mark ? (
              <span role="img" className="mark" data-mark={mark} title={marks[mark]}>
                {SIGNS[mark]}
              </span>
            ) : (
              <span className="sr-only">{texts.notOnList}</span>
            )}
          </td>
        );
      })}
      <td>
        {r.rate ?? (
          <span role="img" title={texts.noMarks}>
            –
          </span>
        )}
      </td>
    </tr>
  );
  return (
    <table className="border-separate border-spacing-0 text-sm">
      <caption id="attendance-grid-caption" className="sr-only">
        {texts.caption}
      </caption>
      <thead>
        <tr>
          <th scope="col">{texts.person}</th>
          {sessions.map(([id, day, month, name]) => (
            <th key={id} scope="col">
              <TextLink
                href={`/activities/${id}/attendance`}
                className="inline-flex min-h-11 min-w-11 flex-col items-center justify-center leading-tight"
                aria-label={name}
                title={name}
              >
                <span>{day}</span>
                <span>{month}</span>
              </TextLink>
            </th>
          ))}
          <th scope="col">{texts.rate}</th>
        </tr>
      </thead>
      <tbody>{people.map(row)}</tbody>
      {guests.length > 0 ? (
        <tbody>
          <tr>
            <th scope="rowgroup">{texts.guests}</th>
            <td colSpan={sessions.length + 1} />
          </tr>
          {guests.map(row)}
        </tbody>
      ) : null}
    </table>
  );
}
