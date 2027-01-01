// SPDX-License-Identifier: AGPL-3.0-only
// Changing the mail server in the operators' console (P3.47, ADR 0108):
// - ops:mail_trial {trialId}: a code to the operator who asks, through the new
//   server; then every operator is told, through the present one; and only
//   then does the code count. So nobody can take over the email unseen.
// - ops:mail_notice {via}: back to earlier settings needs no trial, so the
//   operators are told through the server that was just left.
// - ops:secrets_retention (hourly): earlier settings after seven days, and
//   trials that are over.
// Payloads and logs hold IDs and codes only, never an address or a setting.
import { randomInt } from "node:crypto";

import { type Database, type SealedSecret, sealedSecretSql, sql, type Tx } from "@laganda/db";
import { DEFAULT_LOCALE, type Locale, localeOf } from "@laganda/i18n";
import type { Keyring } from "@laganda/server-kit/crypto";
import {
  type MailSource,
  openSealedValue,
  parseMailServer,
} from "@laganda/server-kit/installation-secrets";
import { message } from "@laganda/server-kit/notifications";
import {
  MAIL_CODE_DIGITS,
  MAIL_SECRET,
  MAIL_TRIAL_MINUTES,
  MAIL_TRIAL_RETENTION_DAYS,
  mailTrialCodeInput,
  type MailTrialFailure,
  z,
} from "@laganda/shared";
import type { Task, TaskList } from "graphile-worker";

import { type Channels, createNotices } from "../notifications/fanout.ts";
import { activeOperators } from "../notifications/recipients.ts";
import { mailError, type MailProvider, smtpMailProvider, typedMailProvider } from "../smtp.ts";

export interface MailServerOptions {
  keyring: Keyring | null;
  /** The mail server that counts now, with this installation's limits; null without one. */
  current: () => MailProvider | null;
  /** `.env`'s. */
  env: MailSource | null;
  /** MAIL_ALLOWED_RECIPIENTS, for a server that is only tried or was just left. */
  allowed: (address: string) => boolean;
  webUrl: string;
  /** Tests: another way to a typed-in server. */
  typed?: typeof typedMailProvider;
}

const TrialPayload = z.object({ trialId: z.uuid() });
const NoticePayload = z.object({ switchId: z.uuid(), via: z.enum(["previous", "env"]) });

interface Reader {
  email: string;
  locale: Locale;
}
const reader = (row: { email: string; locale: string | null }): Reader => ({
  email: row.email,
  locale: localeOf(row.locale) ?? DEFAULT_LOCALE,
});

async function operatorReaders(tx: Tx): Promise<Reader[]> {
  const { rows } = await tx.execute<{ email: string; locale: string | null }>(sql`
    SELECT a.email, a.locale FROM public.accounts a
    WHERE a.email_verified_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.platform_operators o
        WHERE o.person_id = a.person_id AND o.valid_to IS NULL)`);
  return rows.map(reader);
}

const write = (options: MailServerOptions, to: Reader, key: string, values = {}) => {
  const url = new URL("/ops/secrets", options.webUrl).toString();
  return {
    to: to.email,
    subject: message(to.locale, `${key}.title`, values),
    text: `${message(to.locale, `${key}.body`, values)}\n\n${url}\n\n-- \n${message(to.locale, "email.footerPlain", {})}\n`,
  };
};

/** To every operator; one that fails does not stop the others. How many were handed over. */
async function tellOperators(
  options: MailServerOptions,
  provider: MailProvider,
  readers: readonly Reader[],
  key: string,
  id: string,
): Promise<number> {
  const results = await Promise.allSettled(
    readers.map((to, i) =>
      provider.send({ ...write(options, to, key), messageId: `ops.mail.${id}.${i}` }),
    ),
  );
  return results.filter((r) => r.status === "fulfilled").length;
}

const providerOf = (options: MailServerOptions, sealed: SealedSecret): MailProvider =>
  (options.typed ?? typedMailProvider)(parseMailServer(openSealedValue(options.keyring, sealed)));

export function mailTrialTask(db: Database, options: MailServerOptions, channels: Channels): Task {
  return async (payload, helpers) => {
    const { trialId } = TrialPayload.parse(payload);
    const found = await db.withSystem("ops:mail_trial", {}, async (tx) => {
      const { rows } = await tx.execute<
        SealedSecret & {
          personId: string;
          email: string | null;
          locale: string | null;
        } & Record<string, unknown>
      >(sql`
        SELECT ${sealedSecretSql}, t.person_id AS "personId", a.email, a.locale
        FROM ops.mail_trials t
        JOIN ops.secret_values v ON v.id = t.value_id AND v.slot = 'trial'
        LEFT JOIN public.accounts a ON a.person_id = t.person_id AND a.email_verified_at IS NOT NULL
        WHERE t.id = ${trialId} AND t.state = 'sending' AND t.expires_at > now()`);
      return rows[0] ? { trial: rows[0], operators: await operatorReaders(tx) } : null;
    });
    if (!found) return;
    const { trial, operators } = found;

    const fail = async (failure: MailTrialFailure) => {
      await db.withSystem("ops:mail_trial", {}, async (tx) => {
        await tx.execute(sql`
          UPDATE ops.mail_trials SET state = 'failed', failure = ${failure}
          WHERE id = ${trialId} AND state = 'sending'`);
        await tx.execute(
          sql`DELETE FROM ops.secret_values WHERE id = ${trial.id} AND slot = 'trial'`,
        );
      });
      helpers.logger.info("mail server tried: not sent", { trialId, failure });
    };

    if (!trial.email) return fail("recipient_refused");
    if (!options.allowed(trial.email)) return fail("withheld");
    const to = reader({ email: trial.email, locale: trial.locale });
    const code = String(randomInt(0, 10 ** MAIL_CODE_DIGITS)).padStart(MAIL_CODE_DIGITS, "0");
    let codeHash: string;
    try {
      if (!options.keyring) return await fail("other");
      codeHash = options.keyring.blindIndex(...mailTrialCodeInput(trialId, code));
      await providerOf(options, trial).send({
        ...write(options, to, "opsSecrets.email.code", {
          code: `${code.slice(0, 4)} ${code.slice(4)}`,
          minutes: String(MAIL_TRIAL_MINUTES),
        }),
        messageId: `ops.mail.trial.${trialId}`,
      });
    } catch (error) {
      const { failure } = mailError(error);
      return fail(failure === "dns" ? "address" : failure);
    }

    // Through the present server, before the code can be used. Where there is
    // none, or it is what is broken, they still have the notice in the app.
    const current = options.current();
    const told = current
      ? await tellOperators(options, current, operators, "notify.ops.mail.tried", trialId)
      : 0;
    await db.withSystem("ops:mail_trial", {}, async (tx) => {
      await createNotices(
        tx,
        (await activeOperators(tx)).map((personId) => ({
          recipientPersonId: personId,
          clubId: null,
          type: "ops.mail.tried" as const,
          subjectType: "ops_secrets",
          subjectId: null,
          about: [],
          params: {},
          dedupeKey: `ops.mail.tried:${trialId}`,
        })),
        { channels, now: new Date() },
      );
      await tx.execute(sql`
        WITH sent AS (
          UPDATE ops.mail_trials SET state = 'sent', code_hash = ${codeHash},
            expires_at = now() + make_interval(mins => ${MAIL_TRIAL_MINUTES})
          WHERE id = ${trialId} AND state = 'sending' RETURNING value_id, expires_at)
        UPDATE ops.secret_values v SET expires_at = sent.expires_at FROM sent WHERE v.id = sent.value_id`);
    });
    helpers.logger.info("mail server tried: sent", { trialId, operators: operators.length, told });
  };
}

export function mailNoticeTask(db: Database, options: MailServerOptions): Task {
  return async (payload, helpers) => {
    const { switchId, via } = NoticePayload.parse(payload);
    const { operators, previous } = await db.withSystem("ops:mail_notice", {}, async (tx) => {
      const { rows } = await tx.execute<SealedSecret & Record<string, unknown>>(sql`
        SELECT ${sealedSecretSql} FROM ops.secret_values v
        WHERE v.name = ${MAIL_SECRET} AND v.slot = 'previous'`);
      return { operators: await operatorReaders(tx), previous: rows[0] };
    });
    let provider: MailProvider | null = null;
    if (via === "env" && options.env?.from === "env") {
      provider = smtpMailProvider({ url: options.env.url, from: options.env.sender });
    } else if (via === "previous" && previous) {
      try {
        provider = providerOf(options, previous);
      } catch {
        // Not the error: it is about what is in the value. They are told through the new one too.
      }
    }
    const told = provider
      ? await tellOperators(
          options,
          provider,
          operators.filter((o) => options.allowed(o.email)),
          "opsSecrets.email.left",
          switchId,
        )
      : 0;
    helpers.logger.info("operators told of the mail server", { operators: operators.length, told });
  };
}

/** Earlier settings are deleted after seven days, trials when they are over and what is left of them after a day. */
export async function forgetMailServers(db: Database): Promise<number> {
  return db.withSystem("ops:secrets_retention", {}, async (tx) => {
    const { rows } = await tx.execute(sql`
      DELETE FROM ops.secret_values WHERE expires_at <= now() RETURNING id`);
    await tx.execute(sql`
      DELETE FROM ops.mail_trials
      WHERE created_at < now() - make_interval(days => ${MAIL_TRIAL_RETENTION_DAYS})`);
    await tx.execute(sql`
      DELETE FROM ops.mail_switches WHERE state IN ('waiting', 'done', 'undone')
        AND created_at < now() - make_interval(days => ${MAIL_TRIAL_RETENTION_DAYS})`);
    return rows.length;
  });
}

/** Without the options (tests of other tasks) they are there and do nothing. */
export function mailServerTasks(
  db: Database,
  channels: Channels,
  options: MailServerOptions = {
    keyring: null,
    current: () => null,
    env: null,
    allowed: () => false,
    webUrl: "https://laganda.invalid",
  },
): TaskList {
  return {
    "ops:mail_trial": mailTrialTask(db, options, channels),
    "ops:mail_notice": mailNoticeTask(db, options),
    "ops:secrets_retention": async (_payload, helpers) => {
      const deleted = await forgetMailServers(db);
      if (deleted > 0) helpers.logger.info("earlier mail servers deleted", { deleted });
    },
  };
}
