// SPDX-License-Identifier: AGPL-3.0-only
// Sponsors (P3.12): who supports the club, what was agreed, what is to be
// invoiced and when, and where the logos show. Nothing here counts views or
// taps, and no answer names a person of the member register.

import { z } from "../zod.ts";
import { PICTURE_CONTENT_TYPES, PICTURE_MAX_BYTES } from "./pictures.ts";
import { PageQuerySchema } from "./responses.ts";

export const SPONSOR_LIMITS = {
  /** Sponsors a club keeps, archived ones included. */
  sponsors: 500,
  agreements: 50,
  instalments: 36,
  /** Uploads of logos per club in a day (against abuse). */
  logoUploadsPerDay: 60,
} as const;

/** Those who manage sponsors are told this many days before an agreement ends. */
export const SPONSOR_REMINDER_DAYS = 60;
/** A private donor is deleted this long after their last agreement ended. */
export const PRIVATE_DONOR_RETENTION_MONTHS = 24;

export const SPONSOR_KINDS = ["company", "private"] as const;
export type SponsorKind = (typeof SPONSOR_KINDS)[number];

/** Lines of business. The list may grow (ADR 0029). */
export const SPONSOR_BUSINESSES = [
  "building",
  "food",
  "restaurant",
  "shop",
  "transport",
  "vehicles",
  "energy",
  "bank_insurance",
  "property",
  "it_media",
  "health",
  "sport",
  "travel",
  "industry",
  "farming",
  "education_culture",
  "public_sector",
  "alcohol",
  "gambling",
  "tobacco",
  "loans",
  "other",
] as const;
export type SponsorBusiness = (typeof SPONSOR_BUSINESSES)[number];

/**
 * Advertisements that may not be aimed at children (decision 4): never on
 * the public pages, nor where a group's members are children.
 * `app.sponsor_agreements_now` has the same list.
 */
export const RESTRICTED_BUSINESSES = ["alcohol", "gambling", "tobacco", "loans"] as const;
export const isRestrictedBusiness = (business: string): boolean =>
  (RESTRICTED_BUSINESSES as readonly string[]).includes(business);

/** In order: the first is the largest. */
export const SPONSOR_LEVELS = ["main", "partner", "supporter"] as const;
export type SponsorLevel = (typeof SPONSOR_LEVELS)[number];

export const SPONSOR_PLACEMENTS = ["public_page", "app_club", "app_group"] as const;
export type SponsorPlacement = (typeof SPONSOR_PLACEMENTS)[number];

/** `ended`: ended before its last day. */
export const SPONSOR_AGREEMENT_STATUSES = ["draft", "active", "ended"] as const;
export type SponsorAgreementStatus = (typeof SPONSOR_AGREEMENT_STATUSES)[number];

/** What an agreement's dates and status make of it today. */
export const SPONSOR_AGREEMENT_STATES = ["draft", "coming", "running", "over"] as const;
export type SponsorAgreementState = (typeof SPONSOR_AGREEMENT_STATES)[number];
export function agreementState(
  a: { status: SponsorAgreementStatus; startsOn: string; endsOn: string },
  today: string,
): SponsorAgreementState {
  if (a.status === "draft") return "draft";
  if (a.status === "ended" || a.endsOn < today) return "over";
  return a.startsOn > today ? "coming" : "running";
}

/**
 * The first day and the last day of the agreement that takes over: from the
 * day after, for as long as before (whole years and months stay whole).
 */
export function renewedDates(a: { startsOn: string; endsOn: string }): {
  startsOn: string;
  endsOn: string;
} {
  const next = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const from = new Date(`${a.startsOn}T00:00:00Z`);
  const after = next(a.endsOn);
  if (from.getUTCDate() === after.getUTCDate()) {
    const months =
      (after.getUTCFullYear() - from.getUTCFullYear()) * 12 +
      after.getUTCMonth() -
      from.getUTCMonth();
    // The first of a month, or a day that every month has.
    if (from.getUTCDate() <= 28) {
      const end = new Date(
        Date.UTC(after.getUTCFullYear(), after.getUTCMonth() + months, after.getUTCDate() - 1),
      );
      return { startsOn: iso(after), endsOn: iso(end) };
    }
  }
  const length = Date.parse(`${a.endsOn}T00:00:00Z`) - Date.parse(`${a.startsOn}T00:00:00Z`);
  return { startsOn: iso(after), endsOn: iso(new Date(after.getTime() + length)) };
}

const text = (max: number) => z.string().trim().min(1).max(max);
const day = z.iso.date();
const amount = z.int().min(1).max(100_000_000_000);

/** `https` only: entered by the club, opened by whoever taps the logo. */
export const SponsorWebsiteSchema = z
  .url({ protocol: /^https$/, hostname: z.regexes.domain })
  .max(300);

// --- The register -----------------------------------------------------------

export const SponsorParamsSchema = z.object({ clubId: z.uuid(), sponsorId: z.uuid() });
export const SponsorAgreementParamsSchema = z.object({ clubId: z.uuid(), agreementId: z.uuid() });

export const SponsorLogoSchema = z
  .object({
    id: z.uuid(),
    /** Longest side at most 128 and 512 px. */
    small: z.url(),
    large: z.url(),
    /** Of the large one: a client keeps room for it before it has come. */
    width: z.int(),
    height: z.int(),
  })
  .openapi("SponsorLogo");
export type SponsorLogo = z.infer<typeof SponsorLogoSchema>;

export const SponsorInstalmentSchema = z
  .object({
    id: z.uuid(),
    dueOn: day,
    amountMinor: z.int(),
    /** The day the treasurer said that it is invoiced; it can no longer be changed. */
    handledOn: day.nullable(),
  })
  .openapi("SponsorInstalment");
export type SponsorInstalment = z.infer<typeof SponsorInstalmentSchema>;

export const SponsorAgreementSchema = z
  .object({
    id: z.uuid(),
    sponsorId: z.uuid(),
    /** Null: for the whole club. */
    group: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    level: z.enum(SPONSOR_LEVELS),
    startsOn: day,
    endsOn: day,
    amountMinor: z.int().nullable(),
    currency: z.string(),
    inKind: z.string().nullable(),
    promised: z.string().nullable(),
    placements: z.array(z.enum(SPONSOR_PLACEMENTS)),
    status: z.enum(SPONSOR_AGREEMENT_STATUSES),
    state: z.enum(SPONSOR_AGREEMENT_STATES),
    instalments: z.array(SponsorInstalmentSchema),
    /** The signed agreement; `ready` when it has been checked for viruses. */
    document: z.object({ id: z.uuid(), name: z.string(), ready: z.boolean() }).nullable(),
  })
  .openapi("SponsorAgreement");
export type SponsorAgreement = z.infer<typeof SponsorAgreementSchema>;

const sponsorShape = {
  id: z.uuid(),
  kind: z.enum(SPONSOR_KINDS),
  name: z.string(),
  business: z.enum(SPONSOR_BUSINESSES),
  website: z.string().nullable(),
  archived: z.boolean(),
  /** A private donor agreed to be shown; a company needs not. */
  donorAgreed: z.boolean(),
  logo: SponsorLogoSchema.nullable(),
};
export const SponsorSummarySchema = z
  .object({
    ...sponsorShape,
    /** The agreement that runs now, else the next one, else the latest. */
    agreement: SponsorAgreementSchema.pick({
      id: true,
      group: true,
      level: true,
      startsOn: true,
      endsOn: true,
      state: true,
    }).nullable(),
    /** What has fallen due and is not invoiced yet; null: nothing. */
    toInvoice: z.object({ amountMinor: z.int(), currency: z.string() }).nullable(),
  })
  .openapi("SponsorSummary");
export type SponsorSummary = z.infer<typeof SponsorSummarySchema>;

/** The club's own names for the levels; null: the product's. */
export const SponsorLevelNamesSchema = z
  .object({
    main: text(40).nullable(),
    partner: text(40).nullable(),
    supporter: text(40).nullable(),
  })
  .openapi("SponsorLevelNames");
export type SponsorLevelNames = z.infer<typeof SponsorLevelNamesSchema>;

export const SPONSOR_LOGO_BACKGROUNDS = ["light", "dark"] as const;
export type SponsorLogoBackground = (typeof SPONSOR_LOGO_BACKGROUNDS)[number];
/** An upload that is not the logo yet, or that failed. */
const uploadState = z.enum(["uploading", "processing", "failed"]).nullable();

export const SponsorSchema = z
  .object({
    ...sponsorShape,
    note: z.string().nullable(),
    /** For a dark background; without one the light logo stands on white. */
    darkLogo: SponsorLogoSchema.nullable(),
    logoUploads: z.object({ light: uploadState, dark: uploadState }),
    levelNames: SponsorLevelNamesSchema,
    /** The newest first. */
    agreements: z.array(SponsorAgreementSchema),
  })
  .openapi("Sponsor");
export type Sponsor = z.infer<typeof SponsorSchema>;

export const SponsorQuerySchema = PageQuerySchema.extend({
  archived: z.enum(["true", "false"]).default("false"),
});
export type SponsorQuery = z.infer<typeof SponsorQuerySchema>;
export const SponsorPageSchema = z
  .object({
    items: z.array(SponsorSummarySchema),
    nextCursor: z.uuid().nullable(),
    levelNames: SponsorLevelNamesSchema,
  })
  .openapi("SponsorPage");
export type SponsorPage = z.infer<typeof SponsorPageSchema>;

export const CreateSponsorSchema = z
  .object({
    kind: z.enum(SPONSOR_KINDS).default("company"),
    name: text(100),
    business: z.enum(SPONSOR_BUSINESSES).default("other"),
    website: SponsorWebsiteSchema.nullable().default(null),
    note: text(2000).nullable().default(null),
    donorAgreed: z.boolean().default(false),
  })
  .strict()
  .openapi("CreateSponsor");
export type CreateSponsorInput = z.input<typeof CreateSponsorSchema>;

export const UpdateSponsorSchema = z
  .object({
    kind: z.enum(SPONSOR_KINDS).optional(),
    name: text(100).optional(),
    business: z.enum(SPONSOR_BUSINESSES).optional(),
    website: SponsorWebsiteSchema.nullable().optional(),
    note: text(2000).nullable().optional(),
    donorAgreed: z.boolean().optional(),
    /** Archived: nowhere shown, and out of the list; nothing is deleted. */
    archived: z.boolean().optional(),
  })
  .strict()
  .openapi("UpdateSponsor");
export type UpdateSponsorInput = z.input<typeof UpdateSponsorSchema>;

// --- Agreements ---------------------------------------------------------------

const NewInstalmentSchema = z.object({ dueOn: day, amountMinor: amount }).strict();
const agreementShape = {
  groupId: z.uuid().nullable(),
  level: z.enum(SPONSOR_LEVELS),
  startsOn: day,
  endsOn: day,
  /** In the club's currency; null: goods and services only. */
  amountMinor: amount.nullable(),
  inKind: text(1000).nullable(),
  promised: text(2000).nullable(),
  placements: z.array(z.enum(SPONSOR_PLACEMENTS)).max(SPONSOR_PLACEMENTS.length),
  status: z.enum(SPONSOR_AGREEMENT_STATUSES),
  /**
   * What is still to be invoiced, and when: with what is invoiced already it
   * is the amount. Empty, with nothing invoiced: not decided.
   */
  instalments: z.array(NewInstalmentSchema).max(SPONSOR_LIMITS.instalments),
};
export const CreateSponsorAgreementSchema = z
  .object({
    ...agreementShape,
    sponsorId: z.uuid(),
    groupId: agreementShape.groupId.default(null),
    amountMinor: agreementShape.amountMinor.default(null),
    inKind: agreementShape.inKind.default(null),
    promised: agreementShape.promised.default(null),
    placements: agreementShape.placements.default([]),
    status: agreementShape.status.default("draft"),
    instalments: agreementShape.instalments.default([]),
  })
  .strict()
  .openapi("CreateSponsorAgreement");
export type CreateSponsorAgreementInput = z.input<typeof CreateSponsorAgreementSchema>;

export const UpdateSponsorAgreementSchema = z
  .object(agreementShape)
  .partial()
  .strict()
  .openapi("UpdateSponsorAgreement");
export type UpdateSponsorAgreementInput = z.input<typeof UpdateSponsorAgreementSchema>;

/** `count` equal parts (the first takes the öre left over), evenly over the period. */
export function splitInstalments(
  a: { startsOn: string; endsOn: string; amountMinor: number },
  count: number,
): { dueOn: string; amountMinor: number }[] {
  const from = Date.parse(`${a.startsOn}T00:00:00Z`);
  const days = Math.round((Date.parse(`${a.endsOn}T00:00:00Z`) - from) / 86_400_000) + 1;
  const part = Math.floor(a.amountMinor / count);
  return Array.from({ length: count }, (_, i) => ({
    dueOn: new Date(from + Math.floor((days * i) / count) * 86_400_000).toISOString().slice(0, 10),
    amountMinor: i === 0 ? a.amountMinor - part * (count - 1) : part,
  }));
}

/** What is to be invoiced, the earliest first. The states may grow (ADR 0029). */
export const SPONSOR_INSTALMENT_STATES = ["due", "coming", "handled"] as const;
export type SponsorInstalmentState = (typeof SPONSOR_INSTALMENT_STATES)[number];
export const SponsorInstalmentQuerySchema = PageQuerySchema.extend({
  /** True: those that are invoiced, the latest first. */
  handled: z.enum(["true", "false"]).default("false"),
});
export type SponsorInstalmentQuery = z.infer<typeof SponsorInstalmentQuerySchema>;
export const SponsorInstalmentPageSchema = z
  .object({
    items: z.array(
      SponsorInstalmentSchema.extend({
        currency: z.string(),
        state: z.enum(SPONSOR_INSTALMENT_STATES),
        agreementId: z.uuid(),
        sponsor: z.object({ id: z.uuid(), name: z.string() }),
        group: z.object({ id: z.uuid(), name: z.string() }).nullable(),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("SponsorInstalmentPage");
export type SponsorInstalmentPage = z.infer<typeof SponsorInstalmentPageSchema>;

export const SponsorInstalmentParamsSchema = z.object({
  clubId: z.uuid(),
  instalmentId: z.uuid(),
});
export const HandleSponsorInstalmentSchema = z
  .object({ handled: z.boolean() })
  .strict()
  .openapi("HandleSponsorInstalment");
export type HandleSponsorInstalmentInput = z.infer<typeof HandleSponsorInstalmentSchema>;

// --- The logo and the agreement's file ----------------------------------------

export const StartSponsorLogoUploadSchema = z
  .object({
    background: z.enum(SPONSOR_LOGO_BACKGROUNDS).default("light"),
    contentType: z.enum(PICTURE_CONTENT_TYPES),
    size: z.int().min(1).max(PICTURE_MAX_BYTES),
  })
  .strict()
  .openapi("StartSponsorLogoUpload");
export type StartSponsorLogoUploadInput = z.input<typeof StartSponsorLogoUploadSchema>;
export const SponsorLogoUploadedSchema = z
  .object({ pictureId: z.uuid() })
  .strict()
  .openapi("SponsorLogoUploaded");
export const SponsorLogoQuerySchema = z.object({
  background: z.enum(SPONSOR_LOGO_BACKGROUNDS).default("light"),
});

export const StartSponsorDocumentUploadSchema = z
  .object({ fileName: text(200), size: z.int().min(1) })
  .strict()
  .openapi("StartSponsorDocumentUpload");
export type StartSponsorDocumentUploadInput = z.input<typeof StartSponsorDocumentUploadSchema>;
export const SponsorDocumentUploadedSchema = z
  .object({ documentId: z.uuid(), versionId: z.uuid() })
  .strict()
  .openapi("SponsorDocumentUploaded");

/** The room a logo has, by level: the largest sponsors get the largest (decision 2). */
const LOGO_ROOM = { main: [176, 88], partner: [128, 64], supporter: [96, 48] } as const;
/** How large a logo is drawn, in CSS pixels: said in the page, so that nothing moves. */
export function sponsorLogoSize(
  level: SponsorLevel,
  logo: { width: number; height: number },
): { width: number; height: number } {
  const [w, h] = LOGO_ROOM[level];
  const scale = Math.min(w / logo.width, h / logo.height);
  return {
    width: Math.max(1, Math.round(logo.width * scale)),
    height: Math.max(1, Math.round(logo.height * scale)),
  };
}

// --- Shown --------------------------------------------------------------------

export const ShownSponsorsQuerySchema = z.object({ groupId: z.uuid().optional() });
export type ShownSponsorsQuery = z.infer<typeof ShownSponsorsQuerySchema>;
/** Decision 3: empty for a child, for an unknown age and for whoever acts for a child. */
export const ShownSponsorsSchema = z
  .object({
    items: z.array(
      z
        .object({
          name: z.string(),
          website: z.string().nullable(),
          level: z.enum(SPONSOR_LEVELS),
          logo: SponsorLogoSchema.nullable(),
          darkLogo: SponsorLogoSchema.nullable(),
        })
        .strict(),
    ),
  })
  .openapi("ShownSponsors");
export type ShownSponsors = z.infer<typeof ShownSponsorsSchema>;
export type ShownSponsor = ShownSponsors["items"][number];
