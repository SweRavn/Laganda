// SPDX-License-Identifier: AGPL-3.0-only
// A line chart for /ops/statistics (P3.48), drawn on the server as SVG: no
// chart library, no JavaScript and no style in the markup. The drawing is
// stretched to the width it gets and holds lines only; every text (the scale,
// the times, the legend) is ordinary text around it, so it has the page's own
// size on a phone. The lines wear the text's own ink in light and dark, and a
// second line is dashed, so nothing is told by colour. The same figures are a
// table behind "Visa som tabell", which is what a screen reader gets.
import { secondaryButtonClass } from "@laganda/ui/links";

import { CHART } from "./statistics-chart.ts";

export interface ChartLine {
  label: string;
  /** From linePath(...). */
  path: string;
  dashed?: boolean;
}

export interface ChartTable {
  /** What asks for it, and what puts it away again. */
  open: string;
  close: string;
  /** Said after "open" to a screen reader: which chart's figures. */
  of: string;
  /** The page with this table shown, or without it when it is shown. */
  href: string;
  head: readonly string[];
  /** Null until it is asked for; a table nobody looks at is not sent. */
  rows: readonly (readonly string[])[] | null;
}

/** A short piece of the line, beside its name. */
function LineKey({ dashed }: { dashed?: boolean | undefined }) {
  return (
    <svg aria-hidden="true" width="28" height="10" viewBox="0 0 28 10" className="shrink-0">
      <path
        d="M1 5H27"
        className="fill-none stroke-fg"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={dashed ? "5 4" : undefined}
      />
    </svg>
  );
}

/** Figures in rows, what they are of first. `labelledBy`: the heading that says which. */
export function Figures({
  head,
  rows,
  labelledBy,
}: {
  head: readonly string[];
  rows: readonly (readonly string[])[];
  labelledBy?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table aria-labelledby={labelledBy} className="w-full text-left text-sm">
        <thead className="text-muted">
          <tr>
            {head.map((cell, index) => (
              <th key={cell} scope="col" className={index ? "py-2 pr-3 text-right" : "py-2 pr-3"}>
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row, at) => (
            // The row's place as its key: its text would be sent twice.
            <tr key={at}>
              {row.map((cell, index) =>
                index === 0 ? (
                  <th key={index} scope="row" className="py-2 pr-3 font-normal">
                    {cell}
                  </th>
                ) : (
                  <td key={index} className="py-2 pr-3 text-right tabular-nums">
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The figures as a table, shown when it is asked for: a link to the same page
 * with the table in it, so that it needs no JavaScript and the nine tables are
 * not all sent with every page (they would be most of its size).
 */
export function FiguresTable({ table }: { table: ChartTable }) {
  const link = (
    <a
      href={table.href}
      className={secondaryButtonClass}
      aria-label={`${table.rows ? table.close : table.open}: ${table.of}`}
    >
      {table.rows ? table.close : table.open}
    </a>
  );
  if (!table.rows) return <p>{link}</p>;
  return (
    <div className="space-y-2" data-testid="statistics-table">
      <p>{link}</p>
      <Figures head={table.head} rows={table.rows} />
    </div>
  );
}

export function LineChart({
  id,
  title,
  summary,
  scale,
  times,
  lines,
  empty,
  note,
  table,
}: {
  id: string;
  title: string;
  /** The chart in a sentence: under the heading, and what the picture is called. */
  summary: string;
  /** The top and the middle of the scale; the bottom is 0. */
  scale: readonly [string, string];
  /** The start, the middle and the end of the time. */
  times: readonly [string, string, string];
  lines: readonly ChartLine[];
  /** Said instead of the picture when there is nothing to draw. */
  empty: string;
  note?: string | undefined;
  table: ChartTable;
}) {
  const has = lines.some((line) => line.path !== "");
  return (
    <figure className="space-y-2" data-testid={`chart-${id}`}>
      <figcaption>
        <h3 id={`chart-${id}`} className="font-semibold">
          {title}
        </h3>
        <p className="text-sm text-muted">{has ? summary : empty}</p>
      </figcaption>
      {has ? (
        <>
          <div className="grid grid-cols-[auto_1fr] gap-x-2 text-xs text-muted tabular-nums">
            <div aria-hidden="true" className="flex flex-col justify-between text-right">
              <span>{scale[0]}</span>
              <span>{scale[1]}</span>
              <span>0</span>
            </div>
            <svg
              role="img"
              aria-label={`${title}. ${summary}`}
              viewBox={`0 0 ${CHART.width} ${CHART.height}`}
              width="100%"
              height="150"
              preserveAspectRatio="none"
              overflow="visible"
              className="block min-w-0"
            >
              {[0, CHART.height / 2, CHART.height].map((y) => (
                <path
                  key={y}
                  d={`M0 ${y}H${CHART.width}`}
                  className="fill-none stroke-muted"
                  strokeWidth="1"
                  strokeOpacity={y === CHART.height ? "0.9" : "0.35"}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {lines.map((line) => (
                <path
                  key={line.label}
                  d={line.path}
                  className="fill-none stroke-fg"
                  strokeWidth={line.dashed ? "1.5" : "2"}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeDasharray={line.dashed ? "5 4" : undefined}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
            <span />
            <div aria-hidden="true" className="flex justify-between pt-1">
              {times.map((time, index) => (
                <span key={index}>{time}</span>
              ))}
            </div>
          </div>
          {lines.length > 1 ? (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {lines.map((line) => (
                <li key={line.label} className="flex items-center gap-2">
                  <LineKey dashed={line.dashed} />
                  {line.label}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      {note ? <p className="max-w-prose text-sm text-muted">{note}</p> : null}
      <FiguresTable table={table} />
    </figure>
  );
}

/** Shares of a whole as bars with their per cent beside them; the name says which, never a colour. */
export function ShareBars({
  rows,
}: {
  rows: readonly { key: string; label: string; percent: number; text: string }[];
}) {
  return (
    <ul className="max-w-md space-y-2 text-sm">
      {rows.map((row) => (
        <li key={row.key} className="space-y-1" data-testid={`share-${row.key}`}>
          <div className="flex items-baseline justify-between gap-x-3">
            <span>{row.label}</span>
            <span className="tabular-nums">{row.text}</span>
          </div>
          <svg aria-hidden="true" width="100%" height="8" className="block">
            <rect width={`${row.percent}%`} height="8" rx="3" className="fill-muted" />
          </svg>
        </li>
      ))}
    </ul>
  );
}
