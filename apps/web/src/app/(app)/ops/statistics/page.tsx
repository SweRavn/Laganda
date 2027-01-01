// SPDX-License-Identifier: AGPL-3.0-only
// Statistics for operators with `maintenance` (P3.48, ADR 0109): how the
// server is doing now and over time, how many clubs and people there are, how
// the requests divide between web, iPhone and Android, and (part B) which
// functions are opened and where somebody presses again and again. Sums only:
// nobody is in them, and a number under five is "fewer than 5". Drawn on the
// server; the page needs no JavaScript.
import {
  FEW,
  OTHER_CONTROL,
  STATISTICS_PERIODS,
  STATISTICS_PLATFORMS,
  type StatisticsCount,
  type StatisticsDay,
  type StatisticsPeriod,
  USE_PLATFORMS,
  type UsedFunction,
} from "@laganda/shared";
import { Choices, LinkButton, TextLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { one, opsFormats, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import {
  type ChartPoint,
  countRows,
  type DayFigure,
  drawn,
  linePath,
  niceMax,
  PERIODS,
  serverRows,
} from "../../../../components/statistics-chart.ts";
import {
  Figures,
  FiguresTable,
  LineChart,
  ShareBars,
} from "../../../../components/statistics-chart.tsx";
import { functionNames, mostAndLeast } from "../../../../components/statistics-use.ts";
import { getOpsStatistics } from "../../../../server/data.ts";
import { helpPage } from "../../../../server/help.ts";

const FUNCTIONS_A_PAGE = 100;
/** Less free than this share, and the page says so in words. */
const LOW = { disk: 0.15, diskNearlyFull: 0.05, memory: 0.1 } as const;
const DAY_FIGURES: readonly { key: DayFigure; weekly: "last" | "average" }[] = [
  { key: "clubs", weekly: "last" },
  { key: "accounts", weekly: "last" },
  { key: "activePeople", weekly: "average" },
  { key: "logins", weekly: "average" },
];

export async function generateMetadata() {
  return { title: (await getTranslations())("opsStatistics.title") };
}

export default async function OpsStatisticsPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const period: StatisticsPeriod = STATISTICS_PERIODS.find((p) => p === one(query.period)) ?? "day";
  const [t, common, locale, format, data] = await Promise.all([
    getTranslations("opsStatistics"),
    getTranslations(),
    getLocale(),
    opsFormats(),
    getOpsStatistics(period),
  ]);
  if (!data) forbidden();
  const { length, step, row, days: dayCount } = PERIODS[period];
  const when = (at: number) =>
    row === "hour"
      ? format.time(new Date(at).toISOString())
      : format.day(new Date(at).toISOString());
  const share = (part: number, whole: number) => format.percent(whole > 0 ? part / whole : 0);
  const count = (value: StatisticsCount) =>
    value === null ? t("notCounted") : value === FEW ? t("few") : format.number(value);
  // One table at a time, the one that was asked for (?table=cpu).
  const asked = one(query.table);
  const table = (
    id: string,
    of: string,
    head: readonly string[],
    rows: () => readonly (readonly string[])[],
    open = t("table"),
  ) => ({
    open,
    close: t("hideTable"),
    of,
    href: `/ops/statistics?period=${period}${asked === id ? "" : `&table=${id}`}#${
      id === "platforms" || id === "use" ? `statistics-${id}` : `chart-${id}`
    }`,
    head,
    rows: asked === id ? rows() : null,
  });

  // --- The server over time ---------------------------------------------------------------
  const points = data.server.map((p) => ({ ...p, t: Date.parse(p.at) }));
  const to = points.at(-1)?.t ?? 0;
  const span = { from: to - length, to, gap: step * 1.5 };
  const times = [when(span.from), when(span.from + length / 2), when(to)] as const;
  const series = (read: (p: (typeof points)[number]) => number | null): ChartPoint[] =>
    points.map((p) => ({ t: p.t, v: read(p) }));
  const highest = (list: readonly ChartPoint[]) =>
    list.reduce<number | null>(
      (max, p) => (p.v !== null && (max === null || p.v > max) ? p.v : max),
      null,
    );
  const rows = serverRows(data.server, row);
  const used = (total: number | null, free: number | null) =>
    total !== null && free !== null ? total - free : null;

  const cpu = series((p) => p.cpuPercent);
  const cpuMax = series((p) => p.cpuPercentMax);
  const cpuSeconds = points.reduce((sum, p) => sum + (p.cpuPercent === null ? 0 : p.seconds), 0);
  const cpuAverage =
    cpuSeconds > 0
      ? points.reduce((sum, p) => sum + (p.cpuPercent ?? 0) * p.seconds, 0) / cpuSeconds
      : 0;
  const memory = series((p) => used(p.memoryTotalBytes, p.memoryAvailableBytes));
  const memoryTotal = highest(series((p) => p.memoryTotalBytes)) ?? 1;
  const disk = series((p) => used(p.diskTotalBytes, p.diskFreeBytes));
  const diskTotal = highest(series((p) => p.diskTotalBytes)) ?? 1;
  const rate = (bytes: number | null, seconds: number) => (bytes === null ? null : bytes / seconds);
  const dataIn = series((p) => rate(p.networkInBytes, p.seconds));
  const dataOut = series((p) => rate(p.networkOutBytes, p.seconds));
  const dataMax = niceMax(Math.max(highest(dataIn) ?? 0, highest(dataOut) ?? 0), 1024);
  const total = (read: (p: (typeof points)[number]) => number | null) =>
    points.reduce((sum, p) => sum + (read(p) ?? 0), 0);
  const perSecond = (bytes: number) => t("perSecond", { size: format.size(bytes) });
  const size = (bytes: number | null) => (bytes === null ? "–" : format.size(bytes));
  const percent = (value: number | null) => (value === null ? "–" : format.percent(value / 100));
  const someFromWorker = points.some((p) => p.source === "worker");

  // --- Clubs and people per day --------------------------------------------------------------
  // Three years are shown month by month.
  const weekly = period === "years";
  // The tables of 90 days have a row a week: 90 rows in five tables would be
  // most of the page's size.
  const tableBy = weekly ? "month" : period === "quarter" ? "week" : "day";
  const dayTimes = (list: readonly { t: number }[]) => {
    const end = list.at(-1)?.t ?? 0;
    const from = end - (dayCount - 1) * 86_400_000;
    return {
      span: { from, to: end, gap: (weekly ? 31 : 1) * 86_400_000 * 1.5 },
      times: [
        format.date(day(from)),
        format.date(day((from + end) / 2)),
        format.date(day(end)),
      ] as const,
    };
  };
  const requestRows = STATISTICS_PLATFORMS.map((platform) => ({
    platform,
    rows: countRows(
      data.days,
      (d: StatisticsDay) => d.requests[platform],
      tableBy !== "day" && "average",
      tableBy === "month" ? "month" : "week",
    ),
  }));

  // --- Use -----------------------------------------------------------------------------------
  const { use } = data;
  const opened = mostAndLeast(use?.functions ?? []);
  const nameOf = functionNames((id) => helpPage(locale, id));
  const perPlatform = USE_PLATFORMS.map((p) => t(`platforms.${p}`));
  const usedRow = (f: Omit<UsedFunction, "topic">) => USE_PLATFORMS.map((p) => count(f[p]));
  const usedRows = (list: readonly UsedFunction[]) =>
    list.map((f) => [nameOf(f.topic), ...usedRow(f)]);
  const from = Math.floor(Math.max(0, Number(one(query.from)) || 0));
  const usedHead = [t("use.function"), ...perPlatform];

  const now = data.now;
  const latest = data.days.findLast((d) => d.clubs !== null || d.accounts !== null);
  const diskFree =
    now?.diskTotalBytes && now.diskFreeBytes !== null
      ? now.diskFreeBytes / now.diskTotalBytes
      : null;
  const memoryFree =
    now?.memoryTotalBytes && now.memoryAvailableBytes !== null
      ? now.memoryAvailableBytes / now.memoryTotalBytes
      : null;
  const warnings = [
    diskFree !== null && diskFree < LOW.diskNearlyFull
      ? t("low.diskNearlyFull")
      : diskFree !== null && diskFree < LOW.disk
        ? t("low.disk")
        : null,
    memoryFree !== null && memoryFree < LOW.memory ? t("low.memory") : null,
    now?.load !== null && now?.load !== undefined && now.cores !== null && now.load > now.cores
      ? t("low.load")
      : null,
  ].filter((text) => text !== null);

  const periods = (
    <Choices aria-label={t("period.label")}>
      {STATISTICS_PERIODS.map((p) => (
        <a
          key={p}
          href={`/ops/statistics?period=${p}${asked === "use" ? "&table=use" : ""}`}
          aria-current={p === period ? "page" : undefined}
        >
          {t(`period.${p}`)}
        </a>
      ))}
    </Choices>
  );
  const useSection = (
    <section aria-labelledby="statistics-use" className="space-y-3" data-testid="statistics-use">
      <h2 id="statistics-use" className="text-lg font-semibold">
        {t("use.title")}
      </h2>
      {use ? (
        <>
          <p className="max-w-prose text-sm text-muted">
            {weekly ? t("use.introYears") : t("use.intro", { days: dayCount })} {t("use.rounded")}
          </p>
          {asked === "use" ? null : opened.most.length === 0 ? (
            <p className="text-muted">{t("use.empty")}</p>
          ) : (
            <>
              <h3 id="statistics-most" className="font-semibold">
                {t("use.most")}
              </h3>
              <Figures labelledBy="statistics-most" head={usedHead} rows={usedRows(opened.most)} />
              {opened.least.length > 0 ? (
                <>
                  <h3 id="statistics-least" className="font-semibold">
                    {t("use.least")}
                  </h3>
                  <Figures
                    labelledBy="statistics-least"
                    head={usedHead}
                    rows={usedRows(opened.least)}
                  />
                </>
              ) : null}
            </>
          )}
          {opened.few > 0 && opened.most.length > 0 ? (
            <p className="max-w-prose text-sm" data-testid="statistics-use-few">
              {t("use.few", { count: opened.few })}
            </p>
          ) : null}
          <FiguresTable
            table={{
              ...table(
                "use",
                t("use.title"),
                usedHead,
                () => usedRows(use.functions.slice(from, from + FUNCTIONS_A_PAGE)),
                t("use.all"),
              ),
              close: t("use.hideAll"),
            }}
          />
          {asked === "use" && use.functions.length > from + FUNCTIONS_A_PAGE ? (
            <LinkButton
              href={`/ops/statistics?period=${period}&table=use&from=${from + FUNCTIONS_A_PAGE}#statistics-use`}
            >
              {common("ops.more")}
            </LinkButton>
          ) : null}
        </>
      ) : (
        <p className="max-w-prose" data-testid="statistics-use-off">
          {t("use.off")} <TextLink href="/ops/features">{t("use.offLink")}</TextLink>
        </p>
      )}
    </section>
  );
  // Every function is some two hundred rows: a view without the charts, a
  // hundred at a time, as more is over what a page may send (docs/performance.md).
  if (asked === "use" && use) {
    return (
      <div className="space-y-8" data-testid="ops-statistics">
        <PageHeading helpTopic="ops.statistics">{t("title")}</PageHeading>
        {periods}
        {useSection}
      </div>
    );
  }

  return (
    <div className="space-y-8" data-testid="ops-statistics">
      <div>
        <PageHeading helpTopic="ops.statistics">{t("title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("intro")}</p>
      </div>

      <section aria-labelledby="statistics-now" className="space-y-3" data-testid="statistics-now">
        <h2 id="statistics-now" className="text-lg font-semibold">
          {t("now.title")}
        </h2>
        {warnings.map((text) => (
          <p
            key={text}
            className="max-w-prose rounded-md bg-protected-soft px-3 py-2"
            data-testid="statistics-warning"
          >
            {text}
          </p>
        ))}
        {now ? (
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-muted">{t("now.cpu")}</dt>
              <dd>
                {now.cpuPercent === null
                  ? t("notMeasured")
                  : t("now.cpuValue", { percent: percent(now.cpuPercent) })}
              </dd>
            </div>
            <div>
              <dt className="text-muted">{t("now.memory")}</dt>
              <dd>
                {now.memoryAvailableBytes !== null && now.memoryTotalBytes !== null
                  ? t("now.freeOf", {
                      free: format.size(now.memoryAvailableBytes),
                      total: format.size(now.memoryTotalBytes),
                    })
                  : t("notMeasured")}
              </dd>
            </div>
            <div>
              <dt className="text-muted">{t("now.disk")}</dt>
              <dd>
                {now.diskFreeBytes !== null && now.diskTotalBytes !== null
                  ? t("now.freeOf", {
                      free: format.size(now.diskFreeBytes),
                      total: format.size(now.diskTotalBytes),
                    })
                  : t("notMeasured")}
              </dd>
            </div>
            {latest ? (
              <>
                <div>
                  <dt className="text-muted">{t("figures.clubs")}</dt>
                  <dd data-testid="statistics-clubs">{count(latest.clubs)}</dd>
                </div>
                <div>
                  <dt className="text-muted">{t("figures.accounts")}</dt>
                  <dd>{count(latest.accounts)}</dd>
                </div>
                <div>
                  <dt className="text-muted">
                    {t("now.active", { date: format.date(latest.day) })}
                  </dt>
                  <dd>{count(latest.activePeople)}</dd>
                </div>
              </>
            ) : null}
          </dl>
        ) : (
          <p className="max-w-prose" data-testid="statistics-silent">
            {t("now.silent")}
          </p>
        )}
        {/* Where the figures come from, said every time: the host's own or only what the worker sees. */}
        <p className="max-w-prose text-sm text-muted" data-testid="statistics-source">
          {now?.source === "host"
            ? t("source.host", { time: format.time(now.at) })
            : now
              ? t("source.worker", { time: format.time(now.at) })
              : null}
          {now?.source === "worker" && data.hostReportedAt
            ? ` ${t("source.hostLast", { time: format.time(data.hostReportedAt) })}`
            : null}
        </p>
        {latest ? null : <p className="max-w-prose text-sm text-muted">{t("now.noCounts")}</p>}
      </section>

      {periods}

      <section aria-labelledby="statistics-server" className="space-y-6">
        <div>
          <h2 id="statistics-server" className="text-lg font-semibold">
            {t("server.title")}
          </h2>
          {someFromWorker ? (
            <p className="mt-1 max-w-prose text-sm text-muted">{t("server.partly")}</p>
          ) : null}
        </div>
        <LineChart
          id="cpu"
          title={t("server.cpu.title")}
          summary={t("server.cpu.summary", {
            average: percent(cpuAverage),
            highest: percent(highest(cpuMax)),
          })}
          scale={[percent(100), percent(50)]}
          times={times}
          lines={[
            { label: t("server.cpu.average"), path: linePath(cpu, { ...span, max: 100 }) },
            ...(period === "day"
              ? []
              : [
                  {
                    label: t("server.cpu.highest"),
                    path: linePath(cpuMax, { ...span, max: 100 }),
                    dashed: true,
                  },
                ]),
          ]}
          empty={t("server.empty")}
          table={table(
            "cpu",
            t("server.cpu.title"),
            [t("time"), t("server.cpu.average"), t("server.cpu.highest")],
            () => rows.map((r) => [when(r.t), percent(r.cpu), percent(r.cpuMax)]),
          )}
        />
        <LineChart
          id="memory"
          title={t("server.memory.title")}
          summary={t("server.memory.summary", {
            used: size(highest(memory)),
            total: format.size(memoryTotal),
          })}
          scale={[format.size(memoryTotal), format.size(memoryTotal / 2)]}
          times={times}
          lines={[
            {
              label: t("server.memory.title"),
              path: linePath(memory, { ...span, max: memoryTotal }),
            },
          ]}
          empty={t("server.empty")}
          table={table(
            "memory",
            t("server.memory.title"),
            [t("time"), t("server.memory.used"), t("server.total")],
            () => rows.map((r) => [when(r.t), size(r.memoryUsed), size(r.memoryTotal)]),
          )}
        />
        <LineChart
          id="disk"
          title={t("server.disk.title")}
          summary={t("server.disk.summary", {
            used: size(disk.findLast((p) => p.v !== null)?.v ?? null),
            total: format.size(diskTotal),
          })}
          scale={[format.size(diskTotal), format.size(diskTotal / 2)]}
          times={times}
          lines={[
            { label: t("server.disk.title"), path: linePath(disk, { ...span, max: diskTotal }) },
          ]}
          empty={t("server.empty")}
          table={table(
            "disk",
            t("server.disk.title"),
            [t("time"), t("server.disk.free"), t("server.total")],
            () => rows.map((r) => [when(r.t), size(r.diskFree), size(r.diskTotal)]),
          )}
        />
        <LineChart
          id="network"
          title={t("server.network.title")}
          summary={t("server.network.summary", {
            in: format.size(total((p) => p.networkInBytes)),
            out: format.size(total((p) => p.networkOutBytes)),
          })}
          scale={[perSecond(dataMax), perSecond(dataMax / 2)]}
          times={times}
          lines={[
            { label: t("server.network.in"), path: linePath(dataIn, { ...span, max: dataMax }) },
            {
              label: t("server.network.out"),
              path: linePath(dataOut, { ...span, max: dataMax }),
              dashed: true,
            },
          ]}
          empty={t("server.network.empty")}
          table={table(
            "network",
            t("server.network.title"),
            [t("time"), t("server.network.in"), t("server.network.out")],
            () =>
              rows
                .filter((r) => r.networkIn !== null || r.networkOut !== null)
                .map((r) => [when(r.t), size(r.networkIn), size(r.networkOut)]),
          )}
        />
      </section>

      <section aria-labelledby="statistics-people" className="space-y-6">
        <div>
          <h2 id="statistics-people" className="text-lg font-semibold">
            {t("people.title")}
          </h2>
          <p className="mt-1 max-w-prose text-sm text-muted">
            {t(weekly ? "people.introMonths" : "people.intro")}
          </p>
        </div>
        {DAY_FIGURES.map((figure) => {
          const list = countRows(data.days, (d) => d[figure.key], weekly && figure.weekly, "month");
          const line = drawn(list);
          const max = niceMax(highest(line) ?? 0);
          const last = list.findLast((r) => r.v !== null);
          const axis = dayTimes(list);
          return (
            <LineChart
              key={figure.key}
              id={figure.key}
              title={t(`figures.${figure.key}`)}
              summary={t("people.latest", { count: count(last?.v ?? null) })}
              scale={[format.number(max), format.number(max / 2)]}
              times={axis.times}
              lines={[
                { label: t(`figures.${figure.key}`), path: linePath(line, { ...axis.span, max }) },
              ]}
              empty={list.some((r) => r.v === FEW) ? t("people.onlyFew") : t("people.empty")}
              note={
                list.some((r) => r.v === FEW) && line.some((p) => p.v !== null)
                  ? t(weekly ? "people.fewNoteMonths" : "people.fewNote")
                  : undefined
              }
              table={table(
                figure.key,
                t(`figures.${figure.key}`),
                [t(tableBy), t(`figures.${figure.key}`)],
                () =>
                  (tableBy === "week"
                    ? countRows(data.days, (d) => d[figure.key], figure.weekly, "week")
                    : list
                  ).map((r) => [format.date(day(r.t)), count(r.v)]),
                tableBy === "week" ? t("tableWeeks") : undefined,
              )}
            />
          );
        })}
      </section>

      <section
        aria-labelledby="statistics-platforms"
        className="space-y-3"
        data-testid="statistics-platforms"
      >
        <h2 id="statistics-platforms" className="text-lg font-semibold">
          {t("platforms.title")}
        </h2>
        <p className="max-w-prose text-sm text-muted">
          {weekly ? t("platforms.introYears") : t("platforms.intro", { days: dayCount })}
        </p>
        {data.shares ? (
          <ShareBars
            rows={STATISTICS_PLATFORMS.map((platform) => ({
              key: platform,
              label: t(`platforms.${platform}`),
              percent: data.shares![platform],
              text: share(data.shares![platform], 100),
            }))}
          />
        ) : (
          <p className="text-muted">{t("platforms.empty")}</p>
        )}
        <FiguresTable
          table={table(
            "platforms",
            t("platforms.title"),
            [t(tableBy), ...STATISTICS_PLATFORMS.map((p) => t(`platforms.${p}`))],
            () =>
              requestRows[0]!.rows.map((r, index) => [
                format.date(day(r.t)),
                ...requestRows.map((platform) => count(platform.rows[index]?.v ?? null)),
              ]),
            t(
              tableBy === "month"
                ? "platforms.tableMonths"
                : tableBy === "week"
                  ? "platforms.tableWeeks"
                  : "platforms.tableDays",
            ),
          )}
        />
      </section>

      {useSection}

      {use ? (
        <section
          aria-labelledby="statistics-presses"
          className="space-y-3"
          data-testid="statistics-presses"
        >
          <h2 id="statistics-presses" className="text-lg font-semibold">
            {t("presses.title")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("presses.intro")}</p>
          {use.presses.length > 0 ? (
            <Figures
              labelledBy="statistics-presses"
              head={[t("presses.control"), ...perPlatform]}
              rows={use.presses.map((p) => [
                `${nameOf(p.topic)}, ${p.control === OTHER_CONTROL ? t("presses.other") : p.control}`,
                ...usedRow(p),
              ])}
            />
          ) : (
            <p className="text-muted">{t("presses.empty")}</p>
          )}
        </section>
      ) : null}
      <p className="max-w-prose text-sm text-muted">{t("kept")}</p>
    </div>
  );
}

/** The day (UTC) of a time, as the API writes days. */
function day(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}
