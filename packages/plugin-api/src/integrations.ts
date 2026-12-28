// SPDX-License-Identifier: AGPL-3.0-only
// Integrations (plugin API 1.6.0, P3.15 part D, ADR 0051 as amended): what
// every plugin that keeps something in step with a system outside shares:
// the club's own host, the answers a system can give instead of the one
// asked for, and the checks of both.

import { z } from "@laganda/shared";

import type { PluginHttpResponse } from "./context.ts";
import type { Manifest } from "./manifest.ts";

/** Why a system did not give the answer: the host shows it, waits, or stops the connection. */
export const INTEGRATION_ERRORS = [
  /** The system refuses the club's credentials: the connection stops until they are changed. */
  "credentials",
  /** Too many requests: the host waits at least `retryAfterSeconds`. */
  "rate_limited",
  /** It does not answer, or answers with an error of its own. */
  "unavailable",
  /** It answered something the plugin does not understand. */
  "bad_answer",
] as const;
export type IntegrationErrorCode = (typeof INTEGRATION_ERRORS)[number];

/** Thrown by an integration plugin when the system did not give a usable answer. */
export class IntegrationError extends Error {
  readonly code: IntegrationErrorCode;
  readonly retryAfterSeconds: number | null;

  constructor(code: IntegrationErrorCode, retryAfterSeconds: number | null = null) {
    // Only the code: an answer from outside never reaches a log.
    super(code);
    this.name = "IntegrationError";
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const DAY_SECONDS = 86_400;

/** `Retry-After` in seconds (a number or a date), at most a day; null: not said. */
export function retryAfter(response: PluginHttpResponse, now: Date): number | null {
  const value = response.headers["retry-after"]?.trim();
  if (!value) return null;
  const seconds = /^\d{1,9}$/.test(value)
    ? Number(value)
    : Math.ceil((Date.parse(value) - now.getTime()) / 1000);
  return Number.isFinite(seconds) ? Math.min(Math.max(seconds, 0), DAY_SECONDS) : null;
}

/** The JSON of a 2xx answer checked against `schema`; anything else throws an IntegrationError. */
export function jsonAnswer<T>(response: PluginHttpResponse, schema: z.ZodType<T>, now: Date): T {
  const { status } = response;
  if (status === 401 || status === 403) throw new IntegrationError("credentials");
  if (status === 429) throw new IntegrationError("rate_limited", retryAfter(response, now));
  if (status >= 500) throw new IntegrationError("unavailable", retryAfter(response, now));
  if (status < 200 || status > 299) throw new IntegrationError("bad_answer");
  let value: unknown;
  try {
    value = response.body === "" ? null : JSON.parse(response.body);
  } catch {
    throw new IntegrationError("bad_answer");
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new IntegrationError("bad_answer");
  return parsed.data;
}

/** An integration's answer as JSON: the value, or why there is none. */
export type IntegrationAnswer<T> =
  | { ok: true; value: T }
  | { ok: false; error: IntegrationErrorCode; retryAfterSeconds: number | null };

export const integrationAnswerSchema = <T>(value: z.ZodType<T>) =>
  z.union([
    z.object({ ok: z.literal(true), value }),
    z.object({
      ok: z.literal(false),
      error: z.enum(INTEGRATION_ERRORS),
      retryAfterSeconds: z.number().int().min(0).max(DAY_SECONDS).nullable(),
    }),
  ]) as z.ZodType<IntegrationAnswer<T>>;

/** What the host gives callPlugin: an IntegrationError becomes part of the answer. */
export async function integrationAnswer<T>(run: () => Promise<T>): Promise<IntegrationAnswer<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (!(error instanceof IntegrationError)) throw error;
    return { ok: false, error: error.code, retryAfterSeconds: error.retryAfterSeconds };
  }
}

// --- The club's own host -------------------------------------------------------

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/**
 * Suffixes under which anybody can register a name or publish a site, beside
 * the top-level domains (which are refused because they have one label). Not
 * complete: plugins are reviewed code, and this only catches a mistake.
 */
const PUBLIC_SUFFIXES = new Set(
  (
    "co.uk org.uk ac.uk gov.uk com.au net.au org.au co.nz com.br co.jp co.za co.in com.tr com.cn " +
    "com.mx com.pl com.ua co.kr com.sg com.hk pp.se org.se tm.se co.no priv.no " +
    "github.io gitlab.io pages.dev workers.dev web.app firebaseapp.com herokuapp.com netlify.app " +
    "vercel.app azurewebsites.net cloudfront.net amazonaws.com appspot.com blogspot.com " +
    "cloudapp.net onrender.com fly.dev ngrok.io ngrok.app trycloudflare.com nip.io sslip.io"
  ).split(" "),
);

/** Problems with a manifest's `integration` (empty: fine). */
export function integrationProblems(manifest: Manifest): string[] {
  const own = manifest.integration?.hostSetting;
  if (!own) return [];
  const problems: string[] = [];
  const field = manifest.config.find((f) => f.key === own.setting);
  if (field?.type !== "text" || !field.required) {
    problems.push(`integration: the setting ${own.setting} must be a required text`);
  }
  for (const suffix of own.suffixes) {
    const name = suffix.slice(1);
    if (!name.includes(".") || PUBLIC_SUFFIXES.has(name)) {
      problems.push(`integration: anybody can register a name under ${suffix}`);
    }
  }
  return problems;
}

/** A host name as it is compared and called: lower case, without spaces around it. */
export const normalHost = (value: string): string => value.trim().toLowerCase();

/**
 * The club's own host for an integration, or null when the setting is missing
 * or not a name under one of the manifest's suffixes (an address, a port or a
 * path never is).
 */
export function clubHost(
  manifest: Manifest,
  config: Readonly<Record<string, string | number | boolean>>,
): string | null {
  const own = manifest.integration?.hostSetting;
  const value = own ? config[own.setting] : undefined;
  if (!own || typeof value !== "string") return null;
  const host = normalHost(value);
  return HOST.test(host) && own.suffixes.some((s) => host.endsWith(s)) ? host : null;
}

/** The hosts an integration may call for this club. */
export function integrationHosts(
  manifest: Manifest,
  config: Readonly<Record<string, string | number | boolean>>,
): string[] {
  const own = clubHost(manifest, config);
  return own ? [...manifest.network, own] : [...manifest.network];
}
