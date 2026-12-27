// SPDX-License-Identifier: AGPL-3.0-only
// Personal data breaches (P3.31 part C, ADR 0091): the club's record of what
// happened, the 72 hours to tell the authority, and whom else to tell.
// Laganda sends nothing to the authority: it writes the text. What people
// write is sealed (ADR 0032); lists and notices never carry it.

import { z } from "../zod.ts";
import { type PrivacyAuthority, PrivacyAuthoritySchema } from "./cases.ts";

/** What kinds of data it was about: what the authority asks, and what the risk follows from. */
export const BREACH_DATA_KINDS = [
  "names_contact",
  "identity_numbers",
  "health",
  "children",
  "protected_identity",
  "finance",
  "login",
  "pictures",
  "messages",
  "other",
] as const;
export type BreachDataKind = (typeof BREACH_DATA_KINDS)[number];

/** `none`: unlikely to be a risk to anybody; `high`: those affected are told too. */
export const BREACH_RISKS = ["unknown", "none", "risk", "high"] as const;
export type BreachRisk = (typeof BREACH_RISKS)[number];
/** Telling the authority, or the people: not decided, done, or not needed (with the reason). */
export const BREACH_TELLING = ["undecided", "told", "not_needed"] as const;
export type BreachTelling = (typeof BREACH_TELLING)[number];
/** `operator`: whoever runs the installation told the club (part D). */
export const BREACH_SOURCES = ["club", "operator"] as const;
export type BreachSource = (typeof BREACH_SOURCES)[number];
export const BREACH_STATES = ["open", "closed"] as const;
export type BreachState = (typeof BREACH_STATES)[number];

export const BREACH_TEXT_MAX = 4000;
/** Reminded when this many hours are left, and again this often after the last one. */
export const BREACH_REMINDER_HOURS = 24;
/** Kept after it is closed. */
export const BREACH_RETENTION_YEARS = 5;
/** Open ones a club can have: more is a mistake or a test. */
export const BREACHES_OPEN_MAX = 50;

const time = z.iso.datetime({ offset: true });
const text = z.string().trim().max(BREACH_TEXT_MAX).nullable();

export const BreachParamsSchema = z.object({ clubId: z.uuid(), breachId: z.uuid() });
export type BreachParams = z.infer<typeof BreachParamsSchema>;

/** The least that starts the clock: what happened, and when the club got to know. */
export const RecordBreachSchema = z
  .object({
    what: z.string().trim().min(1).max(BREACH_TEXT_MAX),
    /** When somebody in the club got to know: the 72 hours count from here. */
    knownAt: time,
  })
  .strict()
  .openapi("RecordPrivacyBreach");
export type RecordBreachInput = z.input<typeof RecordBreachSchema>;

/** The facts and the assessment of the risk; what is left out stays as it is. */
export const UpdateBreachSchema = z
  .object({
    what: z.string().trim().min(1).max(BREACH_TEXT_MAX),
    happenedAt: time.nullable(),
    knownAt: time,
    dataKinds: z.array(z.enum(BREACH_DATA_KINDS)).max(BREACH_DATA_KINDS.length),
    peopleCount: z.number().int().min(0).max(10_000_000).nullable(),
    consequences: text,
    measures: text,
    risk: z.enum(BREACH_RISKS),
  })
  .partial()
  .strict()
  .openapi("UpdatePrivacyBreach");
export type UpdateBreachInput = z.input<typeof UpdateBreachSchema>;

/** What was done about the authority or the people. `not_needed`, and telling late, need the reason. */
export const TellBreachSchema = z
  .object({
    who: z.enum(["authority", "people"]),
    status: z.enum(BREACH_TELLING),
    /** When it was done; now if left out. */
    at: time.optional(),
    reason: z.string().trim().min(1).max(BREACH_TEXT_MAX).nullable().default(null),
  })
  .strict()
  .openapi("TellPrivacyBreach");
export type TellBreachInput = z.input<typeof TellBreachSchema>;

const row = {
  id: z.uuid(),
  reference: z.string(),
  source: z.enum(BREACH_SOURCES),
  state: z.enum(BREACH_STATES),
  risk: z.enum(BREACH_RISKS),
  authority: z.enum(BREACH_TELLING),
  people: z.enum(BREACH_TELLING),
  knownAt: time,
  /** The last hour to tell the authority. */
  dueAt: time,
  /** Past it, and nothing is decided about the authority. */
  late: z.boolean(),
  closedAt: time.nullable(),
};
export const BreachSummarySchema = z.object(row).openapi("PrivacyBreachSummary");
export type BreachSummary = z.infer<typeof BreachSummarySchema>;
export const BreachPageSchema = z
  .object({ items: z.array(BreachSummarySchema), nextCursor: z.uuid().nullable() })
  .openapi("PrivacyBreachPage");
export type BreachPage = z.infer<typeof BreachPageSchema>;
export const BreachesQuerySchema = z.object({
  state: z.enum(BREACH_STATES).default("open"),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type BreachesQuery = z.infer<typeof BreachesQuerySchema>;

const operatorText = z.object({ title: z.string(), body: z.string() });
export const BreachSchema = z
  .object({
    ...row,
    what: z.string().nullable(),
    happenedAt: time.nullable(),
    dataKinds: z.array(z.enum(BREACH_DATA_KINDS)),
    peopleCount: z.number().int().nullable(),
    consequences: z.string().nullable(),
    measures: z.string().nullable(),
    authorityAt: time.nullable(),
    authorityReason: z.string().nullable(),
    peopleAt: time.nullable(),
    peopleReason: z.string().nullable(),
    /** What whoever runs the installation wrote, in the reader's language (Markdown). */
    fromOperator: operatorText.nullable(),
    /** The authority of the club's country, and how long the club has. */
    authorityContact: PrivacyAuthoritySchema.extend({
      hours: z.number().int(),
    }),
    /** What is still to do before it can be closed. */
    missing: z.array(z.enum(["risk", "authority", "people"])),
  })
  .openapi("PrivacyBreach");
export type PrivacyBreach = z.infer<typeof BreachSchema>;
export type BreachAuthority = PrivacyAuthority & { hours: number };

export const BREACH_LETTERS = ["authority", "people"] as const;
export type BreachLetter = (typeof BREACH_LETTERS)[number];
export const BreachLetterParamsSchema = BreachParamsSchema.extend({
  letter: z.enum(BREACH_LETTERS),
});

/** What is left to decide before a breach is closed; the risk decides who is told. */
export function breachMissing(b: {
  risk: BreachRisk;
  authority: BreachTelling;
  people: BreachTelling;
}): ("risk" | "authority" | "people")[] {
  return [
    ...(b.risk === "unknown" ? (["risk"] as const) : []),
    ...(b.authority === "undecided" ? (["authority"] as const) : []),
    // Only a high risk obliges the club to tell the people.
    ...(b.risk === "high" && b.people === "undecided" ? (["people"] as const) : []),
  ];
}
