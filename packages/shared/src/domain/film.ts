// SPDX-License-Identifier: AGPL-3.0-only
// Film for the team's own learning (P4.1 part A, ADR 0090 decisions 11 to 19):
// a situation filmed with the phone at a training or a match, seen by those
// who took part and the group's leaders, nobody else.
// - Whether something may be filmed is one pure function, `filmCheck`, asked
//   before filming, when the film is sent and each time it is shown.
// - "Ska inte filmas" is one thing: an objection and a protected identity give
//   the same answer everywhere. Nothing here says which it was.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { WithoutAssessmentSchema } from "../privacy/assessments.ts";
import { z } from "../zod.ts";
import { yearsOld } from "./sizes.ts";

export const FILM_LIMITS = {
  /** A film: a situation, not a whole match. */
  seconds: 10 * 60,
  perActivity: 20,
  /** 720p from any phone in ten minutes, with room to spare. */
  bytes: 1024 * 1024 * 1024,
  /** Each part but the last (the storage's least is 5 MiB); a phone holds one at a time. */
  partBytes: 8 * 1024 * 1024,
  /** The longest a club may keep films (ADR 0090 decision 18), and one kept longer. */
  keepDays: 90,
  keepLongerDays: 366,
  /** Sent at the latest this long after the activity; the phone keeps its copy as long. */
  sendDays: 7,
  /** How long before the start filming can begin. */
  beforeMinutes: 60,
  /** Requests a club can have waiting about the same thing (against abuse). */
  requestsWaiting: 200,
} as const;
/** How long an address to watch by works. */
export const FILM_WATCH_SECONDS = 5 * 60;
/** How long the addresses of the parts work; the app asks for new ones. */
export const FILM_UPLOAD_SECONDS = 60 * 60;
/** An answer from the other club is kept this long at most, or until its last film is gone. */
export const FILM_AGREEMENT_DAYS = 90;
/** A closed request to take a film away: what was decided, for this many days. */
export const FILM_REQUEST_DAYS = 90;
/** Taken down: gone from the storage within this time. */
export const FILM_TAKEN_DOWN_HOURS = 24;

/** The age for this kind of film where the country has no pack of its own. */
export const FILM_LEARNING_AGE = 13;

/** What phones make. The worker looks inside; the name alone decides nothing. */
export const FILM_CONTENT_TYPES = ["video/mp4", "video/quicktime"] as const;
export type FilmContentType = (typeof FILM_CONTENT_TYPES)[number];
export const FILM_CODECS = ["h264", "hevc"] as const;
export type FilmCodec = (typeof FILM_CODECS)[number];

/** The keys in the films' own bucket: nothing in them says whose they are. */
export const filmUploadKey = (filmId: string) => `uploads/${filmId}`;
export const filmObjectKey = (filmId: string) => `films/${filmId}.mp4`;
export const filmStillKey = (filmId: string) => `stills/${filmId}.jpg`;

/** From the fewest to the most. */
export const FILM_MAKERS = ["leaders", "chosen", "adults", "everyone"] as const;
export type FilmMakers = (typeof FILM_MAKERS)[number];
export const FILM_STATES = ["uploading", "processing", "ready", "taken_down", "refused"] as const;
export type FilmState = (typeof FILM_STATES)[number];

/** Kinds of activities that can be filmed: elsewhere others are in the picture too. */
export const FILMED_KINDS = ["training", "match"] as const;
export type FilmedKind = (typeof FILMED_KINDS)[number];
export const isFilmedKind = (kind: string): kind is FilmedKind =>
  (FILMED_KINDS as readonly string[]).includes(kind);

// --- The settings that apply ---------------------------------------------------------

export interface FilmSettingsRow {
  learningOn: boolean | null;
  whoMayFilm: FilmMakers | null;
  keepDays: number | null;
}
export interface AppliedFilmSettings {
  on: boolean;
  whoMayFilm: FilmMakers;
  keepDays: number;
}

/**
 * What applies in a group: its own choice, else that of the nearest group
 * above it, else the club's. The club has to be on, and a group too (the
 * club's yes alone turns nothing on); neither who may film nor the days go
 * further than the club says. `chain`: the group first, then those above it.
 */
export function appliedFilmSettings(
  club: FilmSettingsRow | null,
  chain: readonly (FilmSettingsRow | null)[],
): AppliedFilmSettings {
  const nearest = <K extends keyof FilmSettingsRow>(key: K): FilmSettingsRow[K] | null => {
    for (const row of chain) if (row && row[key] !== null) return row[key];
    return null;
  };
  const wished = nearest("whoMayFilm") ?? club?.whoMayFilm ?? "leaders";
  const furthest = club?.whoMayFilm ?? "everyone";
  return {
    on: club?.learningOn === true && nearest("learningOn") === true,
    whoMayFilm: FILM_MAKERS[Math.min(FILM_MAKERS.indexOf(wished), FILM_MAKERS.indexOf(furthest))]!,
    keepDays: Math.min(
      nearest("keepDays") ?? club?.keepDays ?? FILM_LIMITS.keepDays,
      club?.keepDays ?? FILM_LIMITS.keepDays,
    ),
  };
}

/** Whether somebody in the group may film, by the group's choice. */
export function mayFilmIn(
  whoMayFilm: FilmMakers,
  person: { leads: boolean; chosen: boolean; adult: boolean; member: boolean },
): boolean {
  if (person.leads) return true;
  if (!person.member) return false;
  switch (whoMayFilm) {
    case "leaders":
      return false;
    case "chosen":
      return person.chosen;
    case "adults":
      // "Only adults" holds for whom the leaders once chose too.
      return person.adult;
    case "everyone":
      return true;
  }
}

// --- May this be filmed? ---------------------------------------------------------------

export const FILM_CHECK_LINES = ["off", "age", "few", "people", "opponent", "not_allowed"] as const;
/**
 * What stands in the way: the function is off (the service, the club or a
 * group); the youngest in either team is under the age and no reason is
 * written; one or two alone are in the picture, who each have to consent
 * (which cannot be done yet); somebody taking part "ska inte filmas"; the
 * other club has not said yes; the person may not film here.
 */
export type FilmCheckLine = (typeof FILM_CHECK_LINES)[number];

export interface FilmFacts {
  service: boolean;
  club: boolean;
  /** Every group the activity is for: all of their members are in the picture. */
  groups: readonly { on: boolean; underAgeReason: boolean }[];
  /** Birth dates of those taking part; an unknown one counts as a young child's. */
  birthDates: readonly (string | null)[];
  /** The other team has somebody under the age. */
  otherYoung: boolean;
  /** One or two alone are in the picture. */
  few: boolean;
  /** The day of the activity, in the club's time. */
  on: string;
  /** The country pack's age for this kind of film. */
  learningAge: number;
  /** Those taking part who "ska inte filmas", never why. */
  refusing: number;
  /** Null: nobody else to ask. Else whether the other club has said yes. */
  opponentAgreed: boolean | null;
  mayFilm: boolean;
}

export const isUnderFilmAge = (birthDate: string | null, on: string, learningAge: number) =>
  birthDate === null || yearsOld(birthDate, on) < learningAge;

/** Everything that stands in the way of filming; none: it may be filmed. */
export function filmCheck(facts: FilmFacts): FilmCheckLine[] {
  const missing: FilmCheckLine[] = [];
  const groupsOn = facts.groups.length > 0 && facts.groups.every((g) => g.on);
  if (!facts.service || !facts.club || !groupsOn) missing.push("off");
  if (
    (facts.otherYoung ||
      facts.birthDates.some((b) => isUnderFilmAge(b, facts.on, facts.learningAge))) &&
    !facts.groups.every((g) => g.underAgeReason)
  ) {
    missing.push("age");
  }
  if (facts.few) missing.push("few");
  if (facts.refusing > 0) missing.push("people");
  if (facts.opponentAgreed === false) missing.push("opponent");
  if (!facts.mayFilm) missing.push("not_allowed");
  return missing;
}

/** Whether a film can be made and sent now: from an hour before until a week after. */
export function filmWindowOpen(
  activity: { startsAt: Date; endsAt: Date; status: string },
  now: Date,
): boolean {
  return (
    activity.status === "scheduled" &&
    now.getTime() >= activity.startsAt.getTime() - FILM_LIMITS.beforeMinutes * 60_000 &&
    now.getTime() <= activity.endsAt.getTime() + FILM_LIMITS.sendDays * 86_400_000
  );
}

/** The parts a film of this size is sent in. */
export function filmParts(size: number): { number: number; size: number }[] {
  const { partBytes } = FILM_LIMITS;
  return Array.from({ length: Math.ceil(size / partBytes) }, (_, i) => ({
    number: i + 1,
    size: Math.min(partBytes, size - i * partBytes),
  }));
}

// --- From an activity's facts ------------------------------------------------------------

/** What `app.film_facts` answers about an activity: IDs only. */
export interface FilmFactsRow {
  kind: string;
  status: string;
  startsAt: string;
  endsAt: string;
  /** The activity's day and today, in the club's time. */
  day: string;
  today: string;
  timeZone: string;
  country: string;
  /** Another team is written on the activity. */
  opponent: boolean;
  club: FilmSettingsRow | null;
  groups: readonly {
    id: string;
    underAgeReason: boolean;
    chosen: readonly string[];
    /** The settings of the group and those above it, the nearest first. */
    chain: readonly FilmSettingsRow[];
  }[];
  people: readonly {
    personId: string;
    guest: boolean;
    member: boolean;
    inPicture: boolean;
    tookPart: boolean;
    /** Not only as a leader. */
    plays: boolean;
    /** An objection and a protected identity are the same here. */
    refuses: boolean;
    birthDate: string | null;
  }[];
  agreement: {
    id: string;
    answer: "yes" | "no" | null;
    keepDays: number;
    /** They said yes, and somebody of theirs "ska inte filmas". */
    otherRefuses: boolean;
    /** Their yes holds, and somebody of theirs is under the age. */
    otherYoung: boolean;
  } | null;
  /** A request to have the activity's films taken away waits for somebody to look. */
  removalAsked: boolean;
}

export interface FilmStanding {
  /** Trainings and matches, and every group has it on. */
  on: boolean;
  keepDays: number;
  groups: readonly { id: string; whoMayFilm: FilmMakers; chosen: readonly string[] }[];
  /** Null: nobody else to ask. */
  opponentAgreed: boolean | null;
  /** In the picture and "ska inte filmas". */
  refusing: readonly string[];
  /** In the picture and under the age, where a group has not written why. */
  tooYoung: readonly string[];
  /** The other team has somebody under the age, and a group has not written why. */
  otherYoung: boolean;
  removalAsked: boolean;
}

/**
 * A match is played against somebody, also when nobody has written whom. Only
 * one between the club's own groups has nobody else to ask.
 */
export const asksOpponent = (facts: Pick<FilmFactsRow, "kind" | "opponent" | "groups">) =>
  facts.kind === "match" && (facts.opponent || facts.groups.length < 2);

export function filmStanding(facts: FilmFactsRow, learningAge: number): FilmStanding {
  const applied = facts.groups.map((g) => ({
    ...g,
    settings: appliedFilmSettings(facts.club, g.chain),
  }));
  const here = facts.people.filter((p) => p.inPicture);
  const explained = facts.groups.every((g) => g.underAgeReason);
  return {
    on: isFilmedKind(facts.kind) && applied.length > 0 && applied.every((g) => g.settings.on),
    keepDays: Math.min(
      FILM_LIMITS.keepDays,
      ...applied.map((g) => g.settings.keepDays),
      ...(facts.agreement ? [facts.agreement.keepDays] : []),
    ),
    groups: applied.map((g) => ({
      id: g.id,
      whoMayFilm: g.settings.whoMayFilm,
      chosen: g.chosen,
    })),
    opponentAgreed: asksOpponent(facts)
      ? facts.agreement?.answer === "yes" && !facts.agreement.otherRefuses
      : null,
    refusing: here.filter((p) => p.refuses).map((p) => p.personId),
    tooYoung: explained
      ? []
      : here
          .filter((p) => isUnderFilmAge(p.birthDate, facts.day, learningAge))
          .map((p) => p.personId),
    otherYoung: !explained && asksOpponent(facts) && facts.agreement?.otherYoung === true,
    removalAsked: facts.removalAsked,
  };
}

/**
 * One or two alone in the picture: each has to consent (ADR 0090 decision 13).
 * Counted among those who play, since the leader is who films; leaders among
 * themselves are counted as they are.
 */
export function isFew(people: FilmFactsRow["people"]): boolean {
  const here = people.filter((p) => p.inPicture);
  const playing = here.filter((p) => p.plays).length;
  const count = playing > 0 ? playing : here.length;
  return count === 1 || count === 2;
}

/** The check for an activity, with whether the person may film there. */
export const filmCheckOf = (
  facts: FilmFactsRow,
  standing: FilmStanding,
  caller: { service: boolean; mayFilm: boolean; learningAge: number },
): FilmCheckLine[] =>
  filmCheck({
    service: caller.service,
    club: facts.club?.learningOn === true,
    groups: facts.groups.map((g) => ({ on: standing.on, underAgeReason: g.underAgeReason })),
    birthDates: facts.people.filter((p) => p.inPicture).map((p) => p.birthDate),
    on: facts.day,
    learningAge: caller.learningAge,
    otherYoung: standing.otherYoung,
    few: isFew(facts.people),
    refusing: standing.refusing.length,
    opponentAgreed: standing.opponentAgreed,
    mayFilm: caller.mayFilm,
  });

/**
 * Whom a finished film waits for: those in the picture of the activity who
 * "ska inte filmas" or are too young, whom no leader has said is not in this
 * film. Asked each time a film is shown, so a new no hides it at once.
 */
export const filmWaitsFor = (standing: FilmStanding, cleared: ReadonlySet<string>): string[] =>
  [...new Set([...standing.refusing, ...standing.tooYoung])].filter((id) => !cleared.has(id));

/**
 * Hidden from everybody but the leaders and whoever made it. Asked each time,
 * never stored: a film that is sent or finished after the no, or after the
 * request to take it away, is hidden just the same.
 */
export const isFilmHidden = (standing: FilmStanding, cleared: ReadonlySet<string>): boolean =>
  standing.opponentAgreed === false ||
  standing.otherYoung ||
  standing.removalAsked ||
  filmWaitsFor(standing, cleared).length > 0;

// --- Schemas ---------------------------------------------------------------------------

const time = z.iso.datetime({ offset: true });
const makers = z.enum(FILM_MAKERS);
const keepDays = z.number().int().min(1).max(FILM_LIMITS.keepDays);
const line = (max: number) => z.string().trim().min(1).max(max);

export const FilmParamsSchema = z.object({ filmId: z.uuid() });
export const FilmRequestParamsSchema = z.object({ clubId: z.uuid(), requestId: z.uuid() });
export const FilmQuestionParamsSchema = z.object({ groupId: z.uuid(), agreementId: z.uuid() });
export const FilmActivityParamsSchema = z.object({ activityId: z.uuid() });

const AdviceSchema = z.object({
  learningAge: z.number().int(),
  /** In the reader's language. */
  text: z.string(),
  source: z.object({ name: z.string(), title: z.string(), date: z.iso.date() }),
});

export const ClubFilmSettingsSchema = z
  .object({
    learningOn: z.boolean(),
    /** The furthest the club's groups may go; null: as they like. */
    whoMayFilm: makers.nullable(),
    /** Null: 90 days. */
    keepDays: keepDays.nullable(),
    /** The function can be turned on without giving a reason (ADR 0091). */
    assessed: z.boolean(),
    /** Hours of film kept now, and the most the club's plan has room for; null: no limit. */
    hours: z.object({ used: z.number(), limit: z.number().nullable() }),
    /** The page about filming, for the sign's QR code. */
    infoUrl: z.url(),
    advice: AdviceSchema,
  })
  .openapi("ClubFilmSettings");
export type ClubFilmSettings = z.infer<typeof ClubFilmSettingsSchema>;

export const UpdateClubFilmSettingsSchema = z
  .object({
    learningOn: z.boolean(),
    whoMayFilm: makers.nullable(),
    keepDays: keepDays.nullable(),
    withoutAssessment: WithoutAssessmentSchema,
  })
  .partial()
  .strict()
  .openapi("UpdateClubFilmSettings");
export type UpdateClubFilmSettingsInput = z.infer<typeof UpdateClubFilmSettingsSchema>;

const FILM_REASON_MAX = 2000;
const applied = z.object({ on: z.boolean(), whoMayFilm: makers, keepDays: z.number().int() });

export const GroupFilmSettingsSchema = z
  .object({
    /** The club has the function on: without it nothing here matters. */
    clubOn: z.boolean(),
    /** The group's own choices; null: as the group above it, then the club. */
    learningOn: z.boolean().nullable(),
    /** A group above it has a choice of its own, which this one can follow. */
    choiceAbove: z.boolean(),
    whoMayFilm: makers.nullable(),
    keepDays: keepDays.nullable(),
    underAgeReason: z.string().nullable(),
    /** Somebody in the group is under the age: a written reason is needed. */
    underAge: z.boolean(),
    applied,
    /** The furthest the club lets its groups go. */
    furthest: makers,
    /** Those the leaders chose, who are still in the group. */
    chosen: z.array(PersonSummarySchema),
    advice: AdviceSchema,
  })
  .openapi("GroupFilmSettings");
export type GroupFilmSettings = z.infer<typeof GroupFilmSettingsSchema>;

export const UpdateGroupFilmSettingsSchema = z
  .object({
    learningOn: z.boolean().nullable(),
    whoMayFilm: makers.nullable(),
    keepDays: keepDays.nullable(),
    underAgeReason: z.string().trim().max(FILM_REASON_MAX).nullable(),
    chosenPersonIds: z.array(z.uuid()).max(200),
  })
  .partial()
  .strict()
  .openapi("UpdateGroupFilmSettings");
export type UpdateGroupFilmSettingsInput = z.infer<typeof UpdateGroupFilmSettingsSchema>;

export const FilmObjectionListSchema = z
  .object({
    /** The clubs that film, or where a no is already said. */
    items: z.array(
      z.object({
        clubId: z.uuid(),
        clubName: z.string(),
        objected: z.boolean(),
        /** The caller may change it now (a no: from either; taking it back: whoever decides). */
        canChange: z.boolean(),
      }),
    ),
  })
  .openapi("FilmObjectionList");
export type FilmObjectionList = z.infer<typeof FilmObjectionListSchema>;
export const PutFilmObjectionSchema = z
  .object({ clubId: z.uuid(), objected: z.boolean() })
  .strict()
  .openapi("PutFilmObjection");
export type PutFilmObjectionInput = z.infer<typeof PutFilmObjectionSchema>;

/** What a leader sees of the other club's answer. */
export const FilmAgreementSchema = z
  .object({
    /** `asked`: no yes yet, whatever the cause. */
    state: z.enum(["asked", "yes", "no"]),
    /** The team in Laganda that was asked; null: by a link. */
    askedTeam: z.object({ club: z.string(), team: z.string() }).nullable(),
    /** As they wrote it themselves on the link's page. */
    answeredBy: z.object({ name: z.string(), role: z.string() }).nullable(),
    answeredAt: time.nullable(),
    /** Only in the answer to asking: the key is not kept. */
    link: z.url().nullable(),
  })
  .openapi("FilmAgreement");
export type FilmAgreement = z.infer<typeof FilmAgreementSchema>;

export const AskFilmAgreementSchema = z
  .object({
    /** The other team in Laganda; null: a link to send. */
    team: z.object({ clubId: z.uuid(), groupId: z.uuid() }).strict().nullable(),
  })
  .strict()
  .openapi("AskFilmAgreement");
export type AskFilmAgreementInput = z.infer<typeof AskFilmAgreementSchema>;

export const FilmOpponentQuerySchema = z.object({ q: z.string().trim().min(2).max(80) });
export type FilmOpponentQuery = z.infer<typeof FilmOpponentQuerySchema>;
export const FilmOpponentListSchema = z
  .object({
    items: z.array(
      z.object({ clubId: z.uuid(), club: z.string(), groupId: z.uuid(), team: z.string() }),
    ),
  })
  .openapi("FilmOpponentList");
export type FilmOpponentList = z.infer<typeof FilmOpponentListSchema>;

/** Another team wants to film its match against ours. */
export const FilmQuestionListSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        club: z.string(),
        team: z.string(),
        startsAt: time,
        timeZone: z.string(),
        keepDays: z.number().int(),
        answer: z.enum(["yes", "no"]).nullable(),
        /** Names of ours who "ska inte filmas"; null: somebody who is not named here. */
        refusing: z.array(z.object({ displayName: z.string().nullable() })),
      }),
    ),
  })
  .openapi("FilmQuestionList");
export type FilmQuestionList = z.infer<typeof FilmQuestionListSchema>;
export const AnswerFilmQuestionSchema = z
  .object({ answer: z.enum(["yes", "no"]) })
  .strict()
  .openapi("AnswerFilmQuestion");
export type AnswerFilmQuestionInput = z.infer<typeof AnswerFilmQuestionSchema>;

export const FilmSchema = z
  .object({
    id: z.uuid(),
    /** Null: the viewer does not see the person, or they are gone. */
    madeBy: PersonSummarySchema.nullable(),
    mine: z.boolean(),
    createdAt: time,
    seconds: z.number().int(),
    hasSound: z.boolean(),
    /** Deleted after this day. */
    keepUntil: z.iso.date(),
    /** `hidden`: a leader has to look first; only leaders and whoever made it see it. */
    state: z.enum(["uploading", "processing", "ready", "hidden", "refused"]),
    /** A short-lived address of the still; null: none, or not for the viewer. */
    stillUrl: z.url().nullable(),
    canWatch: z.boolean(),
    canTakeDown: z.boolean(),
    /** Leaders, while it is hidden: what it waits for. */
    look: z
      .object({
        /** Those who took part and "ska inte filmas"; null: somebody who is not named here. */
        refusing: z.array(z.object({ displayName: z.string().nullable() })),
        /** Took part and are under the age, without the group's written reason. */
        underAge: z.number().int(),
        /** The other club has not said yes. */
        opponent: z.boolean(),
        /** The other team has somebody under the age, and the group has not written why. */
        reason: z.boolean(),
        /** Somebody has asked for the match's films to be taken away. */
        removalAsked: z.boolean(),
        /** Stands for exactly these people: sent back when the leader has looked. */
        seen: z.string(),
      })
      .nullable(),
  })
  .openapi("Film");
export type Film = z.infer<typeof FilmSchema>;

export const FilmListSchema = z
  .object({
    /** Off for the service, the club or the group: show nothing. */
    on: z.boolean(),
    kind: z.enum(FILMED_KINDS),
    /** Null: the caller may not film here. False says only that, for everybody but leaders. */
    canFilm: z.boolean().nullable(),
    /** The time to film and send is now. */
    windowOpen: z.boolean(),
    /** How many days a new film is kept. */
    keepDays: z.number().int(),
    /** For leaders only: what stands in the way. */
    check: z
      .object({
        missing: z.array(z.enum(FILM_CHECK_LINES)),
        refusing: z.array(z.object({ displayName: z.string().nullable() })),
        learningAge: z.number().int(),
      })
      .nullable(),
    /** For leaders, at a match. */
    agreement: FilmAgreementSchema.nullable(),
    items: z.array(FilmSchema),
  })
  .openapi("FilmList");
export type FilmList = z.infer<typeof FilmListSchema>;

export const CreateFilmSchema = z
  .object({
    /** Made on the phone, so that asking again goes on with the same film. */
    id: z.uuid(),
    contentType: z.enum(FILM_CONTENT_TYPES),
    size: z.number().int().min(1).max(FILM_LIMITS.bytes),
    seconds: z.number().int().min(1).max(FILM_LIMITS.seconds),
    sound: z.boolean(),
  })
  .strict()
  .openapi("CreateFilm");
export type CreateFilmInput = z.infer<typeof CreateFilmSchema>;
export const CreateFilmResultSchema = z
  .object({
    id: z.uuid(),
    /** Null: everything is received. Else the parts that are missing. */
    upload: z
      .object({
        partBytes: z.number().int(),
        parts: z.array(
          z.object({ number: z.number().int(), size: z.number().int(), url: z.url() }),
        ),
        expiresAt: time,
      })
      .nullable(),
  })
  .openapi("CreateFilmResult");
export type CreateFilmResult = z.infer<typeof CreateFilmResultSchema>;

export const FilmWatchSchema = z
  .object({ url: z.url(), expiresAt: time, codec: z.enum(FILM_CODECS) })
  .openapi("FilmWatch");
export type FilmWatch = z.infer<typeof FilmWatchSchema>;

/** A leader has looked: nobody who "ska inte filmas" is in the picture. */
export const KeepFilmSchema = z
  .object({
    notInPicture: z.literal(true),
    /** `look.seen` as the leader was shown it: somebody more since then, and it is refused. */
    seen: z.string().min(1).max(200),
  })
  .strict()
  .openapi("KeepFilm");
export type KeepFilmInput = z.infer<typeof KeepFilmSchema>;
export const KeepFilmLongerSchema = z
  .object({ keepUntil: z.iso.date() })
  .strict()
  .openapi("KeepFilmLonger");
export type KeepFilmLongerInput = z.infer<typeof KeepFilmLongerSchema>;

// --- Without an account ------------------------------------------------------------------

export const FilmKeyParamsSchema = z.object({ key: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
export const PublicFilmAgreementSchema = z
  .object({
    club: z.string(),
    team: z.string(),
    opponent: z.string().nullable(),
    startsAt: time,
    timeZone: z.string(),
    keepDays: z.number().int(),
    answer: z.enum(["yes", "no"]).nullable(),
    /** The match has not ended: the answer can still be given or changed. */
    open: z.boolean(),
  })
  .openapi("PublicFilmAgreement");
export type PublicFilmAgreement = z.infer<typeof PublicFilmAgreementSchema>;
export const AnswerPublicFilmAgreementSchema = z
  .object({ answer: z.enum(["yes", "no"]), name: line(100), role: line(100) })
  .strict()
  .openapi("AnswerPublicFilmAgreement");
export type AnswerPublicFilmAgreementInput = z.infer<typeof AnswerPublicFilmAgreementSchema>;

export const PublicFilmInfoSchema = z
  .object({
    club: z.string(),
    slug: z.string(),
    keepDays: z.number().int(),
    /** The club's address for questions about personal data. */
    contactEmail: z.string().nullable(),
  })
  .openapi("PublicFilmInfo");
export type PublicFilmInfo = z.infer<typeof PublicFilmInfoSchema>;

export const CreateFilmRemovalSchema = z
  .object({
    /** The club's address in the service; not needed with a key. */
    club: z.string().min(1).max(80).nullable().default(null),
    /** The other club's link, when they have it: the match is then known. */
    key: FilmKeyParamsSchema.shape.key.nullable().default(null),
    /** Which film or match, in their own words; with a key they need not say. */
    about: line(1000).nullable().default(null),
    /** Where the club answers. */
    contact: line(200),
  })
  .strict()
  .refine((r) => r.key !== null || (r.club !== null && r.about !== null), {
    message: "a key, or a club and which film",
  })
  .openapi("CreateFilmRemoval");
export type CreateFilmRemovalInput = z.input<typeof CreateFilmRemovalSchema>;
export const FilmRemovalReceiptSchema = z
  .object({ reference: z.string() })
  .openapi("FilmRemovalReceipt");
export type FilmRemovalReceipt = z.infer<typeof FilmRemovalReceiptSchema>;

// --- Requests and reports ------------------------------------------------------------------

export const FILM_REQUEST_KINDS = ["removal", "report"] as const;
export type FilmRequestKind = (typeof FILM_REQUEST_KINDS)[number];
export const FILM_REQUEST_OUTCOMES = ["taken_down", "kept", "not_found"] as const;
export type FilmRequestOutcome = (typeof FILM_REQUEST_OUTCOMES)[number];

export const FilmRequestSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(FILM_REQUEST_KINDS),
    createdAt: time,
    /** Gone when the request is closed. */
    about: z.string().nullable(),
    contact: z.string().nullable(),
    activityId: z.uuid().nullable(),
    filmId: z.uuid().nullable(),
    outcome: z.enum(FILM_REQUEST_OUTCOMES).nullable(),
    closedAt: time.nullable(),
  })
  .openapi("FilmRequest");
export type FilmRequest = z.infer<typeof FilmRequestSchema>;
export const FilmRequestListSchema = z
  .object({ items: z.array(FilmRequestSchema), nextCursor: z.uuid().nullable() })
  .openapi("FilmRequestList");
export type FilmRequestList = z.infer<typeof FilmRequestListSchema>;
export const CloseFilmRequestSchema = z
  .object({ outcome: z.enum(FILM_REQUEST_OUTCOMES) })
  .strict()
  .openapi("CloseFilmRequest");
export type CloseFilmRequestInput = z.infer<typeof CloseFilmRequestSchema>;
export const ReportFilmSchema = z
  .object({ about: line(1000) })
  .strict()
  .openapi("ReportFilm");
export type ReportFilmInput = z.infer<typeof ReportFilmSchema>;

/** The names the API gave of those who refuse, and how many it gave without one. */
export function refusingNames(people: readonly { displayName: string | null }[]): {
  names: string[];
  unnamed: number;
} {
  const names = people.flatMap((p) => p.displayName ?? []);
  return { names, unnamed: people.length - names.length };
}
