// SPDX-License-Identifier: AGPL-3.0-only
// The installation's secrets (P3.47, ADR 0108): which of them are typed in in
// the operators' console, which the server replaces itself and which stay on
// the server. Nothing here or in the console ever holds a value: whether one
// is set, where it comes from, when it was changed and by whom is all there is.
import { z } from "../zod.ts";

/** Keys to services outside that the API and the worker use themselves. */
export const TYPED_SECRETS = [
  "BILLING_CARD_SECRET_KEY",
  "BILLING_CARD_WEBHOOK_SECRET",
  "EXPO_ACCESS_TOKEN",
  "RIKSBANK_API_KEY",
] as const;
export type TypedSecret = (typeof TYPED_SECRETS)[number];
export const isTypedSecret = (value: string): value is TypedSecret =>
  (TYPED_SECRETS as readonly string[]).includes(value);

/** The mail server's settings are one thing with one name, whatever variables they have in `.env`. */
export const MAIL_SECRET = "MAIL_SERVER";
export const STORED_SECRETS = [...TYPED_SECRETS, MAIL_SECRET] as const;
export type StoredSecret = (typeof STORED_SECRETS)[number];

/** Why a secret is not changed in the console. */
export const SECRET_STAYS_REASONS = [
  /** A mistake makes data or backups unreadable for good. */
  "unreadable",
  /** Made by a provider and read by another program when that starts: nobody here can make a new one. */
  "program",
  /** The copies of the logs: whoever takes over the console must not be able to end them. */
  "evidence",
  /** Read once, when the server was installed. */
  "once",
  /** Only for development; a production server refuses it. */
  "development",
] as const;
export type SecretStaysReason = (typeof SECRET_STAYS_REASONS)[number];

/**
 * Every secret variable of `.env.example` in exactly one group; a test fails
 * for one that is in none.
 */
export const SECRET_VARIABLES = {
  /** Typed in in the console. */
  typed: [
    ...TYPED_SECRETS,
    // The mail server: the apps' address with its password, and the login service's copy of it.
    "SMTP_URL",
    "SMTP_PASSWORD",
  ],
  /** The server's own: made and replaced by the host's service (P3.47 part B). */
  replaced: [
    "POSTGRES_PASSWORD",
    "DATABASE_ADMIN_URL",
    "DB_OWNER_PASSWORD",
    "DB_APP_PASSWORD",
    "DB_OPERATOR_PASSWORD",
    "DB_RETENTION_PASSWORD",
    "DB_UPDATES_PASSWORD",
    "DATABASE_URL",
    "DATABASE_OWNER_URL",
    "DATABASE_RETENTION_URL",
    "HISTORY_DATABASE_URL",
    "DATABASE_UPDATES_URL",
    "ZITADEL_DB_PASSWORD",
    "GARAGE_RPC_SECRET",
    "GARAGE_ADMIN_TOKEN",
    "S3_SECRET_ACCESS_KEY",
    "FILES_SOURCE_S3_SECRET_ACCESS_KEY",
    "UPDATES_S3_SECRET_ACCESS_KEY",
    "GRAFANA_ADMIN_PASSWORD",
    "AUTH_WEB_CLIENT_SECRET",
    "ZITADEL_API_TOKEN",
    "ZITADEL_LOGIN_TOKEN",
    "ZITADEL_PASSWORD_CHECK_KEY",
    "ZITADEL_LOGIN_EVENTS_KEY",
    "ZITADEL_LOGIN_COOKIE_SECRET",
    "SESSION_ENCRYPTION_KEY",
    "INVITATION_TOKEN_KEY",
    "CALENDAR_TOKEN_KEY",
  ],
  /** Only on the server, with why. */
  stays: {
    ENCRYPTION_MASTER_KEYS: "unreadable",
    BLIND_INDEX_KEY: "unreadable",
    ZITADEL_MASTERKEY: "unreadable",
    BACKUP_CIPHER_PASS: "unreadable",
    BACKUP_VAULT_RECIPIENTS: "unreadable",
    // It seals the phones' addresses for notices: a new one silences every phone.
    NOTIFICATION_TOKEN_KEY: "unreadable",
    BACKUP_S3_SECRET_ACCESS_KEY: "program",
    BACKUP_VAULT_S3_SECRET_ACCESS_KEY: "program",
    FILES_REPLICA_S3_SECRET_ACCESS_KEY: "program",
    ACME_DNS_API_TOKEN: "program",
    AUDIT_STREAM_S3_SECRET_ACCESS_KEY: "evidence",
    LOG_STREAM_S3_SECRET_ACCESS_KEY: "evidence",
    ZITADEL_ADMIN_PASSWORD: "once",
    DEV_AUTH_KEY: "development",
  },
} as const satisfies {
  typed: readonly string[];
  replaced: readonly string[];
  stays: Readonly<Record<string, SecretStaysReason>>;
};

/** Valkey pub/sub channel: something has changed, read again. Names the process that says so, nothing more. */
export const SECRETS_CHANGED_CHANNEL = "installation-secrets:changed";

// --- The mail server ------------------------------------------------------------------

/** Ports for handing over email with a login: encrypted from the start, or STARTTLS, which is then required. */
export const MAIL_PORTS = [465, 587, 2525] as const;
/** How long the earlier settings can be brought back. */
export const MAIL_PREVIOUS_DAYS = 7;
/** How long the code in the trial message counts, and how often it may be guessed. */
export const MAIL_TRIAL_MINUTES = 15;
export const MAIL_TRIAL_ATTEMPTS = 5;
/** Trials by everybody together, so that the console is no way to try out addresses. */
export const MAIL_TRIALS_PER_HOUR = 6;
/** What is left of a trial (who, when, how it went) goes after this. */
export const MAIL_TRIAL_RETENTION_DAYS = 1;
export const MAIL_CODE_DIGITS = 8;
/** What the keyed hash of a trial's code is of: the worker makes it and the API compares. */
export const mailTrialCodeInput = (trialId: string, code: string): [string, string] => [
  "ops.mail_trial",
  `${trialId}:${code}`,
];

/** How the login service's mail settings made by the console begin their description: `pnpm auth:configure` leaves them alone. */
export const CONSOLE_MAIL_MARK = "laganda-console ";

/** Why a trial message could not be sent: a code, never what the mail server answered. */
export const MAIL_TRIAL_FAILURES = [
  /** No such name, or not an address on the internet: which of the two is not told. */
  "address",
  "refused",
  "timeout",
  "tls",
  "login",
  "sender_refused",
  "recipient_refused",
  "message_refused",
  "connection",
  /** A test server that only sends to its testers. */
  "withheld",
  /** The message came, and the code was wrong too many times. */
  "code",
  "other",
] as const;
export type MailTrialFailure = (typeof MAIL_TRIAL_FAILURES)[number];

/** Why the mail server cannot be changed in the console on this installation. */
export const MAIL_BLOCKS = [
  /** No encryption keys: nothing can be stored. */
  "encryption",
  /** NOTIFICATION_TOKEN_KEY is missing, which every email needs. */
  "key",
  /**
   * The login service has a copy of its own, which only the host's update
   * service may change, and that service is off or has not been heard of.
   */
  "host",
] as const;
export type MailBlock = (typeof MAIL_BLOCKS)[number];

/** A change that the host has not fetched by then is over. */
export const MAIL_SWITCH_WAITS_MINUTES = 60;

/** Why a change was not made, for the apps or for the login service: a code. */
export const MAIL_SWITCH_FAILURES = [
  /** The host's service did not fetch it in time. */
  "expired",
  /** No such name, or not an address on the internet any longer. */
  "address",
  /** The login service did not take it. */
  "login_service",
  /** The server stopped in the middle; it is taken back. */
  "interrupted",
  /** The settings were gone, or the operator may no longer change them. */
  "other",
] as const;
export type MailSwitchFailure = (typeof MAIL_SWITCH_FAILURES)[number];

// eslint-disable-next-line no-control-regex -- control characters are what it refuses
const CONTROL = /[\u0000-\u001f\u007f]/;
const line = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((v) => !CONTROL.test(v));
/** A name with a dot: no numbers, no names of this machine or its network's. */
const MailHostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/);

export const MailServerSchema = z
  .object({
    host: MailHostSchema,
    port: z.union(MAIL_PORTS.map((p) => z.literal(p)) as [z.ZodLiteral<465>, z.ZodLiteral<587>]),
    user: line(254),
    password: line(512),
    /** The sender of every email. */
    from: z.string().trim().pipe(z.email().max(254)),
  })
  .openapi("OpsMailServer");
/** As stored, encrypted. Never in an answer. */
export type MailServer = z.infer<typeof MailServerSchema>;

// --- The console's answers ------------------------------------------------------------

export const SECRET_SOURCES = ["console", "env"] as const;
export type SecretSource = (typeof SECRET_SOURCES)[number];

const facts = {
  /** Whether there is a value at all. */
  set: z.boolean(),
  /** Where the one that counts comes from. */
  source: z.enum(SECRET_SOURCES),
  /** The last change in the console; null where nobody has made one. */
  changedAt: z.iso.datetime().nullable(),
  /** An operator's name in the console; null without one. */
  changedBy: z.string().nullable(),
};

export const OpsSecretSchema = z
  .object({ name: z.string().openapi({ example: "RIKSBANK_API_KEY" }), ...facts })
  .openapi("OpsSecret");
export type OpsSecret = z.infer<typeof OpsSecretSchema>;

export const OpsMailSchema = z
  .object({
    ...facts,
    /** Whether `.env` has a mail server to go back to. */
    env: z.boolean(),
    /** Why it cannot be changed here; null when it can. */
    blocked: z.string().nullable(),
    /** The earlier settings can be brought back until then. */
    previousUntil: z.iso.datetime().nullable(),
    /**
     * The last change by the host's service, for a day: waiting for it; under
     * way; being taken back; or not made. Null when there is none, or it is
     * done. Nothing can be changed until it is done or `failed`.
     */
    change: z
      .object({
        state: z.string().openapi({ example: "waiting" }),
        /** Why it was not made (MAIL_SWITCH_FAILURES). */
        failure: z.string().nullable(),
      })
      .nullable(),
    trial: z
      .object({
        /** sending; sent (the code is waited for); failed. */
        state: z.string(),
        /** Why it failed (MAIL_TRIAL_FAILURES). */
        failure: z.string().nullable(),
        /** Whether the caller asked for it: the code went to whoever did. */
        own: z.boolean(),
        expiresAt: z.iso.datetime(),
        attemptsLeft: z.number().int(),
      })
      .nullable(),
  })
  .openapi("OpsMail");
export type OpsMail = z.infer<typeof OpsMailSchema>;

export const OpsSecretsSchema = z
  .object({
    /** False without encryption keys on the server: nothing can be typed in. */
    storable: z.boolean(),
    items: z.array(OpsSecretSchema),
    mail: OpsMailSchema,
  })
  .openapi("OpsSecrets");
export type OpsSecrets = z.infer<typeof OpsSecretsSchema>;

export const OpsSecretParamsSchema = z.object({ name: z.enum(TYPED_SECRETS) });

/**
 * A key goes into a header: visible ASCII without spaces. Not `strict`, here
 * and for the mail server: that would repeat an unknown field's name, which
 * may be a value somebody put in the wrong place.
 */
export const SetOpsSecretSchema = z
  .object({
    value: z
      .string()
      .trim()
      .min(8)
      .max(1000)
      .regex(/^[\x21-\x7e]+$/),
  })
  .openapi("SetOpsSecret");
export type SetOpsSecretInput = z.infer<typeof SetOpsSecretSchema>;

export const ConfirmMailSchema = z
  .object({
    code: z
      .string()
      .transform((v) => v.replace(/[\s-]/g, ""))
      .pipe(z.string().regex(/^\d{8}$/)),
  })
  .openapi("ConfirmOpsMail");
export type ConfirmMailInput = z.infer<typeof ConfirmMailSchema>;

/** Back to the settings before the last change, or to `.env`. */
export const RestoreMailSchema = z
  .object({ to: z.enum(["previous", "env"]) })
  .strict()
  .openapi("RestoreOpsMail");
export type RestoreMailInput = z.infer<typeof RestoreMailSchema>;
