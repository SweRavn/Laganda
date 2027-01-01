// SPDX-License-Identifier: AGPL-3.0-only
// The SMTP server and what goes wrong with it. A mail server's answer often
// repeats the recipient's address, and a job's error is stored and logged:
// only a code and the reply's number leave this file (CLAUDE.md rule 5).

import type { MailSource } from "@laganda/server-kit/installation-secrets";
import { recipientFilter } from "@laganda/server-kit/mail";
import { resolvePublicAddress } from "@laganda/server-kit/safe-fetch";
import type { MailServer } from "@laganda/shared";
import { metrics } from "@opentelemetry/api";
import { createTransport } from "nodemailer";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Stable per event and recipient: a resent email keeps its Message-ID. */
  messageId: string;
  /** Extra headers (List-Unsubscribe, P1.7). */
  headers?: Record<string, string>;
  /** Files (invoices as PDF, P1.13); together at most MAIL_ATTACHMENTS_MAX_BYTES. */
  attachments?: readonly MailAttachment[];
}

export interface MailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

/** The size limit of a message's attachments (most providers accept 10 MB in all). */
export const MAIL_ATTACHMENTS_MAX_BYTES = 5 * 1024 * 1024;

export function checkAttachments(attachments: readonly MailAttachment[] | undefined): void {
  const size = (attachments ?? []).reduce((sum, a) => sum + a.content.length, 0);
  if (size > MAIL_ATTACHMENTS_MAX_BYTES) throw new Error("mail attachments are too large");
}

export interface MailProvider {
  send(message: MailMessage): Promise<void>;
}

/** One for good or none, or a question asked each time: a mail server may come while this runs (ADR 0108). */
export type MailNow = MailProvider | null | (() => MailProvider | null);
export const mailNow = (mail: MailNow): MailProvider | null =>
  typeof mail === "function" ? mail() : mail;

/** Why an email could not be handed over; docs/operations/production.md, "Email", explains each. */
export const MAIL_FAILURES = [
  "dns",
  "refused",
  "timeout",
  "tls",
  "login",
  "sender_refused",
  "recipient_refused",
  "message_refused",
  "connection",
  "other",
] as const;
export type MailFailure = (typeof MAIL_FAILURES)[number];

/** A failed email: safe to log and to store with the job. */
export class MailError extends Error {
  readonly failure: MailFailure;
  /** The SMTP reply's number (535, 550), when the server answered. */
  readonly responseCode: number | null;

  constructor(failure: MailFailure, responseCode: number | null) {
    super(`email not sent: ${failure}${responseCode === null ? "" : ` (SMTP ${responseCode})`}`);
    this.name = "MailError";
    this.failure = failure;
    this.responseCode = responseCode;
  }

  /** For logs, metrics and notification_deliveries.error_code. */
  get code(): string {
    return `smtp_${this.failure}`;
  }
}

/** The fields nodemailer and Node.js put on their errors. */
interface SmtpErrorFields {
  code?: unknown;
  command?: unknown;
  responseCode?: unknown;
  cause?: unknown;
  /** Node.js's own code (ECONNREFUSED), where nodemailer put its own in `code`. */
  originalCode?: unknown;
}

function failureOf(error: SmtpErrorFields): MailFailure {
  const cause = (error.cause ?? {}) as SmtpErrorFields;
  const codes = [error.originalCode, cause.code, error.code].map(String);
  const is = (...values: string[]) => codes.some((c) => values.includes(c));
  if (is("ENOTFOUND", "EAI_AGAIN", "EDNS")) return "dns";
  if (is("ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH")) return "refused";
  if (is("ETIMEDOUT")) return "timeout";
  if (is("ETLS", "EREQUIRETLS", "EPROTO") || codes.some((c) => /CERT|SSL|TLS/.test(c)))
    return "tls";
  if (is("EAUTH", "ENOAUTH", "EOAUTH2")) return "login";
  if (is("EENVELOPE")) {
    if (error.command === "MAIL FROM") return "sender_refused";
    return error.command === "RCPT TO" ? "recipient_refused" : "message_refused";
  }
  if (is("EMESSAGE")) return "message_refused";
  if (is("ECONNECTION", "ESOCKET", "ECONNRESET", "EPIPE", "EPROTOCOL")) return "connection";
  return "other";
}

export function mailError(error: unknown): MailError {
  if (error instanceof MailError) return error;
  const fields = (typeof error === "object" && error !== null ? error : {}) as SmtpErrorFields;
  const code = fields.responseCode;
  return new MailError(failureOf(fields), typeof code === "number" ? code : null);
}

/** A mail server that does not answer must not hold a job for minutes. */
const TIMEOUTS = { connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000 };

export const smtpTransport = (url: string) => createTransport({ url, ...TIMEOUTS });

/** SMTP (Mailpit in development; any SMTP relay when self-hosting). */
export function smtpMailProvider(options: {
  url: string;
  from: string;
  /** Gets the mail server's own error, addresses and all: only for the operator's test email. */
  onRefused?: (error: unknown) => void;
}): MailProvider {
  const transport = smtpTransport(options.url);
  return {
    async send(message) {
      checkAttachments(message.attachments);
      try {
        await transport.sendMail(envelope(options.from, message));
      } catch (error) {
        options.onRefused?.(error);
        throw mailError(error);
      }
    },
  };
}

const envelope = (from: string, message: MailMessage) => ({
  from,
  to: message.to,
  subject: message.subject,
  text: message.text,
  messageId: `<${message.messageId}@${from.split("@")[1] ?? "laganda.invalid"}>`,
  ...(message.headers ? { headers: message.headers } : {}),
  ...(message.attachments?.length
    ? {
        attachments: message.attachments.map((a) => ({
          filename: a.filename,
          contentType: a.contentType,
          content: a.content,
        })),
      }
    : {}),
});

/**
 * A mail server that an operator typed in (ADR 0108). Only ever a public
 * address (ADR 0067): the name is looked up for every email, and the
 * connection goes to the address that was checked. The password is sent only
 * over an encrypted connection with a certificate for the name.
 */
export function typedMailProvider(
  server: MailServer,
  /** Tests: another way to the server, and whom to trust. */
  test: { resolve?: typeof resolvePublicAddress; port?: number; ca?: string } = {},
): MailProvider {
  return {
    async send(message) {
      checkAttachments(message.attachments);
      // "No such name" and "not on the internet" are one answer: the console is no map of our network.
      const { address } = await (test.resolve ?? resolvePublicAddress)(server.host).catch(() => {
        throw new MailError("dns", null);
      });
      const encrypted = server.port === 465;
      const transport = createTransport({
        host: address,
        port: test.port ?? server.port,
        secure: encrypted,
        requireTLS: !encrypted,
        auth: { user: server.user, pass: server.password },
        tls: { servername: server.host, ...(test.ca ? { ca: test.ca } : {}) },
        disableFileAccess: true,
        disableUrlAccess: true,
        ...TIMEOUTS,
      });
      try {
        await transport.sendMail(envelope(server.from, message));
      } catch (error) {
        throw mailError(error);
      } finally {
        transport.close();
      }
    },
  };
}

/** The mail server that counts when an email is sent: a change needs no restart (ADR 0108). */
export function installationMailProvider(secrets: { mail(): MailSource | null }): MailProvider {
  let used: { source: MailSource; provider: MailProvider } | null = null;
  return {
    async send(message) {
      const source = secrets.mail();
      if (!source) throw new MailError("other", null);
      if (used?.source !== source) {
        used = {
          source,
          provider:
            source.from === "env"
              ? smtpMailProvider({ url: source.url, from: source.sender })
              : typedMailProvider(source.server),
        };
      }
      await used.provider.send(message);
    },
  };
}

/**
 * A test server (ADR 0075) holds made-up addresses and may be given real
 * ones by mistake: only the testers get email (recipientFilter; the API
 * tells the page about the others with the same rule).
 */
export function restrictedMailProvider(
  provider: MailProvider,
  allowed: readonly string[],
  /** Told the message's ID, never the address. */
  onWithheld: (messageId: string) => void,
): MailProvider {
  const mayGet = recipientFilter(allowed);
  return {
    async send(message) {
      if (mayGet(message.to)) await provider.send(message);
      else onWithheld(message.messageId);
    },
  };
}

/**
 * Counts what is sent and what fails (`laganda.mail.messages`, the alert
 * LagandaMailFailing) and logs each failure with its code: the job tries
 * again on its own, so nobody else would tell the operator.
 */
export function observedMailProvider(
  provider: MailProvider,
  logger: { warn(fields: object, message: string): void },
): MailProvider {
  const messages = metrics.getMeter("laganda-worker").createCounter("laganda.mail.messages", {
    description: "Emails handed to the mail server, by outcome and reason",
  });
  return {
    async send(message) {
      try {
        await provider.send(message);
        messages.add(1, { outcome: "sent", reason: "none" });
      } catch (error) {
        const { failure, responseCode } = mailError(error);
        messages.add(1, { outcome: "failed", reason: failure });
        logger.warn(
          { messageId: message.messageId, reason: failure, responseCode },
          "email not sent: the mail server refused it or did not answer",
        );
        throw error;
      }
    },
  };
}

/** Collects messages instead of sending them (tests). */
export function memoryMailProvider(): MailProvider & { sent: MailMessage[] } {
  const sent: MailMessage[] = [];
  return {
    sent,
    send(message) {
      checkAttachments(message.attachments);
      sent.push(message);
      return Promise.resolve();
    },
  };
}
