// SPDX-License-Identifier: AGPL-3.0-only
// Statistics for the operator (P3.48, ADR 0109): how the server is doing over
// time, how many clubs and people there are, how the requests divide between
// web, iPhone and Android, and (part B) which functions are opened and where
// somebody presses again and again. Sums and samples only: never a person, a
// club, an address or a device.
import { z } from "../zod.ts";
import { USE_LIMITS } from "./use-counter.ts";

/** The periods the page shows, and how long each kind of figure is kept (ADR 0109 point 6). */
export const STATISTICS_PERIODS = ["day", "fortnight", "quarter", "years"] as const;
export type StatisticsPeriod = (typeof STATISTICS_PERIODS)[number];

export const STATISTICS_RETENTION = {
  /** One figure every five minutes. */
  samplesDays: 14,
  hoursDays: 90,
  daysYears: 3,
  /** Counters of use: requests per platform, functions opened and repeated presses. */
  useMonths: 24,
} as const;

/** Minutes between two figures of the server. */
export const STATISTICS_SAMPLE_MINUTES = 5;

/** A number of people, clubs or requests below this is never given. */
export const STATISTICS_FEWEST = 5;
/** What is given instead. */
export const FEW = "few";

/** Who sent a request: the web server, the app, or anything else (calendars, webhooks). */
export const STATISTICS_PLATFORMS = ["web", "ios", "android", "other"] as const;
export type StatisticsPlatform = (typeof STATISTICS_PLATFORMS)[number];

/** The header's value as one of the platforms; what is not known is "other". */
export function statisticsPlatform(header: string | string[] | undefined): StatisticsPlatform {
  const value = Array.isArray(header) ? header[0] : header;
  return value === "web" || value === "ios" || value === "android" ? value : "other";
}

/**
 * Logins of a day (UTC), a bare number in Valkey: counted where a session
 * begins, read and stored by the worker the night after. No person is in it.
 */
export const statisticsLoginsKey = (day: string) => `statistics:logins:${day}`;
/** Long enough for the night's job to run late, twice. */
export const STATISTICS_LOGINS_TTL_SECONDS = 4 * 86_400;

/** A number, or "few" for one under five. */
export const masked = (value: number): number | typeof FEW =>
  value < STATISTICS_FEWEST ? FEW : value;

// --- Use (part B) --------------------------------------------------------------------------

/** From whom use is counted. Anything else says nothing about a function. */
export const USE_PLATFORMS = ["web", "ios", "android"] as const;
export type UsePlatform = (typeof USE_PLATFORMS)[number];

/** A help topic, and a control's name: words of small letters, so never an ID, an address or a name. */
export const STATISTICS_TOPIC = /^[a-z]+(-[a-z]+)*\.[a-z]+(-[a-z]+)*$/;
export const STATISTICS_TOPIC_MAX = 60;
export const STATISTICS_CONTROL = /^[a-z]+(-[a-z]+)*$/;
export const STATISTICS_CONTROL_MAX = 60;
/** A control whose name the API does not know. */
export const OTHER_CONTROL = "other";

const TopicSchema = z.string().max(STATISTICS_TOPIC_MAX).regex(STATISTICS_TOPIC);
const TimesSchema = z.int().min(1).max(USE_LIMITS.times);
const together = (rows: readonly { times: number }[]) =>
  rows.reduce((sum, row) => sum + row.times, 0);

/**
 * What the web and the app send: sums since the last time, nothing else. The
 * platform is the header's. The bounds are small, so that nobody can make up
 * large numbers; the client drops what does not fit (use-counter.ts).
 */
export const CountUseSchema = z
  .object({
    /** Functions opened, by help topic. */
    opened: z
      .array(z.object({ topic: TopicSchema, times: TimesSchema }).strict())
      .max(USE_LIMITS.openedRows)
      .refine((rows) => together(rows) <= USE_LIMITS.opened),
    /** The same control pressed at least three times in a moment without anything happening. */
    presses: z
      .array(
        z
          .object({
            topic: TopicSchema,
            /** Its name in the source, never what it says; "other" without one. */
            control: z.string().max(STATISTICS_CONTROL_MAX).regex(STATISTICS_CONTROL),
            times: TimesSchema,
          })
          .strict(),
      )
      .max(USE_LIMITS.pressRows)
      .refine((rows) => together(rows) <= USE_LIMITS.presses),
  })
  .strict()
  .meta({ id: "CountUse" });
export type CountUseInput = z.infer<typeof CountUseSchema>;

/**
 * A number of uses as it is given: "few" under five, and otherwise rounded down
 * to whole fives. The periods overlap and the page can be read again a minute
 * later; the exact numbers would give the few in between by subtraction.
 */
export const inFives = (value: number): number | typeof FEW =>
  value < STATISTICS_FEWEST ? FEW : value - (value % STATISTICS_FEWEST);

/** Null: not counted. */
const CountSchema = z.union([z.int().min(STATISTICS_FEWEST), z.literal(FEW)]).nullable();
export type StatisticsCount = z.infer<typeof CountSchema>;

/**
 * Where the server's figures come from. `host`: the service on the host
 * (scripts/host-figures.sh), so they are the whole server's. `worker`: what the
 * worker reads where it runs; in a container the processor and the memory are
 * still the whole server's, the disk is the one its container lies on, and
 * data in and out is not known.
 */
export const STATISTICS_SOURCES = ["host", "worker"] as const;
export type StatisticsSource = (typeof STATISTICS_SOURCES)[number];

const bytes = z.number().min(0).nullable();

export const StatisticsServerPointSchema = z
  .object({
    /** The start of what the point covers. */
    at: z.iso.datetime(),
    /** How long it covers, in seconds. */
    seconds: z.int(),
    /** Whether every figure in it is the host's own. */
    source: z.enum(STATISTICS_SOURCES),
    /** Share of the processors that worked, 0–100: the average, and the highest five minutes. */
    cpuPercent: z.number().nullable(),
    cpuPercentMax: z.number().nullable(),
    /** Processes waiting for a processor, on average over a minute. */
    load: z.number().nullable(),
    memoryTotalBytes: bytes,
    /** The least that was free for programs during the point. */
    memoryAvailableBytes: bytes,
    diskTotalBytes: bytes,
    diskFreeBytes: bytes,
    /** Sums over the point; null when only the host can know. */
    networkInBytes: bytes,
    networkOutBytes: bytes,
  })
  .meta({ id: "StatisticsServerPoint" });
export type StatisticsServerPoint = z.infer<typeof StatisticsServerPointSchema>;

export const StatisticsDaySchema = z
  .object({
    /** The day in UTC. */
    day: z.iso.date(),
    clubs: CountSchema,
    /** People with a login. */
    accounts: CountSchema,
    /** People who used a session during the 24 hours before the count; a number, never who. */
    activePeople: CountSchema,
    /** Sessions begun that day. */
    logins: CountSchema,
    /** Requests to the API by who sent them. */
    requests: z.object({
      web: CountSchema,
      ios: CountSchema,
      android: CountSchema,
      other: CountSchema,
    }),
  })
  .meta({ id: "StatisticsDay" });
export type StatisticsDay = z.infer<typeof StatisticsDaySchema>;

const UseCountSchema = z.union([z.int().min(STATISTICS_FEWEST), z.literal(FEW)]);
export type UseCount = z.infer<typeof UseCountSchema>;
const useCounts = { web: UseCountSchema, ios: UseCountSchema, android: UseCountSchema };

export const StatisticsUseSchema = z
  .object({
    /** Every function that is counted, the most opened first (by the numbers given). */
    functions: z.array(z.object({ topic: z.string(), ...useCounts })),
    /** Controls that reached five on some platform, the most first; at most twenty. */
    presses: z.array(z.object({ topic: z.string(), control: z.string(), ...useCounts })),
  })
  .meta({ id: "StatisticsUse" });
export type StatisticsUse = z.infer<typeof StatisticsUseSchema>;
export type UsedFunction = StatisticsUse["functions"][number];

export const OpsStatisticsSchema = z
  .object({
    period: z.enum(STATISTICS_PERIODS),
    /** The newest figure of the server, at most a quarter of an hour old; else null. */
    now: z
      .object({
        at: z.iso.datetime(),
        source: z.enum(STATISTICS_SOURCES),
        cpuPercent: z.number().nullable(),
        load: z.number().nullable(),
        cores: z.int().nullable(),
        memoryTotalBytes: bytes,
        memoryAvailableBytes: bytes,
        diskTotalBytes: bytes,
        diskFreeBytes: bytes,
      })
      .nullable(),
    /** When the host's service last sent figures; null: never. */
    hostReportedAt: z.iso.datetime().nullable(),
    /** Oldest first; a time without a figure has no point. */
    server: z.array(StatisticsServerPointSchema),
    /** Oldest first: every day of the period that has a figure. */
    days: z.array(StatisticsDaySchema),
    /**
     * Per cent of the period's requests by platform, from the numbers given in
     * `days` (so a day under five counts as none); null without any.
     */
    shares: z.object({ web: z.int(), ios: z.int(), android: z.int(), other: z.int() }).nullable(),
    /**
     * Use (part B), in whole fives, over the same days; null while the function
     * is off, absent from older servers.
     */
    use: StatisticsUseSchema.nullable().optional(),
  })
  .meta({ id: "OpsStatistics" });
export type OpsStatistics = z.infer<typeof OpsStatisticsSchema>;

export const OpsStatisticsQuerySchema = z.object({
  period: z.enum(STATISTICS_PERIODS).default("day"),
});
export type OpsStatisticsQuery = z.infer<typeof OpsStatisticsQuerySchema>;
