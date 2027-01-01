// SPDX-License-Identifier: AGPL-3.0-only
// Updates of the server from the console (P3.26 part E, ADR 0084): what runs,
// what is newer, and the request that a service on the host carries out. The
// host checks everything again by itself (scripts/server-updates.sh).
import { z } from "../zod.ts";
import { OperatorReasonSchema } from "./note.ts";

/** A release has run on the test server this long before production gets it. */
export const TEST_SERVER_DAYS = 7;
/** The host says how it is every minute; silent for longer than this, it is not there. */
export const HOST_SILENT_MINUTES = 10;
/** Requests and how updates went are deleted after this; there is no personal data in them. */
export const SERVER_UPDATES_RETENTION_MONTHS = 12;

/** The only form of a version that production is updated to. */
export const RELEASE_VERSION = /^v[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$/;

export const UPDATE_RESULTS = ["ok", "rolled_back", "failed"] as const;
export const UPDATE_STATES = [
  "waiting",
  "running",
  ...UPDATE_RESULTS,
  "refused",
  "expired",
] as const;
export const UPDATE_STEPS = ["checking", "images", "backup", "migrating", "starting"] as const;
/** Why the host said no. */
export const UPDATE_REFUSALS = [
  "unknown_release",
  "not_newer",
  "no_images",
  "unsigned",
  "not_tested",
  "on_hold",
  "too_many",
  "not_approved",
  "approval_expired",
] as const;

const time = z.iso.datetime({ offset: true });

const updateOutcome = z.object({
  version: z.string(),
  result: z.enum(UPDATE_RESULTS),
  finishedAt: time,
});

/**
 * A passkey's yes to one version (S.7, ADR 0110), as the browser gives it. Only
 * its form is checked here: the host checks what it says.
 */
const signedPart = z
  .string()
  .max(3000)
  .regex(/^[A-Za-z0-9_-]+$/);
export const ServerUpdateApprovalSchema = z
  .object({
    credentialId: signedPart,
    authenticatorData: signedPart,
    clientData: signedPart,
    signature: signedPart,
    /** In the signed text, to the second. */
    time: z.string().regex(/^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/),
  })
  .strict()
  .openapi("ServerUpdateApproval");
export type ServerUpdateApproval = z.infer<typeof ServerUpdateApprovalSchema>;

/** Whether the host wants a yes, and from which of its own keys. */
export const ServerApprovalSchema = z
  .object({
    on: z.boolean(),
    keys: z.array(
      z.object({
        /** What root called it on the server: whose, and which device. */
        name: z.string(),
        addedAt: z.string(),
        /** The passkey's ID, for the browser to ask for it. */
        id: z.string(),
        fingerprint: z.string(),
      }),
    ),
  })
  .openapi("ServerApproval");
export type ServerApproval = z.infer<typeof ServerApprovalSchema>;

/** What the host writes about a release (ops.host_state.releases). */
export const HostReleaseSchema = z.object({
  version: z.string().regex(RELEASE_VERSION),
  releasedAt: time,
  notes: z.string(),
  migrations: z.number().int(),
  large: z.boolean(),
  signed: z.boolean(),
  testedSince: time.nullable(),
  /** Missing from a host with older scripts. */
  commit: z.string().optional(),
});

export const ServerReleaseSchema = z
  .object({
    version: z.string(),
    releasedAt: time,
    /** Plain text, as whoever made the release wrote it; may be empty. */
    notes: z.string(),
    /** Changes of the database in it, and whether they may take long. */
    migrations: z.number().int(),
    large: z.boolean(),
    /**
     * `ready`: signed, and a week on the test server. `testing`: signed, for
     * an urgent security fix only. `unsigned`: never.
     */
    status: z.enum(["ready", "testing", "unsigned"]),
    /** The commit it is, which an approval names. */
    commit: z.string().nullable(),
    /** When the week is over; null while the test server does not run it. */
    readyFrom: time.nullable(),
  })
  .openapi("ServerRelease");
export type ServerRelease = z.infer<typeof ServerReleaseSchema>;

export const ServerUpdateRequestSchema = z
  .object({
    id: z.uuid(),
    version: z.string(),
    urgent: z.boolean(),
    state: z.enum(UPDATE_STATES),
    /** How far it came. */
    step: z.enum(UPDATE_STEPS).nullable(),
    refusal: z.enum(UPDATE_REFUSALS).nullable(),
    createdAt: time,
    finishedAt: time.nullable(),
  })
  .openapi("ServerUpdateRequest");
export type ServerUpdateRequest = z.infer<typeof ServerUpdateRequestSchema>;

export const ServerUpdatesSchema = z
  .object({
    /** The host's service: off or silent, nothing can be asked for. */
    host: z.object({
      answers: z.boolean(),
      onHold: z.boolean(),
      reportedAt: time.nullable(),
    }),
    server: z.object({
      version: z.string(),
      /** A test server: it follows main by itself, and nothing can be asked for. */
      followsMain: z.boolean(),
      updatedAt: time.nullable(),
      last: updateOutcome.extend({ detail: z.string().nullable() }).nullable(),
    }),
    /** Whether a version needs a passkey's yes. */
    approval: ServerApprovalSchema,
    /** As this server saw it last; null when it knows of none. */
    testServer: z
      .object({
        answers: z.boolean(),
        checkedAt: time,
        version: z.string().nullable(),
        updatedAt: time.nullable(),
        last: updateOutcome.nullable(),
      })
      .nullable(),
    /** Newer than what runs, newest first; empty also when there is no release at all. */
    releases: z.array(ServerReleaseSchema),
    /** The latest request, whether it is over or not. */
    request: ServerUpdateRequestSchema.nullable(),
  })
  .openapi("ServerUpdates");
export type ServerUpdates = z.infer<typeof ServerUpdatesSchema>;

export const RequestServerUpdateSchema = z
  .object({
    version: z.string().regex(RELEASE_VERSION),
    /** Before the week on the test server is over: only for an urgent security fix. */
    urgent: z.boolean().default(false),
    reason: OperatorReasonSchema,
    /** Needed when the host asks for it. */
    approval: ServerUpdateApprovalSchema.optional(),
  })
  .strict()
  .openapi("RequestServerUpdate");
export type RequestServerUpdateInput = z.infer<typeof RequestServerUpdateSchema>;

/** What a test server says to anybody (production and the app ask it). */
export const TestServerStatusSchema = z
  .object({
    version: z.string(),
    commit: z.string(),
    updatedAt: time.nullable(),
    last: updateOutcome.nullable(),
  })
  .openapi("TestServerStatus");
export type TestServerStatus = z.infer<typeof TestServerStatusSchema>;
