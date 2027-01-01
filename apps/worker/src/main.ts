// SPDX-License-Identifier: AGPL-3.0-only
import { tmpdir } from "node:os";

import { createDatabase, readFeatureChoices, readInstallationSecrets } from "@laganda/db";
import { setProductName } from "@laganda/i18n";
import { createLogger, loadEnvFiles, onShutdown } from "@laganda/server-kit";
import { auditStreamConfig } from "@laganda/server-kit/audit-stream";
import { featuresFromEnv, InstallationFeatures } from "@laganda/server-kit/features";
import {
  InstallationSecrets,
  keyringFrom,
  secretsFromEnv,
} from "@laganda/server-kit/installation-secrets";
import { mailIsRestricted, recipientFilter } from "@laganda/server-kit/mail";
import {
  FILE_EXPIRY_RULES,
  FILM_EXPIRY_RULES,
  ObjectStorage,
  objectStorageConfig,
} from "@laganda/server-kit/object-storage";
import { paymentProvider } from "@laganda/server-kit/payments";
import { virusScanner } from "@laganda/server-kit/virus-scan";
import { readLibraryList } from "@laganda/server-kit/vulnerabilities";
import { run } from "graphile-worker";
import { Redis } from "ioredis";

import { billingSettings } from "./billing.ts";
import { loadWorkerConfig } from "./config.ts";
import { sweepWorkDir } from "./films/work.ts";
import { graphileLogger } from "./graphile-logger.ts";
import { expoPushProvider, fakePushProvider } from "./notifications/push.ts";
import { createOutboxHandlers } from "./outbox-handlers.ts";
import { installationMailProvider, observedMailProvider, restrictedMailProvider } from "./smtp.ts";
import { BILLING_CRONTAB, createTaskList, crontab } from "./tasks/index.ts";
import { followJobs, jobRunRecorder, registerWorker } from "./tasks/operator-console.ts";

loadEnvFiles();
const config = loadWorkerConfig();
setProductName(config.PRODUCT_NAME);
const logger = createLogger({ service: "laganda-worker", level: config.LOG_LEVEL });
const db = createDatabase({
  url: config.DATABASE_URL,
  max: config.WORKER_CONCURRENCY,
  applicationName: "laganda-worker",
});
// The privacy jobs' own handle (laganda_retention, P1.8a): one connection, one job at a time.
const retentionDb = config.DATABASE_RETENTION_URL
  ? createDatabase({
      url: config.DATABASE_RETENTION_URL,
      max: 1,
      applicationName: "laganda-worker-retention",
    })
  : null;
if (!retentionDb) logger.warn("DATABASE_RETENTION_URL is not set: the privacy jobs do nothing");
const valkey = config.VALKEY_URL
  ? new Redis(config.VALKEY_URL, {
      maxRetriesPerRequest: 3,
      connectionName: "laganda-worker",
      keepAlive: 30_000,
    })
  : undefined;
const storageConfig = objectStorageConfig(config);
const storage = storageConfig ? new ObjectStorage(storageConfig) : null;
/** Films (P4.1): a bucket of their own, which the file backups do not read. */
const filmStorage = storageConfig
  ? new ObjectStorage({ ...storageConfig, bucket: config.S3_BUCKET_FILMS })
  : null;
// The audit stream (S.1 part C): its own bucket and credentials, at the backup provider.
const auditStreamBucket = auditStreamConfig(config);
if (!auditStreamBucket && config.NODE_ENV === "production") {
  logger.warn("AUDIT_STREAM_S3_ENDPOINT is not set: audit events are only in the database");
}
// Reconnects automatically; a failed handler is retried by the outbox.
valkey?.on("error", () => undefined);

// The installation's functions (ADR 0107): the operators' choices, asked for when a job runs.
const features = new InstallationFeatures({
  env: featuresFromEnv(config),
  read: () => readFeatureChoices(db),
  valkey,
  logger,
});
await features.start();

// Keys to services outside and the mail server (ADR 0108): typed in in the
// console or from .env, asked for when they are used.
const keyring = keyringFrom(config);
const secrets = new InstallationSecrets({
  env: secretsFromEnv(config),
  keyring,
  read: () => readInstallationSecrets(db),
  valkey,
  logger,
});
await secrets.start();
// Without the key no email can be made, whoever set the mail server.
const mailOn = () => secrets.mail() !== null && Boolean(config.NOTIFICATION_TOKEN_KEY);
if (!mailOn() && config.NODE_ENV === "production") {
  logger.warn("no mail server is set: no email is sent, invitations neither");
}
const smtp = observedMailProvider(installationMailProvider(secrets), logger);
const mailProvider = mailIsRestricted(config)
  ? restrictedMailProvider(smtp, config.MAIL_ALLOWED_RECIPIENTS, (messageId) =>
      logger.info({ messageId }, "email withheld: not to an allowed recipient"),
    )
  : smtp;
const mailNow = () => (mailOn() ? mailProvider : null);
// Push (P1.7): Expo Push, or the fake provider in development and CI.
const pushProvider =
  config.PUSH_PROVIDER === "expo"
    ? expoPushProvider({
        get accessToken() {
          return secrets.get("EXPO_ACCESS_TOKEN");
        },
      })
    : config.PUSH_PROVIDER === "fake"
      ? fakePushProvider()
      : null;
// Billing (P1.13): the ledger's settings; the configuration requires the seller in production.
const billing = config.BILLING_ENABLED ? billingSettings(config) : null;

const emailCode = {
  webUrl: config.PUBLIC_WEB_URL,
  invitationTokenKey: config.INVITATION_TOKEN_KEY,
  tokenKey: config.NOTIFICATION_TOKEN_KEY,
  operatorContact: config.OPERATOR_CONTACT_EMAIL,
};

const schedule = config.BILLING_ENABLED ? `${crontab}\n${BILLING_CRONTAB}` : crontab;
// The operator console (P3.26): the version that runs, and each scheduled job's last run.
await registerWorker(db, config.APP_VERSION, schedule).catch((error: unknown) =>
  logger.warn({ err: error }, "could not register the worker's version and schedule"),
);

const runner = await run({
  connectionString: config.DATABASE_URL,
  concurrency: config.WORKER_CONCURRENCY,
  pollInterval: config.WORKER_POLL_INTERVAL_MS,
  // Signals are handled below, so open jobs can finish before exit.
  noHandleSignals: true,
  logger: graphileLogger(logger),
  taskList: createTaskList({
    db,
    valkey,
    outboxHandlers: createOutboxHandlers({
      valkey,
      billing: billing
        ? {
            hosted: config.DEPLOYMENT_MODE === "hosted",
            trialPlan: config.BILLING_TRIAL_PLAN ?? config.BILLING_DEFAULT_PLAN,
            trialDays: config.BILLING_TRIAL_DAYS,
            settings: billing,
          }
        : undefined,
      mail: { provider: mailProvider, on: mailOn, ...emailCode },
      notifications: {
        channels: {
          get email() {
            return mailOn();
          },
          push: pushProvider !== null,
        },
        mail: emailCode,
      },
    }),
    delivery: {
      mail: mailNow,
      push: pushProvider,
      tokenKey: config.NOTIFICATION_TOKEN_KEY,
      webUrl: config.PUBLIC_WEB_URL,
      mailOptions: emailCode,
      pushPerHour: config.NOTIFY_PUSH_PER_PERSON_HOUR,
    },
    historyRetentionMonths: config.HISTORY_RETENTION_MONTHS,
    historyPartitionsAhead: config.HISTORY_PARTITIONS_AHEAD,
    storage,
    auditStreamStorage: auditStreamBucket ? new ObjectStorage(auditStreamBucket) : null,
    filmStorage,
    developmentPlans: () => features.isOn("development_plans"),
    vulnerabilities: {
      on: () => features.isOn("vulnerability_watch"),
      libraries: () => readLibraryList(),
    },
    ...(config.FILM_WORK_DIR ? { filmWorkDir: config.FILM_WORK_DIR } : {}),
    scanner: virusScanner(config),
    billing: billing
      ? {
          settings: billing,
          payments: paymentProvider(config, (name) => secrets.get(name)),
          send: {
            mail: mailNow,
            webUrl: config.PUBLIC_WEB_URL,
            emailLink: config.BILLING_INVOICE_EMAIL_LINK,
          },
        }
      : undefined,
    mailServer: {
      keyring,
      current: mailNow,
      env: secrets.env.mail,
      allowed: mailIsRestricted(config)
        ? recipientFilter(config.MAIL_ALLOWED_RECIPIENTS)
        : () => true,
      webUrl: config.PUBLIC_WEB_URL,
    },
    defaultCountry: config.DEFAULT_COUNTRY,
    privacy: {
      retentionDb,
      orphanRetentionMonths: config.ORPHAN_RETENTION_MONTHS,
      auditRetentionMonths: config.AUDIT_RETENTION_MONTHS,
    },
  }),
  crontab: schedule,
});
followJobs(
  runner.events,
  jobRunRecorder(db, schedule, (error) =>
    logger.warn({ err: error }, "could not record a job's run"),
  ),
);
logger.info(
  {
    concurrency: config.WORKER_CONCURRENCY,
    mail: mailOn() ? (mailIsRestricted(config) ? "smtp (some recipients)" : "smtp") : "off",
    push: pushProvider?.name ?? "off",
    objectStorage: storage ? "s3" : "off",
    auditStream: auditStreamBucket ? "s3" : "off",
    virusScan: config.CLAMAV_HOST ? "clamav" : "off",
  },
  "worker started",
);

// Backstop for member exports (P1.2) and import files (P1.3b): the bucket
// deletes them after two days even if the jobs that delete them do not run.
if (storage) {
  storage
    .ensureExpiryRules(FILE_EXPIRY_RULES)
    .then((result) => {
      if (result === "conflict") {
        logger.warn(
          "the files bucket has other lifecycle rules: add ones for exports/ and imports/ (docs/gdpr.md)",
        );
      }
    })
    .catch((error: unknown) =>
      logger.warn({ err: error }, "could not set the bucket lifecycle rule"),
    );
}

// Films a stopped worker left on the disk in the middle of its work: a team's
// (P4.1), or a training programme's (P3.38).
sweepWorkDir(config.FILM_WORK_DIR ?? tmpdir()).catch((error: unknown) =>
  logger.warn({ err: error }, "could not empty the films' work directory"),
);

// The same backstop for films (P4.1): whatever the jobs miss goes in the end.
// Set when film is on, now or later (ADR 0107), and never taken away.
let filmRules = false;
function expireFilms(): void {
  if (!filmStorage || filmRules || !features.isOn("film")) return;
  filmRules = true;
  filmStorage
    .ensureExpiryRules(FILM_EXPIRY_RULES)
    .then((result) => {
      if (result === "conflict") {
        logger.warn("the films bucket has other lifecycle rules (docs/gdpr.md, films)");
      }
    })
    .catch((error: unknown) =>
      logger.warn({ err: error }, "could not set the films bucket's lifecycle rules"),
    );
}
expireFilms();
features.onChange(expireFilms);

onShutdown(logger, async () => {
  await runner.stop();
  await features.stop();
  await secrets.stop();
  await db.close();
  await retentionDb?.close();
  await valkey?.quit();
});
