// SPDX-License-Identifier: AGPL-3.0-only
// A team's matches from the calendar link of the system in which the
// federation plans its series (P3.43 part A, ADR 0105). The link is a secret:
// it goes in once and never comes out again; what is shown is the name of its
// host. Between the preview and the yes it is a sealed token of the API's.

import { z } from "../zod.ts";
import { HOME_AWAY } from "./activities.ts";

export const MATCH_CALENDAR_LIMITS = {
  /** An address somebody pastes. */
  address: 1000,
  teamName: 120,
  /** Links a team has at most: a series, a few cups. */
  perGroup: 10,
  /** Coming matches shown for a team, all its links together. */
  matches: 200,
  /** How often a leader has a calendar read again (ADR 0105 decision 6). */
  askAgainMinutes: 5,
  /** The leaders are told when it has failed for this long. */
  tellAfterDays: 2,
} as const;

/**
 * The address of a calendar as somebody pastes it: spaces around it and the
 * calendar programs' own beginning (webcal://) are no fault.
 */
export function calendarAddress(input: string): string {
  return input.trim().replace(/^webcals?:\/\//i, "https://");
}

/** What is wrong with it, if anything. Where it leads is checked when it is fetched. */
export function calendarAddressProblem(input: string): "invalid" | "not_https" | null {
  let url: URL;
  try {
    url = new URL(calendarAddress(input));
  } catch {
    return "invalid";
  }
  if (url.protocol === "http:") return "not_https";
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) {
    return "invalid";
  }
  return url.port === "" ? null : "invalid";
}

const time = z.iso.datetime({ offset: true });
const token = z.string().min(1).max(4000);
const teamName = z.string().trim().min(1).max(MATCH_CALENDAR_LIMITS.teamName);

/** Read a calendar without storing anything: its address, or the token of an earlier preview. */
export const PreviewMatchCalendarSchema = z
  .object({
    address: z.string().trim().min(1).max(MATCH_CALENDAR_LIMITS.address).optional(),
    token: token.optional(),
    /** Which of the names is the team's; left out: Laganda's guess. */
    teamName: teamName.optional(),
  })
  .strict()
  .refine((v) => (v.address === undefined) !== (v.token === undefined), {
    message: "an address or a token",
    path: ["address"],
  })
  .openapi("PreviewMatchCalendarRequest");
export type PreviewMatchCalendarInput = z.input<typeof PreviewMatchCalendarSchema>;

/** Why an entry is not taken in. */
export const MATCH_LEFT_REASONS = [
  "no_time",
  "repeats",
  "not_understood",
  /** Not two teams with a dash between them. */
  "no_teams",
  "other_team",
  "played",
  /** The team has it from another of its links. */
  "already",
] as const;
export type MatchLeftReason = (typeof MATCH_LEFT_REASONS)[number];

/** A match of the team's that is there already, typed in by a leader. */
export const OwnMatchSchema = z
  .object({ id: z.uuid(), title: z.string(), startsAt: time })
  .openapi("OwnMatch");
export type OwnMatch = z.infer<typeof OwnMatchSchema>;

export const MatchCalendarPreviewSchema = z
  .object({
    /** Stands for the address until the yes; valid for half an hour. */
    token: z.string(),
    timeZone: z.string(),
    host: z.string(),
    /** The system's name when it is a known one, else the host. */
    name: z.string(),
    /** What the team is called in it, and the other names to choose among, the usual ones first. */
    teamName: z.string().nullable(),
    teamNames: z.array(z.string()),
    matches: z.array(
      z.object({
        key: z.string(),
        home: z.string(),
        away: z.string(),
        homeAway: z.enum(HOME_AWAY),
        startsAt: time,
        endsAt: time,
        place: z.string().nullable(),
        /** The club's own place that it was recognised as. */
        locationName: z.string().nullable(),
        /** Linked to this one instead of being made twice; null: a new activity. */
        existing: OwnMatchSchema.nullable(),
      }),
    ),
    left: z.array(z.object({ title: z.string().nullable(), reason: z.enum(MATCH_LEFT_REASONS) })),
  })
  .openapi("MatchCalendarPreview");
export type MatchCalendarPreview = z.infer<typeof MatchCalendarPreviewSchema>;

export const ConnectMatchCalendarSchema = z
  .object({
    token,
    teamName,
    /** Keys of the matches the leader leaves out; they stay out. */
    leaveOut: z.array(z.string().length(64)).max(500).default([]),
  })
  .strict()
  .openapi("ConnectMatchCalendarRequest");
export type ConnectMatchCalendarInput = z.input<typeof ConnectMatchCalendarSchema>;

export const MATCH_ENTRY_STATES = ["linked", "left_out", "waiting"] as const;
export type MatchEntryState = (typeof MATCH_ENTRY_STATES)[number];
/** The team has a match that day already; the match had begun here when it got a new time. */
export const MATCH_WAITING_FOR = ["same_day", "begun"] as const;

export const MatchCalendarEntrySchema = z
  .object({
    id: z.uuid(),
    state: z.enum(MATCH_ENTRY_STATES),
    waitingFor: z.enum(MATCH_WAITING_FOR).nullable(),
    activityId: z.uuid().nullable(),
    home: z.string(),
    away: z.string(),
    startsAt: time,
    endsAt: time,
    place: z.string().nullable(),
    /** The match's page in the federation's system. */
    link: z.string().nullable(),
    /** Gone from the calendar, and nobody has said what to do. */
    missing: z.boolean(),
    /** The latest move that the calendar brought, for a while. */
    moved: z
      .object({ at: time, fromStartsAt: time.nullable(), fromPlace: z.string().nullable() })
      .nullable(),
    /** For one that is not linked: the team's own match that day. */
    existing: OwnMatchSchema.nullable(),
  })
  .openapi("MatchCalendarEntry");
export type MatchCalendarEntry = z.infer<typeof MatchCalendarEntrySchema>;

const calendar = {
  id: z.uuid(),
  groupId: z.uuid(),
  host: z.string(),
  name: z.string(),
  /** When it was last read without a fault. */
  checkedAt: time.nullable(),
  /** It cannot be read since then; nothing is changed meanwhile. */
  failingSince: time.nullable(),
};

export const MatchCalendarSchema = z
  .object({
    ...calendar,
    teamName: z.string(),
    /** Entries of the last check that could not be understood. */
    notUnderstood: z.number().int(),
    /** The coming matches, and those that wait for a leader. */
    entries: z.array(MatchCalendarEntrySchema),
  })
  .openapi("MatchCalendar");
export type MatchCalendar = z.infer<typeof MatchCalendarSchema>;

export const MatchCalendarListSchema = z
  .object({
    timeZone: z.string(),
    items: z.array(MatchCalendarSchema),
    /** Whether a link can be added: the group plays matches, or has a link already. */
    offered: z.boolean().optional(),
  })
  .openapi("MatchCalendarList");
export type MatchCalendarList = z.infer<typeof MatchCalendarListSchema>;

/** The club's teams with a link, for those who run it. */
export const ClubMatchCalendarSchema = z
  .object({ ...calendar, groupName: z.string(), coming: z.number().int() })
  .openapi("ClubMatchCalendar");
export type ClubMatchCalendar = z.infer<typeof ClubMatchCalendarSchema>;
export const ClubMatchCalendarPageSchema = z
  .object({ items: z.array(ClubMatchCalendarSchema), nextCursor: z.uuid().nullable() })
  .openapi("ClubMatchCalendarPage");
export type ClubMatchCalendarPage = z.infer<typeof ClubMatchCalendarPageSchema>;

/**
 * What a leader says about one match: take it in as a new activity (`add`),
 * link it to one that is there, leave it out (a linked one stays, without its
 * link), keep one that is gone from the calendar, or cancel it.
 */
export const DecideMatchEntrySchema = z
  .discriminatedUnion("action", [
    z.object({ action: z.literal("add") }).strict(),
    z.object({ action: z.literal("link"), activityId: z.uuid() }).strict(),
    z.object({ action: z.literal("leave_out") }).strict(),
    z.object({ action: z.literal("keep") }).strict(),
    z.object({ action: z.literal("cancel") }).strict(),
  ])
  .openapi("DecideMatchEntryRequest");
export type DecideMatchEntryInput = z.input<typeof DecideMatchEntrySchema>;

/** Taking the link away: the coming matches stay without it, or go. */
export const DisconnectMatchCalendarQuerySchema = z.object({
  matches: z.enum(["keep", "remove"]),
});

export const MatchCalendarParamsSchema = z.object({ groupId: z.uuid(), calendarId: z.uuid() });
export const MatchEntryParamsSchema = MatchCalendarParamsSchema.extend({ entryId: z.uuid() });
