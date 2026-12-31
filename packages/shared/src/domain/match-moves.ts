// SPDX-License-Identifier: AGPL-3.0-only
// Moving a match between clubs (P3.42 part D, ADR 0104 decisions 14 to 17;
// docs/dpia-moving-matches.md). A leader proposes times, the other teams answer
// for each, and the one who asked chooses among those that all can. Nobody but
// those who plan the teams' activities hears of it before the match has moved.
// The federation's rules hold: nothing here says that a move is approved.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import { ACTIVITY_KINDS } from "./activities.ts";
import { ActivityPlaceBookingSchema } from "./place-bookings.ts";

/** M3, M6 and M8 of the assessment, and what keeps requests from bothering other teams. */
export const MATCH_MOVE_LIMITS = {
  times: 5,
  teams: 5,
  words: 300,
  /** Requests a leader makes in a club in 24 hours. */
  perDay: 5,
  openDays: 14,
  /** After the match: the words, and the names given by a link. */
  wordsDays: 90,
  keepMonths: 12,
} as const;

export const MATCH_MOVE_REASONS = [
  "place",
  "few_players",
  "clash",
  "travel_weather",
  "other",
] as const;
export type MatchMoveReason = (typeof MATCH_MOVE_REASONS)[number];

/**
 * - `open`: the teams answer.
 * - `applying`: agreed, and the match comes from the federation's system: the
 *   move is applied for there, and the match moves when its calendar has it.
 * - `moved`: the match has moved in the asking team's calendar.
 * - `withdrawn`: taken back. `expired`: nobody chose in time.
 * - `overtaken`: the match was moved, cancelled or taken away in another way.
 */
export const MATCH_MOVE_STATES = [
  "open",
  "applying",
  "moved",
  "withdrawn",
  "expired",
  "overtaken",
] as const;
export type MatchMoveState = (typeof MATCH_MOVE_STATES)[number];

/**
 * What became of the match in an asked team's own calendar, told to that team
 * alone. Null: nothing yet.
 * - `moved`; `no_place`: moved, and its place is taken at the new time.
 * - `none`: they had not pointed it out: they add it themselves.
 * - `calendar`: it comes from the federation's calendar there, which decides.
 * - `refused`: their calendar would not. `gone`: it was cancelled or taken away.
 */
export const MATCH_MOVE_OUTCOMES = [
  "moved",
  "no_place",
  "none",
  "calendar",
  "refused",
  "gone",
] as const;
export type MatchMoveOutcome = (typeof MATCH_MOVE_OUTCOMES)[number];

const time = z.iso.datetime({ offset: true });
const line = (max: number) => z.string().trim().min(1).max(max);
const span = { startsAt: time, endsAt: time };
const inOrder = (t: { startsAt: string; endsAt?: string | undefined }) =>
  t.endsAt === undefined || Date.parse(t.endsAt) > Date.parse(t.startsAt);

// --- Requests ------------------------------------------------------------------------------

export const MatchMoveParamsSchema = z.object({ activityId: z.uuid(), moveId: z.uuid() });
export const MatchMoveTeamParamsSchema = MatchMoveParamsSchema.extend({ askId: z.uuid() });
export const AskedMatchMoveParamsSchema = z.object({ groupId: z.uuid(), askId: z.uuid() });

/** A page of what a team is asked: each is read in the asking club, so they are few. */
export const AskedMatchMoveQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AskedMatchMoveQuery = z.infer<typeof AskedMatchMoveQuerySchema>;

const NewTimesSchema = z
  .array(
    z
      .object({
        startsAt: time,
        /** Left out: as long as the match is now. */ endsAt: time.optional(),
      })
      .strict()
      .refine(inOrder, { message: "ends before it starts" }),
  )
  .min(1)
  .max(MATCH_MOVE_LIMITS.times)
  .refine((times) => new Set(times.map((t) => Date.parse(t.startsAt))).size === times.length, {
    message: "the same time twice",
  });

export const CheckMatchMoveTimesSchema = z
  .object({ times: NewTimesSchema })
  .strict()
  .openapi("CheckMatchMoveTimes");
export type CheckMatchMoveTimesInput = z.infer<typeof CheckMatchMoveTimesSchema>;

export const AskMatchMoveSchema = z
  .object({
    times: NewTimesSchema,
    reason: z.enum(MATCH_MOVE_REASONS),
    /** In the leader's own words. Beside the field: write nothing about a single person. */
    words: line(MATCH_MOVE_LIMITS.words).nullable().default(null),
    /** Teams in Laganda, from the search. */
    teams: z
      .array(z.object({ clubId: z.uuid(), groupId: z.uuid() }).strict())
      .max(MATCH_MOVE_LIMITS.teams)
      .default([]),
    /** Teams outside it, by what the leader calls them: each gets a link to send. */
    links: z
      .array(z.object({ name: line(80) }).strict())
      .max(MATCH_MOVE_LIMITS.teams)
      .default([]),
  })
  .strict()
  .refine(
    ({ teams, links }) =>
      teams.length + links.length >= 1 && teams.length + links.length <= MATCH_MOVE_LIMITS.teams,
    { message: "one to five teams", path: ["teams"] },
  )
  .refine(({ teams }) => new Set(teams.map((t) => t.groupId)).size === teams.length, {
    message: "the same team twice",
    path: ["teams"],
  })
  .openapi("AskMatchMove");
export type AskMatchMoveInput = z.input<typeof AskMatchMoveSchema>;

export const ChangeMatchMoveWordsSchema = z
  .object({ words: line(MATCH_MOVE_LIMITS.words).nullable() })
  .strict()
  .openapi("ChangeMatchMoveWords");
export type ChangeMatchMoveWordsInput = z.infer<typeof ChangeMatchMoveWordsSchema>;

export const ConfirmMatchMoveAnswerSchema = z
  .object({
    /** `answeredAt` as it was shown: an answer changed since then is looked at again. */
    answeredAt: time,
  })
  .strict()
  .openapi("ConfirmMatchMoveAnswer");
export type ConfirmMatchMoveAnswerInput = z.infer<typeof ConfirmMatchMoveAnswerSchema>;

export const ChooseMatchMoveTimeSchema = z
  .object({ timeId: z.uuid() })
  .strict()
  .openapi("ChooseMatchMoveTime");
export type ChooseMatchMoveTimeInput = z.infer<typeof ChooseMatchMoveTimeSchema>;

export const MatchMoveOpponentQuerySchema = z.object({ q: z.string().trim().min(2).max(80) });
export type MatchMoveOpponentQuery = z.infer<typeof MatchMoveOpponentQuerySchema>;

const AnswersSchema = z
  .array(z.object({ timeId: z.uuid(), can: z.boolean() }).strict())
  .min(1)
  .max(MATCH_MOVE_LIMITS.times)
  .refine((a) => new Set(a.map((x) => x.timeId)).size === a.length, {
    message: "the same time twice",
  });

export const AnswerMatchMoveSchema = z
  .object({
    /** Every time of the request, each once. */
    answers: AnswersSchema,
    /**
     * The match in one's own calendar, which then moves too; `null`: it is
     * not there. Left out: nothing is said about it.
     */
    activityId: z.uuid().nullable().optional(),
    /** `answeredAt` as it was shown (null: not answered), so that a colleague's answer is seen first. */
    seenAnsweredAt: time.nullable(),
  })
  .strict()
  .openapi("AnswerMatchMove");
export type AnswerMatchMoveInput = z.infer<typeof AnswerMatchMoveSchema>;

export const MatchMoveKeyParamsSchema = z.object({ key: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
export const AnswerPublicMatchMoveSchema = z
  .object({ answers: AnswersSchema, name: line(100), role: line(100) })
  .strict()
  .openapi("AnswerPublicMatchMove");
export type AnswerPublicMatchMoveInput = z.infer<typeof AnswerPublicMatchMoveSchema>;

// --- Responses -----------------------------------------------------------------------------

/** Something else in the team's own calendar at that time. Never another team's. */
export const InTheWaySchema = z
  .object({
    activityId: z.uuid(),
    title: z.string(),
    kind: z.enum(ACTIVITY_KINDS),
    allDay: z.boolean(),
    ...span,
  })
  .openapi("MatchMoveInTheWay");
export type InTheWay = z.infer<typeof InTheWaySchema>;

export const MatchMoveTimesCheckSchema = z
  .object({
    timeZone: z.string(),
    items: z.array(z.object({ ...span, inTheWay: z.array(InTheWaySchema) })),
  })
  .openapi("MatchMoveTimesCheck");
export type MatchMoveTimesCheck = z.infer<typeof MatchMoveTimesCheckSchema>;

export const MatchMoveTeamSchema = z
  .object({
    /** The question to this team. */
    id: z.uuid(),
    kind: z.enum(["team", "link"]),
    /** Null for a link. */
    club: z.string().nullable(),
    /** The team's name, or what the asking leader calls it. */
    name: z.string(),
    /** The team or its club is no longer there: take it out of the request. */
    gone: z.boolean(),
    /** Taken out of the request. */
    removed: z.boolean(),
    answeredAt: time.nullable(),
    /** Who answered: null is "a leader of the team", and nothing says why. */
    answeredBy: z.object({ name: z.string(), role: z.string().nullable() }).nullable(),
    /** A link's answer: false until the leader has said that it is the right person. */
    counts: z.boolean(),
    answers: z.array(z.object({ timeId: z.uuid(), can: z.boolean() })),
    /** Only in the answer to making it: the key is not kept. */
    link: z.url().nullable(),
  })
  .openapi("MatchMoveTeam");
export type MatchMoveTeam = z.infer<typeof MatchMoveTeamSchema>;

export const MatchMoveSchema = z
  .object({
    id: z.uuid(),
    state: z.enum(MATCH_MOVE_STATES),
    /** The match's time when it was asked about. */
    from: z.object(span),
    timeZone: z.string(),
    reason: z.enum(MATCH_MOVE_REASONS),
    words: z.string().nullable(),
    askedBy: PersonSummarySchema.nullable(),
    askedAt: time,
    expiresAt: time,
    times: z.array(
      z.object({
        id: z.uuid(),
        ...span,
        /** Every team can, and its answer counts: this one can be chosen. */
        agreed: z.boolean(),
        /** In one's own team's calendar, while the request is open. */
        inTheWay: z.array(InTheWaySchema),
      }),
    ),
    teams: z.array(MatchMoveTeamSchema),
    chosenTimeId: z.uuid().nullable(),
  })
  .openapi("MatchMove");
export type MatchMove = z.infer<typeof MatchMoveSchema>;

/** Why a match cannot be asked about now. */
export const MATCH_MOVE_OBSTACLES = [
  "not_a_match",
  "cancelled",
  "all_day",
  "too_late",
  "open_request",
] as const;

export const MatchMoveStatusSchema = z
  .object({
    canAsk: z.boolean(),
    /** Null when `canAsk`. */
    obstacle: z.enum(MATCH_MOVE_OBSTACLES).nullable(),
    /** The federation's system decides about this match: the move is applied for there. */
    applyIn: z.object({ name: z.string(), link: z.string().nullable() }).nullable(),
    /** The open request, else the latest. */
    move: MatchMoveSchema.nullable(),
    /** After choosing: whether the match's place is booked at the new time. */
    placeBooking: ActivityPlaceBookingSchema.nullable().optional(),
  })
  .openapi("MatchMoveStatus");
export type MatchMoveStatus = z.infer<typeof MatchMoveStatusSchema>;

export const MatchMoveOpponentListSchema = z
  .object({
    items: z.array(
      z.object({ clubId: z.uuid(), club: z.string(), groupId: z.uuid(), team: z.string() }),
    ),
  })
  .openapi("MatchMoveOpponentList");
export type MatchMoveOpponentList = z.infer<typeof MatchMoveOpponentListSchema>;

const asked = {
  /** The question to our team. */
  id: z.uuid(),
  state: z.enum(MATCH_MOVE_STATES),
  club: z.string(),
  team: z.string(),
  opponent: z.string().nullable(),
  from: z.object(span),
  /** The asking club's. */
  timeZone: z.string(),
  askedAt: time,
  expiresAt: time,
  answeredAt: time.nullable(),
  chosenTimeId: z.uuid().nullable(),
  outcome: z.enum(MATCH_MOVE_OUTCOMES).nullable(),
};

/** What other clubs ask a team, without reason and words. */
export const AskedMatchMoveListSchema = z
  .object({
    items: z.array(
      z.object({
        ...asked,
        times: z.array(z.object({ id: z.uuid(), ...span, can: z.boolean().nullable() })),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("AskedMatchMoveList");
export type AskedMatchMoveList = z.infer<typeof AskedMatchMoveListSchema>;

export const AskedMatchMoveSchema = z
  .object({
    ...asked,
    reason: z.enum(MATCH_MOVE_REASONS),
    /** Gone when the request is over. */
    words: z.string().nullable(),
    /** Null: "a leader of the team". */
    askedBy: z.object({ name: z.string() }).nullable(),
    /** How many more teams are asked: never which, or what they answered. */
    otherTeams: z.number().int(),
    times: z.array(
      z.object({
        id: z.uuid(),
        ...span,
        can: z.boolean().nullable(),
        /** In our own team's calendar, while the request is open. */
        inTheWay: z.array(InTheWaySchema),
      }),
    ),
    /** Our own leader who answered. */
    answeredBy: PersonSummarySchema.nullable(),
    calendar: z.enum(["pointed", "not_there"]).nullable(),
    /** The match in our calendar, if it is pointed out. */
    activityId: z.uuid().nullable(),
    /** What our team has around the match's time: the match is one of these, or not there. */
    candidates: z.array(InTheWaySchema.extend({ opponent: z.string().nullable() })),
  })
  .openapi("AskedMatchMove");
export type AskedMatchMove = z.infer<typeof AskedMatchMoveSchema>;

/** The page behind a link, for as long as the request is open. */
export const PublicMatchMoveSchema = z
  .object({
    club: z.string(),
    team: z.string(),
    opponent: z.string().nullable(),
    from: z.object(span),
    timeZone: z.string(),
    expiresAt: time,
    reason: z.enum(MATCH_MOVE_REASONS),
    words: z.string().nullable(),
    /** Null: "a leader of the team". */
    askedBy: z.object({ name: z.string() }).nullable(),
    times: z.array(z.object({ id: z.uuid(), ...span, can: z.boolean().nullable() })),
    /** Answered already: a new answer replaces it. Never by whom. */
    answered: z.boolean(),
  })
  .openapi("PublicMatchMove");
export type PublicMatchMove = z.infer<typeof PublicMatchMoveSchema>;
