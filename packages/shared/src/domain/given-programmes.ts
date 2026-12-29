// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes given by a leader (P3.38 part B, ADR 0100;
// docs/dpia-my-training.md, section 12): to a team, or to one person. Whoever
// adds one gets a copy of their own, which never changes by itself. Nothing
// here can say who has not added a programme or done a session of it.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import { PageQuerySchema } from "./responses.ts";
import { CHAT_REPORT_REASONS } from "./safeguarding.ts";
import {
  ProgrammeContentSchema,
  type ProgrammeSession,
  TrainingMediaSchema,
} from "./training-programmes.ts";

/** The text somebody agrees to when they add one for them alone (`consentTexts.person_programme`). */
export const PERSON_PROGRAMME_TEXT_VERSION = 1;

export const GIVEN_PROGRAMME_LIMITS = {
  /** What a team has at the same time. */
  perTeam: 50,
  /** What a leader has given one person in a group. */
  perPerson: 10,
  /** The leader sees how many added it from this many people. */
  addedMin: 5,
  /** One for a team goes after this. */
  teamMonths: 12,
  /** One for one person goes when it is not answered. */
  personDays: 30,
  /** The writer reads one for one person this long after its last planned session. */
  writerMonths: 12,
  /** A report is kept this long after it was closed. */
  reportMonths: 12,
} as const;

/**
 * How many weeks a programme is planned for: at least one. The writer's last
 * day is counted from it, never from what was done, which would tell them.
 */
export const plannedWeeks = (content: { sessions: readonly Pick<ProgrammeSession, "week">[] }) =>
  Math.max(1, ...content.sessions.map((s) => s.week ?? 1));

/** What decides whether somebody opens a given programme, asked anew at every request. */
export interface GivenProgrammeFacts {
  /** For one person, not for a team. */
  toOne: boolean;
  /** Reported, and not judged yet; or with somebody else (the police). */
  hidden: boolean;
  /** The group is not archived and is one that leaders train. */
  groupOpen: boolean;
  /** The club lets leaders write for one person. */
  switchOn: boolean;
  /** The one it is for takes part in the group. */
  participates: boolean;
  /** The club lets the writer do so, in this group, now. */
  authorWrites: boolean;
  /** The writer's last day has been. */
  expired: boolean;
}
export interface GivenProgrammeViewer {
  /** Is one it is for (takes part in the team), or a guardian who sees such a person's training. */
  recipient: boolean;
  author: boolean;
  leads: boolean;
  /** Manages the club's training library. */
  manages: boolean;
}

/** The same rule as app.given_programme_opens() (migration 0211); a test compares them. */
export function opensGiven(facts: GivenProgrammeFacts, viewer: GivenProgrammeViewer): boolean {
  if (facts.hidden || !facts.groupOpen) return false;
  if (!facts.toOne) return viewer.recipient || viewer.leads || viewer.manages;
  if (!facts.switchOn || !facts.participates || !facts.authorWrites) return false;
  return viewer.recipient || (viewer.author && !facts.expired);
}

// --- Shown -------------------------------------------------------------------------------------

const at = z.iso.datetime({ offset: true });

const HeadFields = z.object({
  id: z.uuid(),
  clubId: z.uuid(),
  clubName: z.string(),
  groupId: z.uuid(),
  groupName: z.string(),
  /** For one person: only they, the writer and a child's guardians know of it. */
  toOne: z.boolean(),
  title: z.string(),
  sessions: z.number().int(),
  /** Who wrote it; null when the reader may not see the name. */
  author: PersonSummarySchema.nullable(),
  revision: z.number().int(),
  givenAt: at,
  /** When the leader changed it; null: never. */
  changedAt: at.nullable(),
});

/**
 * `new`: not answered. `put_aside`: "Inte nu"; it can still be added.
 * `added`: there is a copy.
 */
export const GIVEN_PROGRAMME_STATES = ["new", "put_aside", "added"] as const;
export type GivenProgrammeState = (typeof GIVEN_PROGRAMME_STATES)[number];

export const MyGivenProgrammesSchema = z
  .object({
    personId: z.uuid(),
    /** Those that are not added, the latest first. */
    items: z.array(
      HeadFields.extend({
        /** One of GIVEN_PROGRAMME_STATES. */
        state: z.string(),
        /** May add it and put it aside: the person, and before 13 a guardian. */
        canAnswer: z.boolean(),
      }),
    ),
  })
  .openapi("MyGivenProgrammes");
export type MyGivenProgrammes = z.infer<typeof MyGivenProgrammesSchema>;

const LeaderFields = z.object({
  /** For a team: how many have added it; null while they are fewer than five. Never who. */
  added: z.number().int().nullable(),
  /** For one person: they have a copy. False says nothing more: not that it was put aside. */
  isAdded: z.boolean().nullable(),
  /** For one person: whom. Only the writer gets it. */
  person: PersonSummarySchema.nullable(),
  /** May change it: who wrote it. */
  canChange: z.boolean(),
  /** May take it back: a team's any of its leaders, one person's its writer. */
  canTakeBack: z.boolean(),
});

export const GivenProgrammePageSchema = z
  .object({
    /** May give one here now. For one person: the club has it on. */
    canGive: z.boolean(),
    items: z.array(HeadFields.extend(LeaderFields.shape)),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("GivenProgrammePage");
export type GivenProgrammePage = z.infer<typeof GivenProgrammePageSchema>;

export const GivenProgrammeSchema = HeadFields.extend(LeaderFields.shape)
  .extend({
    content: ProgrammeContentSchema,
    /** Those that can be shown. One that the content points at and that is missing here is gone. */
    media: z.array(TrainingMediaSchema),
    /** Oneself and one's children, when it is for them. */
    people: z.array(
      z.object({
        personId: z.uuid(),
        /** One of GIVEN_PROGRAMME_STATES. */
        state: z.string(),
        canAnswer: z.boolean(),
        /** Their copy. */
        programmeId: z.uuid().nullable(),
        /** The leader has changed it since: adding it again changes the copy. */
        newer: z.boolean(),
      }),
    ),
    /** The text to agree to when it is added (`consentTexts.person_programme`); null for a team's. */
    textVersion: z.number().int().nullable(),
    canReport: z.boolean(),
  })
  .openapi("GivenProgramme");
export type GivenProgramme = z.infer<typeof GivenProgrammeSchema>;

// --- Sent --------------------------------------------------------------------------------------

export const GiveProgrammeSchema = z
  .object({
    /** Made by the client: sent again, it answers with the one already given. */
    clientId: z.uuid(),
    content: ProgrammeContentSchema,
  })
  .strict()
  .openapi("GiveProgrammeRequest");
export type GiveProgrammeInput = z.input<typeof GiveProgrammeSchema>;

export const GivePersonProgrammeSchema = GiveProgrammeSchema.extend({ personId: z.uuid() })
  .strict()
  .openapi("GivePersonProgrammeRequest");
export type GivePersonProgrammeInput = z.input<typeof GivePersonProgrammeSchema>;

export const UpdateGivenProgrammeSchema = z
  .object({
    /** The one that was changed: another since then answers `given_programme_changed`. */
    revision: z.number().int().positive(),
    content: ProgrammeContentSchema,
  })
  .strict()
  .openapi("UpdateGivenProgrammeRequest");
export type UpdateGivenProgrammeInput = z.input<typeof UpdateGivenProgrammeSchema>;

export const AddGivenProgrammeSchema = z
  .object({
    /** For whom; oneself by default. */
    personId: z.uuid().optional(),
    /** The one that was read: another since then answers `given_programme_changed`. */
    revision: z.number().int().positive(),
    /** For one person: the text that was agreed to. */
    textVersion: z.number().int().positive().optional(),
  })
  .strict()
  .openapi("AddGivenProgrammeRequest");
export type AddGivenProgrammeInput = z.infer<typeof AddGivenProgrammeSchema>;

export const GivenProgrammeParamsSchema = z.object({ givenProgrammeId: z.uuid() });

// --- Pictures and films others have --------------------------------------------------------------

export const GivenMediaPageSchema = z
  .object({ items: z.array(TrainingMediaSchema), nextCursor: z.uuid().nullable() })
  .openapi("GivenMediaPage");
export type GivenMediaPage = z.infer<typeof GivenMediaPageSchema>;

// --- "Anmäl" -----------------------------------------------------------------------------------

/** `shows_person`: oneself or one's child is in a picture or film. */
export const GIVEN_REPORT_REASONS = [...CHAT_REPORT_REASONS, "shows_person"] as const;
export type GivenReportReason = (typeof GIVEN_REPORT_REASONS)[number];
const REPORT_NOTE_MAX = 1000;

export const ReportGivenProgrammeSchema = z
  .object({
    reason: z.enum(GIVEN_REPORT_REASONS),
    note: z.string().trim().max(REPORT_NOTE_MAX).nullish(),
  })
  .strict()
  .openapi("ReportGivenProgrammeRequest");
export type ReportGivenProgrammeInput = z.infer<typeof ReportGivenProgrammeSchema>;

/**
 * `no_action`: shown again. `media_removed`: the pictures and films are gone
 * for everybody, the text is shown again. `programme_removed`: all of it is
 * gone, the copies too. `referred`: stays hidden and kept until the report goes.
 */
export const GIVEN_REPORT_OUTCOMES = [
  "no_action",
  "media_removed",
  "programme_removed",
  "referred",
] as const;
export type GivenReportOutcome = (typeof GIVEN_REPORT_OUTCOMES)[number];

export const GivenProgrammeReportSchema = z
  .object({
    id: z.uuid(),
    /** Null when the leader's own is gone: a copy was reported. */
    groupId: z.uuid().nullable(),
    toOne: z.boolean(),
    reporter: PersonSummarySchema.nullable(),
    reported: PersonSummarySchema.nullable(),
    /** One of GIVEN_REPORT_REASONS. */
    reason: z.string(),
    note: z.string().nullable(),
    writtenAt: at,
    status: z.string(),
    /** One of GIVEN_REPORT_OUTCOMES. */
    outcome: z.string().nullable(),
    outcomeNote: z.string().nullable(),
    createdAt: at,
    closedAt: at.nullable(),
  })
  .openapi("GivenProgrammeReport");
export type GivenProgrammeReport = z.infer<typeof GivenProgrammeReportSchema>;

export const GivenProgrammeReportDetailSchema = GivenProgrammeReportSchema.extend({
  /** As it was when it was reported. */
  content: ProgrammeContentSchema,
  /** Shown until the report is closed, and afterwards while it is `referred`. */
  media: z.array(TrainingMediaSchema),
}).openapi("GivenProgrammeReportDetail");
export type GivenProgrammeReportDetail = z.infer<typeof GivenProgrammeReportDetailSchema>;

export const GivenProgrammeReportsQuerySchema = PageQuerySchema.extend({
  status: z.enum(["open", "closed"]).optional(),
});
export type GivenProgrammeReportsQuery = z.infer<typeof GivenProgrammeReportsQuerySchema>;
export const GivenProgrammeReportPageSchema = z
  .object({ items: z.array(GivenProgrammeReportSchema), nextCursor: z.uuid().nullable() })
  .openapi("GivenProgrammeReportPage");
export type GivenProgrammeReportPage = z.infer<typeof GivenProgrammeReportPageSchema>;
export const GivenProgrammeReportParamsSchema = z.object({
  clubId: z.uuid(),
  reportId: z.uuid(),
});
export const CloseGivenProgrammeReportSchema = z
  .object({
    outcome: z.enum(GIVEN_REPORT_OUTCOMES),
    note: z.string().trim().max(REPORT_NOTE_MAX).nullish(),
  })
  .strict()
  .openapi("CloseGivenProgrammeReportRequest");
export type CloseGivenProgrammeReportInput = z.infer<typeof CloseGivenProgrammeReportSchema>;
