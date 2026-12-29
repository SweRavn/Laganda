// SPDX-License-Identifier: AGPL-3.0-only
// Responses and attendance (P1.5, ADR 0035): whether a member is coming to an
// activity (intent, given by the member or a guardian) and whether they were
// there (fact, recorded by the leaders). People appear only as PersonSummary
// through the person presenter; protected members are counted, never named,
// for viewers who may not see them (ADR 0022).

import { PersonSummarySchema } from "../auth/schemas.ts";
import { PartCountsSchema } from "../profiles/fields.ts";
import { z } from "../zod.ts";

/** Whether an activity asks for answers: not at all, optionally, or by a deadline. */
export const RESPONSE_MODES = ["none", "optional", "requested"] as const;
export type ResponseMode = (typeof RESPONSE_MODES)[number];

export const RESPONSE_STATUSES = ["attending", "not_attending"] as const;
export type ResponseStatus = (typeof RESPONSE_STATUSES)[number];

export const ATTENDANCE_STATUSES = ["present", "absent", "excused"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

/** What a child's guardians were told last (P3.33): the child did not come, or came after all. */
export const GUARDIANS_TOLD = ["absent", "present"] as const;
export type GuardiansTold = (typeof GUARDIANS_TOLD)[number];

/** Leaders count separately in grant reports. */
export const ATTENDANCE_ROLES = ["participant", "leader"] as const;
export type AttendanceRole = (typeof ATTENDANCE_ROLES)[number];

/** The response mode a new activity or series of this kind gets when none is given. */
export function defaultResponseMode(kind: string): ResponseMode {
  if (kind === "training") return "optional";
  if (kind === "match" || kind === "meeting") return "requested";
  return "none";
}

/**
 * Whether an activity waits for the answer of somebody the viewer answers
 * for: answers are asked for (not merely possible, as for most trainings), it
 * is neither cancelled nor over, and it can still be answered in full: after
 * the deadline only "not coming" is accepted. `canRespond` was true when the
 * server answered; the times are compared with `now`, as an app shows a
 * schedule it fetched earlier. `personId` narrows it to one person.
 */
export function awaitsAnswer(
  activity: {
    status: string;
    responseMode?: string | undefined;
    endsAt: string;
    respondBy?: string | null | undefined;
    responses?:
      readonly { personId: string; status: string | null; canRespond: boolean }[] | undefined;
  },
  now: number,
  personId: string | null = null,
): boolean {
  return (
    activity.status === "scheduled" &&
    activity.responseMode === "requested" &&
    Date.parse(activity.endsAt) > now &&
    !(activity.respondBy && Date.parse(activity.respondBy) < now) &&
    (activity.responses ?? []).some(
      (r) => r.canRespond && r.status === null && (personId === null || r.personId === personId),
    )
  );
}

/** Days after the start during which leaders record attendance (club setting). */
export const DEFAULT_ATTENDANCE_LOCK_DAYS = 30;
/** Leaders may start taking attendance this long before the start. */
export const ATTENDANCE_OPENS_BEFORE_MINUTES = 60;
/**
 * When attendance may be recorded: from an hour before the start until the
 * club's lock, days after it. The one place with the rule: the API decides
 * with it, and the app knows with it, by its own clock, that a sheet it
 * fetched the day before is open now (P3.34).
 */
export function attendanceWindow(
  startsAt: Date | string,
  lockDays: number,
  now: number,
): { opensAt: number; open: boolean; locked: boolean } {
  const start = new Date(startsAt).getTime();
  const opensAt = start - ATTENDANCE_OPENS_BEFORE_MINUTES * 60_000;
  return { opensAt, open: now >= opensAt, locked: now > start + lockDays * 86_400_000 };
}
/** Offline writes: how old a device's recordedAt may be, and how far ahead of the server. */
export const OFFLINE_MAX_AGE_DAYS = 7;
export const CLOCK_SKEW_MINUTES = 5;
/** Marks in one request. */
export const ATTENDANCE_BATCH_MAX = 200;

const note = z.string().trim().min(1).max(200);

// --- Responses ---------------------------------------------------------------------

export const ResponseParamsSchema = z.object({ activityId: z.uuid(), personId: z.uuid() });

export const SetResponseSchema = z
  .object({
    status: z.enum(RESPONSE_STATUSES),
    /**
     * To the leaders only ("fever"); never more than needed. Left out: the
     * current note stays (P1.6b); null clears it.
     */
    note: note.nullish(),
  })
  .strict()
  .openapi("SetResponseRequest");
export type SetResponseInput = z.input<typeof SetResponseSchema>;

/** Whose answer, as given: who answered (the person or a guardian) and when. */
export const ResponseSchema = z
  .object({
    person: PersonSummarySchema,
    status: z.enum(RESPONSE_STATUSES).nullable(),
    /** Only for the leaders and for the person and their guardians. */
    note: z.string().nullable().optional(),
    /** Null when not answered, or when the viewer may not see who answered. */
    respondedBy: PersonSummarySchema.nullable(),
    respondedAt: z.iso.datetime({ offset: true }).nullable(),
    /** In the leaders' list (P2.7b): the person's role on the roster. */
    role: z.enum(["participant", "leader"]).optional(),
  })
  .openapi("ActivityResponse");
export type ActivityResponse = z.infer<typeof ResponseSchema>;

export const ResponseCountsSchema = z
  .object({
    attending: z.number().int(),
    notAttending: z.number().int(),
    notAnswered: z.number().int(),
    /** Members of the activity's groups on its start (protected ones included). */
    roster: z.number().int(),
    /**
     * The roster's leaders (coaches, team managers, …), who answer too
     * (P2.7b): counted apart from the participants. In an activity's summary.
     */
    leaders: z
      .object({
        attending: z.number().int(),
        notAttending: z.number().int(),
        notAnswered: z.number().int(),
        roster: z.number().int(),
      })
      .optional(),
  })
  .openapi("ResponseCounts");
export type ResponseCounts = z.infer<typeof ResponseCountsSchema>;

export const MyResponseSchema = ResponseSchema.extend({
  /** Whether the viewer may answer for this person now. */
  canRespond: z.boolean(),
}).openapi("MyActivityResponse");
export type MyResponse = z.infer<typeof MyResponseSchema>;

export const ResponseSummarySchema = z
  .object({
    activityId: z.uuid(),
    responseMode: z.enum(RESPONSE_MODES),
    respondBy: z.iso.datetime({ offset: true }).nullable(),
    /** Answers are accepted now (not cancelled, not over; after the deadline only "not attending"). */
    open: z.boolean(),
    deadlinePassed: z.boolean(),
    counts: ResponseCountsSchema,
    /**
     * Those attending whom the viewer may see, for viewers who may read the
     * group's members; null otherwise (counts only).
     */
    attending: z.array(PersonSummarySchema).nullable(),
    /** How many more are attending than `attending` lists (at most 200). */
    attendingMore: z.number().int().optional(),
    /** The participants' answers per part of the groups (P3.23: voices, patrols, lines). */
    parts: z.array(PartCountsSchema).optional(),
    /** The viewer's own answer and their wards' (those on the roster). */
    mine: z.array(MyResponseSchema),
  })
  .openapi("ResponseSummary");
export type ResponseSummary = z.infer<typeof ResponseSummarySchema>;

export const ResponseListQuerySchema = z.object({
  /** `none`: not answered. */
  status: z.enum(["attending", "not_attending", "none"]).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type ResponseListQuery = z.infer<typeof ResponseListQuerySchema>;

export const ResponseListSchema = z
  .object({
    items: z.array(ResponseSchema),
    nextCursor: z.uuid().nullable(),
    counts: ResponseCountsSchema,
    /** Only the people of the caller's own groups, who answer for themselves (a section's activity, ADR 0101). */
    ownGroupsOnly: z.boolean().optional(),
  })
  .openapi("ResponseList");
export type ResponseList = z.infer<typeof ResponseListSchema>;

// --- Call-ups (#19, ADR 0036) --------------------------------------------------------

/** At most this many people are called up to one activity. */
export const INVITEES_MAX = 200;
/**
 * When a call-up goes out without an answer request (P2.10, ADR 0056 as
 * amended): this many hours before the start; an activity saved inside the
 * window goes out when saved.
 */
export const CALLUP_DEFAULT_LEAD_HOURS = 72;
/** Changes by the leaders this soon after a call-up went out are still silent (corrections). */
export const CALLUP_GRACE_MINUTES = 15;
/** The series grid's page of sessions (ADR 0056 decision 4). */
export const SERIES_GRID_SESSIONS = 8;

const revocationReason = z.string().trim().min(1).max(500);

/** What a call-up is made of: an activity's, or a series' standing one. */
const callUpChoice = {
  inviteesOnly: z.boolean(),
  /** Left out (with inviteesOnly): those called up now stay called up. */
  personIds: z.array(z.uuid()).max(INVITEES_MAX).optional(),
  /**
   * With personIds: whom the list held (a page of a large section's). All
   * others stay as they are. Left out: the list held everybody.
   */
  offeredIds: z.array(z.uuid()).max(INVITEES_MAX).optional(),
  /**
   * With inviteesOnly: whether the call-up follows the groups, so that who
   * joins later is called up too, or only those picked are (ADR 0101
   * decision 4). Left out: as it was; it follows when there was no call-up.
   */
  followsGroups: z.boolean().optional(),
};

/**
 * Who is called up. With inviteesOnly the roster's participants are the
 * people in personIds (any active member of the club, P2.10); without it the
 * groups' players take part, not their guests, and personIds must be empty.
 * After the call-up went out, removing someone is a revocation and needs
 * `revocationReason`.
 */
export const SetInviteesSchema = z
  .object({
    ...callUpChoice,
    revocationReason: revocationReason.optional(),
  })
  .strict()
  .refine((v) => v.inviteesOnly || !v.personIds?.length, {
    message: "personIds must be empty without inviteesOnly",
    path: ["personIds"],
  })
  .openapi("SetInviteesRequest");
export type SetInviteesInput = z.input<typeof SetInviteesSchema>;

/** One person on one activity (a series session: an override, ADR 0056 decision 4). */
export const SetInviteeSchema = z
  .object({ calledUp: z.boolean(), revocationReason: revocationReason.optional() })
  .strict()
  .openapi("SetInviteeRequest");
export type SetInviteeInput = z.input<typeof SetInviteeSchema>;

/** A call-up taken back after it went out (P2.10): shown to the person, guardians and leaders. */
export const CallUpRevocationSchema = z
  .object({
    personId: z.uuid(),
    /** The person (on the call-up page, for leaders). */
    person: PersonSummarySchema.optional(),
    reason: z.string(),
    /** Who took it back (left out when the viewer may not see them). */
    revokedBy: PersonSummarySchema.optional(),
    revokedAt: z.iso.datetime({ offset: true }),
  })
  .openapi("CallUpRevocation");
export type CallUpRevocation = z.infer<typeof CallUpRevocationSchema>;

export const InviteesQuerySchema = z.object({
  /** Members of the club's other groups (ad hoc guests): part of a name. */
  q: z.string().trim().min(1).max(60).optional(),
  /** The next page of candidates (INVITEES_MAX each), after this person. */
  cursor: z.uuid().optional(),
});

const groupRef = z.object({ id: z.uuid(), name: z.string() });

export const InviteesSchema = z
  .object({
    activityId: z.uuid(),
    /** False: the groups' players take part, and none of their guests. */
    inviteesOnly: z.boolean(),
    /** Who joins the groups is called up too; false: only those picked (ADR 0101). */
    followsGroups: z.boolean().optional(),
    /**
     * The activity's groups' participants first (permanent guests marked),
     * then those called up from elsewhere (ad hoc guests, P2.10).
     */
    candidates: z.array(
      z.object({
        person: PersonSummarySchema,
        invited: z.boolean(),
        /** A permanent guest of the group, or called up from another group. */
        guest: z.boolean().optional(),
        /** Their own groups (a hint for guests). */
        groups: z.array(groupRef).optional(),
      }),
    ),
    /** More candidates after this one (a section's activity can reach a thousand people). */
    nextCursor: z.uuid().nullable().optional(),
    /** How many are called up, in all (protected members the viewer may not see included). */
    invitedCount: z.number().int(),
    /** With `q`: active members of the club found by name, not yet on the list. */
    others: z
      .array(z.object({ person: PersonSummarySchema, groups: z.array(groupRef) }))
      .optional(),
    /** When the call-up went out (null: not yet; changes are silent until then). */
    callUpSentAt: z.iso.datetime({ offset: true }).nullable().optional(),
    /** When it will go out, while it has not (ADR 0101 decision 5). */
    callUpGoesOutAt: z.iso.datetime({ offset: true }).nullable().optional(),
    /** Whether changes now tell people (after the call-up went out and its grace). */
    announced: z.boolean().optional(),
    /** Not after the start (attendance takes over). */
    editable: z.boolean().optional(),
    /** A series session following its series' call-up. */
    seriesId: z.uuid().nullable().optional(),
    revocations: z.array(CallUpRevocationSchema).optional(),
  })
  .openapi("Invitees");
export type Invitees = z.infer<typeof InviteesSchema>;

// --- A series' call-up (P2.10, ADR 0056 decisions 3 and 4) ---------------------------------

export const SetSeriesInviteesSchema = z
  .object({
    ...callUpChoice,
    /** One reason for every session whose call-up went out (ADR 0056 decision 6). */
    revocationReason: revocationReason.optional(),
  })
  .strict()
  .refine((v) => v.inviteesOnly || !v.personIds?.length, {
    message: "personIds must be empty without inviteesOnly",
    path: ["personIds"],
  })
  .openapi("SetSeriesInviteesRequest");
export type SetSeriesInviteesInput = z.input<typeof SetSeriesInviteesSchema>;

export const SeriesInviteesQuerySchema = z.object({
  /** The grid's page: sessions starting after this one (keyset by start). */
  cursor: z.uuid().optional(),
  /** The next page of people (INVITEES_MAX each), after this person. */
  personCursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(32).default(SERIES_GRID_SESSIONS),
});

export const SeriesInviteesSchema = z
  .object({
    seriesId: z.uuid(),
    /** False: the groups' players are called up, and none of their guests. */
    inviteesOnly: z.boolean(),
    /** Who joins the groups is called up too; false: only those picked (ADR 0101). */
    followsGroups: z.boolean().optional(),
    /** The groups' participants and the series' guests: the grid's rows. */
    people: z.array(
      z.object({
        person: PersonSummarySchema,
        /** On the series' list. */
        inSeries: z.boolean(),
        guest: z.boolean(),
      }),
    ),
    /** The coming sessions (the grid's columns). */
    sessions: z.array(
      z.object({
        activityId: z.uuid(),
        startsAt: z.iso.datetime({ offset: true }),
        status: z.string(),
        callUpSentAt: z.iso.datetime({ offset: true }).nullable(),
        /** When it will go out, while it has not (ADR 0101 decision 5). */
        callUpGoesOutAt: z.iso.datetime({ offset: true }).nullable().optional(),
        /** Whether changes now tell people. */
        announced: z.boolean().optional(),
        /** Detached sessions keep their own call-up (ADR 0034). */
        detached: z.boolean(),
        inviteesOnly: z.boolean(),
        /** Per person: called up, and the session's own override if any. */
        cells: z.array(
          z.object({
            personId: z.uuid(),
            calledUp: z.boolean(),
            override: z.enum(["added", "removed"]).nullable(),
          }),
        ),
      }),
    ),
    nextCursor: z.uuid().nullable(),
    /** More people after this one (a section's series can reach a thousand). */
    nextPersonCursor: z.uuid().nullable().optional(),
  })
  .openapi("SeriesInvitees");
export type SeriesInvitees = z.infer<typeof SeriesInviteesSchema>;

/** Whom a leader can call up besides the group's own (ADR 0101 decision 2). */
export const CallablePeopleQuerySchema = z.object({
  /** Part of a name. */
  q: z.string().trim().min(1).max(60).optional(),
  /** Also these people, chosen before (comma-separated IDs). */
  personIds: z
    .string()
    .max(37 * INVITEES_MAX)
    .transform((v) => v.split(",").filter(Boolean))
    .pipe(z.array(z.uuid()).max(INVITEES_MAX))
    .optional(),
});
export const CallablePeopleSchema = z
  .object({
    /** Active members of the club who neither take part in nor lead the group. */
    items: z.array(z.object({ person: PersonSummarySchema, groups: z.array(groupRef) })),
  })
  .openapi("CallablePeople");
export type CallablePeople = z.infer<typeof CallablePeopleSchema>;

// --- Attendance -------------------------------------------------------------------

/** A grant rule a session does not meet (country pack; codes, never values). */
export const GrantHintSchema = z
  .object({
    /** e.g. "lok". */
    scheme: z.string(),
    code: z.string(),
  })
  .openapi("GrantHint");
export type GrantHint = z.infer<typeof GrantHintSchema>;

export const AttendanceMarkSchema = z
  .object({
    person: PersonSummarySchema,
    role: z.enum(ATTENDANCE_ROLES),
    status: z.enum(ATTENDANCE_STATUSES).nullable(),
    /** From the answer (attending → present, not attending → excused); not saved until sent. */
    suggested: z.enum(ATTENDANCE_STATUSES).nullable(),
    /** Not a member of the activity's groups on its start. */
    guest: z.boolean(),
    recordedAt: z.iso.datetime({ offset: true }).nullable(),
    correctedReason: z.string().nullable(),
    /** The part of the group they belong to (P3.23). */
    partId: z.uuid().optional(),
  })
  .openapi("AttendanceMark");
export type AttendanceMark = z.infer<typeof AttendanceMarkSchema>;

export const AttendanceQuerySchema = z.object({
  /** Only the people of this group and the groups below it (a section's activity, team by team). */
  groupId: z.uuid().optional(),
});

export const AttendanceSchema = z
  .object({
    activityId: z.uuid(),
    /** Past the club's lock: only club managers and registrars correct, with a reason. */
    locked: z.boolean(),
    /** Not open yet (more than an hour before the start) or cancelled. */
    open: z.boolean(),
    canRecord: z.boolean(),
    canCorrect: z.boolean(),
    participants: z.array(AttendanceMarkSchema),
    leaders: z.array(AttendanceMarkSchema),
    /** The groups' parts in order (P3.23), for lists divided by them. */
    parts: z.array(z.object({ id: z.uuid(), name: z.string() })).optional(),
    /**
     * The list holds only the people of the groups the viewer leads (a
     * section's activity, ADR 0101 decision 8): nobody else can be marked.
     */
    ownGroupsOnly: z.boolean().optional(),
    /** Protected people on the list (the app blocks screenshots while it shows them). */
    hasProtected: z.boolean(),
    /** Grant rules the session does not meet, for the leaders (empty when none apply). */
    hints: z.array(GrantHintSchema),
    /**
     * What `open`, `locked`, `canRecord` and `canCorrect` come from
     * (`attendanceWindow`), for a phone that shows the sheet later without a
     * network (P3.34). The API still decides.
     */
    window: z
      .object({
        startsAt: z.iso.datetime({ offset: true }),
        lockDays: z.number().int(),
        cancelled: z.boolean(),
        /** The viewer records while it is open. */
        mayRecord: z.boolean(),
        /** The viewer corrects once it is locked. */
        mayCorrect: z.boolean(),
      })
      .optional(),
    /**
     * What "Done" tells the parents (P3.33, ADR 0035): only where the club has
     * turned it on, for those who record attendance.
     */
    absenceNotices: z
      .object({
        /** From the start until a day after the end. */
        open: z.boolean(),
        /** Children whose parents would hear that they did not come. */
        toTell: z.number().int(),
        /** Children whose parents heard that, and would hear that they came after all. */
        toCorrect: z.number().int(),
        /** Children whose parents have heard that they did not come. */
        told: z.number().int(),
        /** People on the list who did not come and about whom no parent hears. */
        notReached: z.array(z.uuid()),
      })
      .optional(),
  })
  .openapi("Attendance");
export type Attendance = z.infer<typeof AttendanceSchema>;

/** Parents are told of an absence until this many hours after the end (P3.33). */
export const ABSENCE_NOTICE_HOURS = 24;

export const AttendanceDoneSchema = z
  .object({
    attendance: AttendanceSchema,
    /** Children whose parents are told now that they did not come. */
    told: z.number().int(),
    /** Children whose parents are told now that they came after all. */
    arrived: z.number().int(),
  })
  .openapi("AttendanceDone");
export type AttendanceDone = z.infer<typeof AttendanceDoneSchema>;

export const RecordAttendanceSchema = z
  .object({
    marks: z
      .array(
        z
          .object({
            personId: z.uuid(),
            status: z.enum(ATTENDANCE_STATUSES),
            role: z.enum(ATTENDANCE_ROLES).default("participant"),
            /** When the mark was taken on the device (offline outbox); the newer mark wins. */
            recordedAt: z.iso.datetime({ offset: true }).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(ATTENDANCE_BATCH_MAX),
    /** Required for corrections after the lock; never personal data. */
    correctedReason: z.string().trim().min(1).max(300).optional(),
  })
  .strict()
  .openapi("RecordAttendanceRequest");
export type RecordAttendanceInput = z.input<typeof RecordAttendanceSchema>;

export const RecordAttendanceResultSchema = z
  .object({
    attendance: AttendanceSchema,
    /** Marks not applied because a newer one was already recorded (their current value is in attendance). */
    stale: z.array(z.uuid()),
  })
  .openapi("RecordAttendanceResult");
export type RecordAttendanceResult = z.infer<typeof RecordAttendanceResultSchema>;

export const GroupAttendanceQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type GroupAttendanceQuery = z.infer<typeof GroupAttendanceQuerySchema>;

export const GroupAttendanceSchema = z
  .object({
    timeZone: z.string(),
    /** Days after the start until attendance is locked (P3.34). */
    lockDays: z.number().int().optional(),
    /** Sessions held in the range (not cancelled), with the number present. */
    sessions: z.array(
      z.object({
        activityId: z.uuid(),
        title: z.string(),
        kind: z.string(),
        startsAt: z.iso.datetime({ offset: true }),
        endsAt: z.iso.datetime({ offset: true }),
        recorded: z.boolean(),
        present: z.number().int(),
        leadersPresent: z.number().int(),
        hints: z.array(GrantHintSchema),
        /**
         * How many on the sheet (participants and leaders the viewer may
         * see) have no mark yet (P3.34); null once attendance is locked.
         */
        unmarked: z.number().int().nullable().optional(),
      }),
    ),
    /** Per member of the period (keyset by person). */
    members: z.array(
      z.object({
        person: PersonSummarySchema,
        sessions: z.number().int(),
        present: z.number().int(),
        absent: z.number().int(),
        excused: z.number().int(),
        /** present / sessions with a mark, 0–1 (`attendanceShare`); null without marks. */
        rate: z.number().nullable(),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("GroupAttendance");
export type GroupAttendance = z.infer<typeof GroupAttendanceSchema>;

/**
 * How often somebody came: present of the marks they have, 0–1 (null without
 * any). The one place with the rule (ADR 0102): the group's summary, its grid
 * and the check before invoicing count alike. A session nobody took attendance
 * at, or that the person was not on the list of, has no mark and is not counted.
 */
export function attendanceShare(marks: { present: number; absent: number; excused: number }): {
  /** The sessions that count. */
  counted: number;
  rate: number | null;
} {
  const counted = marks.present + marks.absent + marks.excused;
  return {
    counted,
    rate: counted === 0 ? null : Math.round((marks.present / counted) * 1000) / 1000,
  };
}

/** With fewer marks than this there is nothing to go by (ADR 0102 decision 3). */
export const ATTENDANCE_CHECK_MIN = 5;

/** Whether somebody comes less often than a limit in per cent, by the same share. */
export function attendanceBelow(
  marks: { present: number; absent: number; excused: number },
  limitPercent: number,
): "below" | "enough" | "too_few" {
  const { counted, rate } = attendanceShare(marks);
  if (rate === null || counted < ATTENDANCE_CHECK_MIN) return "too_few";
  // The share has three decimals: compared as whole numbers.
  return Math.round(rate * 1000) < limitPercent * 10 ? "below" : "enough";
}

// --- A group's attendance as a grid (P3.40, ADR 0102) ---------------------------------

/** At most so many people and so many sessions in one answer. */
export const ATTENDANCE_GRID_MAX = 100;

export const AttendanceGridQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
  /** The next page of people. */
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(ATTENDANCE_GRID_MAX).default(ATTENDANCE_GRID_MAX),
  /** The page of sessions before this one, back in time (`olderCursor`). */
  before: z.uuid().optional(),
  sessionLimit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ATTENDANCE_GRID_MAX)
    .default(ATTENDANCE_GRID_MAX),
});
export type AttendanceGridQuery = z.infer<typeof AttendanceGridQuerySchema>;

/** A mark, or `unmarked`: on the session's list, and nobody has marked them. */
export const ATTENDANCE_GRID_MARKS = [...ATTENDANCE_STATUSES, "unmarked"] as const;
export type AttendanceGridMark = (typeof ATTENDANCE_GRID_MARKS)[number];

export const AttendanceGridSchema = z
  .object({
    timeZone: z.string(),
    /** The sessions held (not cancelled), the newest first: the columns. */
    sessions: z.array(
      z.object({
        activityId: z.uuid(),
        title: z.string(),
        kind: z.string(),
        startsAt: z.iso.datetime({ offset: true }),
      }),
    ),
    /** How many were held in the whole range. */
    sessionCount: z.number().int(),
    /** For `before`: there are older sessions in the range. */
    olderCursor: z.uuid().nullable(),
    /** The rows: the group's participants by name, then the guests. */
    people: z.array(
      z.object({
        person: PersonSummarySchema,
        /** In the group as a guest only, or from outside it and called up or there. */
        guest: z.boolean(),
        /** The marks in the whole range, not only in these sessions. */
        present: z.number().int(),
        absent: z.number().int(),
        excused: z.number().int(),
        /** `attendanceShare` of the three; null without marks. */
        rate: z.number().nullable(),
        /** One for each session, in its order; null: not on that session's list. */
        marks: z.array(z.enum(ATTENDANCE_GRID_MARKS).nullable()),
      }),
    ),
    nextCursor: z.uuid().nullable(),
    /** Protected people among them (the app blocks screenshots while it shows them). */
    hasProtected: z.boolean(),
  })
  .openapi("AttendanceGrid");
export type AttendanceGrid = z.infer<typeof AttendanceGridSchema>;
