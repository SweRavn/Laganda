// SPDX-License-Identifier: AGPL-3.0-only
// The conformance suite every plugin runs (P2.7 tests, item 1; payments in
// 1.1.0, P3.6; news sources in 1.2.0, P3.19; booking systems in 1.6.0, P3.15): the manifest
// is valid and its texts complete in sv, en and nb for every label and every
// reason code the plugin returns; outputs are valid; the same input gives the
// same output; the plugin reads only the data it declares and calls only the
// hosts it declares; every call finishes in time. A plugin's own test calls
// `checkConformance(plugin, samples)` and expects no problems.

import { z } from "@laganda/shared";

import {
  BookingAnswerSchema,
  BookingCancelSchema,
  type BookingRequestInput,
  type BookingSyncInput,
  type BookingSyncPage,
  BookingSyncPageSchema,
  type BookingSystem,
  DoneSchema,
  RemoteSpacesSchema,
} from "../booking-systems.ts";
import {
  type CheckResult,
  CheckTypeSchema,
  FeedEntrySchema,
  type PresentedInput,
  PresentedOutcomeSchema,
  RequestStateSchema,
  RequirementSchema,
  type StartRequestInput,
} from "../checks.ts";
import {
  type LogValue,
  memoryState,
  type PluginClub,
  type PluginContext,
  type PluginHttpRequest,
  type PluginHttpResponse,
  restrictedHttp,
  safeLogger,
} from "../context.ts";
import {
  allowedPersonFields,
  minimizePerson,
  minimizeSession,
  type PluginPerson,
  type PluginSession,
} from "../data.ts";
import {
  EXPORT_FORMATS,
  ExportFileSchema,
  type GrantReport,
  type Period,
  PeriodEvaluationSchema,
  PeriodSchema,
  SchemeSchema,
  SessionEvaluationSchema,
  SnapshotSchema,
} from "../grants.ts";
import { callPlugin, pluginProblems } from "../host.ts";
import {
  integrationAnswer,
  integrationAnswerSchema,
  type IntegrationErrorCode,
  integrationHosts,
} from "../integrations.ts";
import { NewsFetchOutputSchema, newsItemsProblems } from "../news.ts";
import { PaymentStateSchema, RefundStateSchema, type StartPaymentInput } from "../payments.ts";
import { PayoutStateSchema, type StartPayoutInput } from "../payouts.ts";
import type { Plugin } from "../plugin.ts";

export interface ConformanceSamples {
  club?: PluginClub;
  config?: Record<string, string | number | boolean>;
  secrets?: Record<string, string>;
  now?: Date;
  /** The remote services the plugin calls (only declared hosts reach it). */
  http?: (url: string, init: PluginHttpRequest) => Promise<PluginHttpResponse>;
  grants?: { year: number; sessions: PluginSession[]; people: PluginPerson[] };
  checks?: {
    presented?: PresentedInput[];
    requests?: StartRequestInput[];
    feed?: { since: string; people: { id: string; personalIdentityNumber?: string | null }[] };
  };
  /** Payments to start; a paid one is then refunded in part and in full (state changes: called once each). */
  payments?: { start: StartPaymentInput[] };
  /** Payouts to start; each is started twice (it must be paid once) and then asked for. */
  payouts?: { start: StartPayoutInput[] };
  /**
   * News sources to fetch (default: every declared one) from `http` (the
   * plugin's recorded pages). Each must give at least one item unless
   * `allowEmpty`; every item must pass the host's checks (`newsItemsProblems`).
   */
  news?: { sources?: string[]; allowEmpty?: boolean };
  /**
   * Times to ask a booking system for (1.6.0): each is asked for twice (it
   * must be booked once) and then cancelled twice.
   */
  bookings?: { requests: BookingRequestInput[] };
  /** A call slower than this is a problem (default 2 s). */
  timeoutMs?: number;
}

const DEFAULT_CLUB: PluginClub = {
  id: "0199a000-0000-7000-8001-0000000000ff",
  country: "SE",
  timeZone: "Europe/Stockholm",
  locale: "sv-SE",
};

/** Text keys found in a value: every `codes` entry, `reason`, `name`, `measure`, `basis`, `cost`. */
function textKeysIn(value: unknown, into: Set<string>): Set<string> {
  if (Array.isArray(value)) for (const v of value) textKeysIn(v, into);
  else if (value && typeof value === "object") {
    for (const [key, v] of Object.entries(value)) {
      if (key === "codes" && Array.isArray(v)) for (const c of v) into.add(String(c));
      else if (key === "name" && "mediaType" in value)
        continue; // a file name, not a text
      else if (
        ["reason", "name", "measure", "cost", "errorCode"].includes(key) &&
        typeof v === "string"
      ) {
        into.add(v);
      } else if (key === "basis" && typeof v === "string" && "category" in value) {
        into.add(v);
      } else textKeysIn(v, into);
    }
  }
  return into;
}

/** Wraps people so that reading an undeclared field is recorded. */
function watched(people: PluginPerson[], allowed: Set<string>, reads: Set<string>): PluginPerson[] {
  const ignore = new Set(["toJSON", "then", "constructor", "$$typeof"]);
  return people.map(
    (p) =>
      new Proxy(p, {
        get(target, prop, receiver) {
          if (typeof prop === "string" && !allowed.has(prop) && !ignore.has(prop)) reads.add(prop);
          return Reflect.get(target, prop, receiver) as unknown;
        },
        has(target, prop) {
          if (typeof prop === "string" && !allowed.has(prop)) reads.add(prop);
          return Reflect.has(target, prop);
        },
      }),
  );
}

export async function checkConformance(
  plugin: Plugin,
  samples: ConformanceSamples = {},
): Promise<string[]> {
  const problems = pluginProblems(plugin);
  if (problems.length) return problems;
  const manifest = plugin.manifest;
  const timeoutMs = samples.timeoutMs ?? 2_000;
  const refused = new Set<string>();
  const redacted = new Set<string>();
  const logged: Record<string, LogValue>[] = [];
  const state = memoryState();
  const secretState = memoryState();
  const ctx: PluginContext = {
    club: samples.club ?? DEFAULT_CLUB,
    config: samples.config ?? {},
    secrets: samples.secrets ?? {},
    now: () => samples.now ?? new Date("2026-11-18T12:00:00Z"),
    log: safeLogger(
      (_level, _event, fields) => logged.push(fields),
      (_event, field) => redacted.add(field),
    ),
    http: restrictedHttp(
      integrationHosts(manifest, samples.config ?? {}),
      samples.http ??
        (() =>
          Promise.resolve({ status: 503, headers: {}, body: "" } satisfies PluginHttpResponse)),
      (host) => refused.add(host),
    ),
    state,
    secretState,
  };
  const texts = new Set(Object.keys(manifest.texts.sv));
  const used = new Set<string>();
  const reads = new Set<string>();
  const allowed = new Set<string>(allowedPersonFields(manifest.data));

  /** Calls twice (determinism), validates, collects text keys; null on failure. */
  const call = async <T>(
    label: string,
    run: () => Promise<unknown>,
    schema: z.ZodType<T>,
    deterministic = true,
    /** Its names are the outside system's, not text keys. */
    foreign = false,
  ) => {
    const first = await callPlugin(run, schema, timeoutMs);
    if (!first.ok) {
      problems.push(`${label}: ${first.error} (${first.detail})`);
      return null;
    }
    const second = deterministic ? await callPlugin(run, schema, timeoutMs) : first;
    if (second.ok && JSON.stringify(second.value) !== JSON.stringify(first.value)) {
      problems.push(`${label}: not deterministic`);
    }
    if (!foreign) textKeysIn(first.value, used);
    return first.value;
  };

  const grants = plugin.grantReporting;
  if (grants) {
    const schemes = await call("schemes", () => grants.schemes(ctx), z.array(SchemeSchema));
    const sample = samples.grants;
    for (const scheme of schemes ?? []) {
      if (!sample) {
        problems.push("grant-reporting: no sample data given");
        break;
      }
      const periods = await call(
        `${scheme.key}.periods`,
        () => grants.periods(ctx, scheme.key, sample.year),
        z.array(PeriodSchema),
      );
      const period: Period | undefined = periods?.[0];
      if (!period) {
        problems.push(`${scheme.key}: no period in ${sample.year}`);
        continue;
      }
      const people = () =>
        watched(
          sample.people.map((p) => minimizePerson(p, manifest.data)),
          allowed,
          reads,
        );
      const sessions = sample.sessions
        .filter((s) => s.date >= period.from && s.date <= period.to)
        .map((s) => minimizeSession(s, manifest.data));
      let report: GrantReport | null = null;
      if (scheme.basis === "membership_snapshot") {
        if (!grants.snapshot) problems.push(`${scheme.key}: a snapshot scheme needs snapshot()`);
        else {
          const snapshot = await call(
            `${scheme.key}.snapshot`,
            () => grants.snapshot!(ctx, scheme.key, period, people()),
            SnapshotSchema,
          );
          if (snapshot) {
            report = {
              id: "r",
              scheme: scheme.key,
              period,
              evaluation: null,
              snapshot,
              people: people(),
              sessions: [],
            };
          }
        }
      } else {
        if (!grants.evaluatePeriod) problems.push(`${scheme.key}: needs evaluatePeriod()`);
        else {
          const evaluation = await call(
            `${scheme.key}.evaluatePeriod`,
            () => grants.evaluatePeriod!(ctx, scheme.key, period, sessions, people()),
            PeriodEvaluationSchema,
          );
          if (evaluation) {
            report = {
              id: "r",
              scheme: scheme.key,
              period,
              evaluation,
              snapshot: null,
              people: people(),
              sessions,
            };
          }
        }
        if (scheme.basis === "session" && grants.evaluateSession) {
          for (const session of sessions.slice(0, 5)) {
            await call(
              `${scheme.key}.evaluateSession`,
              () => grants.evaluateSession!(ctx, scheme.key, session, people()),
              SessionEvaluationSchema,
            );
          }
        }
      }
      if (report) {
        for (const format of scheme.formats) {
          if (!(EXPORT_FORMATS as readonly string[]).includes(format)) continue;
          const files = await call(
            `${scheme.key}.export.${format}`,
            () => grants.export(ctx, scheme.key, report, format),
            z.array(ExportFileSchema).min(1),
          );
          for (const file of files ?? []) {
            if (!/^[A-Za-z0-9+/]*={0,2}$/.test(file.content))
              problems.push(`${file.name}: not base64`);
          }
        }
      }
      if (scheme.integration && (!grants.submit || !grants.submissionStatus)) {
        problems.push(
          `${scheme.key}: integration declared without submit() and submissionStatus()`,
        );
      }
    }
  }

  const checks = plugin.backgroundChecks;
  if (checks) {
    const types = await call(
      "checkTypes",
      () => checks.checkTypes(ctx),
      z.array(CheckTypeSchema).min(1),
    );
    const requirements = await call(
      "requirements",
      () => checks.requirements(ctx),
      z.array(RequirementSchema),
    );
    const keys = new Set((types ?? []).map((t) => t.key));
    for (const r of requirements ?? []) {
      if (!keys.has(r.checkType))
        problems.push(`requirement for unknown check type ${r.checkType}`);
    }
    for (const type of types ?? []) {
      const needs =
        type.initiator === "person"
          ? checks.verifyPresented
          : type.initiator === "club"
            ? checks.startRequest && checks.requestStatus
            : checks.feed;
      if (!needs)
        problems.push(`check type ${type.key}: the ${type.initiator} flow is not implemented`);
    }
    const resultOk = (label: string, result: CheckResult | null | undefined) => {
      if (result && !keys.has(result.checkType)) problems.push(`${label}: unknown check type`);
    };
    for (const [i, input] of (samples.checks?.presented ?? []).entries()) {
      const outcome = await call(
        `verifyPresented[${i}]`,
        () => checks.verifyPresented!(ctx, input),
        PresentedOutcomeSchema,
      );
      if (outcome?.outcome === "verified") resultOk(`verifyPresented[${i}]`, outcome.result);
    }
    for (const [i, input] of (samples.checks?.requests ?? []).entries()) {
      // Requests change state (consent given, submitted, …): not called twice.
      const started = await call(
        `startRequest[${i}]`,
        () => checks.startRequest!(ctx, input),
        RequestStateSchema,
        false,
      );
      if (started) {
        const state = await call(
          `requestStatus[${i}]`,
          () => checks.requestStatus!(ctx, started.reference),
          RequestStateSchema,
          false,
        );
        resultOk(`requestStatus[${i}]`, state?.result);
      }
    }
    const feed = samples.checks?.feed;
    if (feed && checks.feed) {
      const entries = await call(
        "feed",
        () => checks.feed!(ctx, feed.since, feed.people),
        z.array(FeedEntrySchema),
      );
      for (const e of entries ?? []) resultOk("feed", e.result);
    }
  }

  const payments = plugin.payments;
  if (payments) {
    const samplesStart = samples.payments?.start ?? [];
    if (!samplesStart.length) problems.push("payments: no sample payment given");
    for (const [i, input] of samplesStart.entries()) {
      if (input.payerPhone && !manifest.data.includes("payerPhone")) {
        problems.push(`start[${i}]: payerPhone given but not declared`);
      }
      const started = await call(
        `start[${i}]`,
        () => payments.start(ctx, input),
        PaymentStateSchema,
        false,
      );
      if (!started) continue;
      if (started.status === "paid" && started.paidAmountMinor !== input.amountMinor) {
        problems.push(`start[${i}]: paid an amount other than asked`);
      }
      // 1.4.0: an attempt is found by the reference known before the call; another is unknown.
      const never = await call(
        `status[${i}].never`,
        () => payments.status(ctx, payments.reference(`${input.paymentId.slice(0, -1)}f`)),
        PaymentStateSchema,
      );
      if (never && never.status !== "unknown") {
        problems.push(`status[${i}]: an attempt never started is not unknown`);
      }
      const state = await call(
        `status[${i}]`,
        () => payments.status(ctx, payments.reference(input.paymentId)),
        PaymentStateSchema,
        false,
      );
      if (state?.status === "unknown") {
        problems.push(`status[${i}]: not found by its reference`);
      }
      if (!state || state.status !== "paid") continue;
      if (state.paidAmountMinor !== input.amountMinor) {
        problems.push(`status[${i}]: paid an amount other than asked`);
      }
      if (!state.paymentReference) problems.push(`status[${i}]: paid without a payment reference`);
      const refund = (refundId: string, amountMinor: number) =>
        call(
          `refund[${i}].${amountMinor}`,
          () =>
            payments.refund(ctx, {
              refundId,
              paymentReference: state.paymentReference ?? "",
              providerReference: state.reference,
              amountMinor,
              currency: input.currency,
              message: "Refund",
              callbackUrl: input.callbackUrl,
            }),
          RefundStateSchema,
          false,
        );
      const part = Math.max(1, Math.floor(input.amountMinor / 3));
      const first = await refund(`${input.paymentId.slice(0, -1)}a`, part);
      if (first && first.status !== "failed") {
        const refundId = `${input.paymentId.slice(0, -1)}a`;
        const now = await call(
          `refundStatus[${i}]`,
          () => payments.refundStatus(ctx, payments.reference(refundId)),
          RefundStateSchema,
          false,
        );
        if (now?.status === "unknown") {
          problems.push(`refundStatus[${i}]: not found by its reference`);
        }
        const other = await call(
          `refundStatus[${i}].never`,
          () => payments.refundStatus(ctx, payments.reference(`${refundId.slice(0, -1)}e`)),
          RefundStateSchema,
        );
        if (other && other.status !== "unknown") {
          problems.push(`refundStatus[${i}]: a refund never asked for is not unknown`);
        }
      }
      const tooMuch = await refund(`${input.paymentId.slice(0, -1)}b`, input.amountMinor);
      if (tooMuch && tooMuch.status === "refunded") {
        problems.push(`refund[${i}]: refunded more than was paid`);
      }
    }
  }

  const payouts = plugin.payouts;
  if (payouts) {
    const samplesStart = samples.payouts?.start ?? [];
    if (!samplesStart.length) problems.push("payouts: no sample payout given");
    for (const [i, input] of samplesStart.entries()) {
      const start = () =>
        call(`payout[${i}]`, () => payouts.start(ctx, input), PayoutStateSchema, false);
      const started = await start();
      const again = await start();
      if (!started || !again) continue;
      if (again.reference !== started.reference) {
        problems.push(`payout[${i}]: the same ID started twice gave two payouts`);
      }
      const state = await call(
        `payoutStatus[${i}]`,
        () => payouts.status(ctx, payouts.reference(input.payoutId)),
        PayoutStateSchema,
        false,
      );
      // 1.5.0: found by the reference known before the call; another is unknown.
      if (state?.status === "unknown") {
        problems.push(`payoutStatus[${i}]: not found by its reference`);
      }
      const never = await call(
        `payoutStatus[${i}].never`,
        () => payouts.status(ctx, payouts.reference(`${input.payoutId.slice(0, -1)}f`)),
        PayoutStateSchema,
      );
      if (never && never.status !== "unknown") {
        problems.push(`payoutStatus[${i}]: a payout never started is not unknown`);
      }
      if (state?.status === "paid" && state.paidAmountMinor !== input.amountMinor) {
        problems.push(`payoutStatus[${i}]: paid an amount other than asked`);
      }
      if (state?.status === "failed" && !state.errorCode) {
        problems.push(`payoutStatus[${i}]: failed without an error code`);
      }
    }
  }

  const news = plugin.newsSources;
  if (news) {
    const keys = samples.news?.sources ?? news.sources.map((s) => s.key);
    for (const key of keys) {
      if (!news.sources.some((s) => s.key === key)) {
        problems.push(`news.${key}: not a declared source`);
        continue;
      }
      const out = await call(
        `news.${key}`,
        () => news.fetch(ctx, { source: key }),
        NewsFetchOutputSchema,
      );
      if (!out) continue;
      if (!out.items.length && !samples.news?.allowEmpty) problems.push(`news.${key}: no items`);
      for (const p of newsItemsProblems(out.items, manifest.network)) {
        problems.push(`news.${key}${p}`);
      }
    }
  }

  if (plugin.bookingSystem) {
    const cursors = await checkBookingSystem(plugin.bookingSystem, ctx, samples, {
      problems,
      call,
      timeoutMs,
    });
    // Tokens and secrets stay where they are encrypted.
    const secretValues = [
      ...Object.values(ctx.secrets),
      ...stringsIn([...secretState.entries.values()]),
    ].filter((v) => v.length >= 8);
    const plain = JSON.stringify([[...state.entries], cursors, logged]);
    if (secretValues.some((v) => plain.includes(JSON.stringify(v).slice(1, -1)))) {
      problems.push("a secret or a token is in the state, a cursor or the log");
    }
  }

  for (const key of used) if (!texts.has(key)) problems.push(`text ${key} is missing`);
  for (const field of reads) problems.push(`reads undeclared data: ${field}`);
  for (const host of refused) problems.push(`calls an undeclared host: ${host}`);
  for (const field of redacted) problems.push(`logs personal data or free text in ${field}`);
  return problems;
}

/** Every text in a value. */
function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value === null || typeof value !== "object") return [];
  return Object.values(value).flatMap(stringsIn);
}

/** The most pages one listing may take in the suite. */
const PAGES = 50;

/** A booking system (1.6.0): repeatable syncs, one booking per key, and honest failures. */
async function checkBookingSystem(
  system: BookingSystem,
  ctx: PluginContext,
  samples: ConformanceSamples,
  suite: {
    problems: string[];
    call: <T>(
      label: string,
      run: () => Promise<unknown>,
      schema: z.ZodType<T>,
      deterministic?: boolean,
      foreign?: boolean,
    ) => Promise<T | null>;
    timeoutMs: number;
  },
): Promise<string[]> {
  const { problems, call } = suite;
  const cursors: string[] = [];
  await call("check", () => system.check(ctx), DoneSchema);
  const spaces =
    (await call("spaces", () => system.spaces(ctx), RemoteSpacesSchema, true, true)) ?? [];
  if (new Set(spaces.map((s) => s.ref)).size !== spaces.length) {
    problems.push("spaces: a space is listed twice");
  }
  const refs = new Set(spaces.map((s) => s.ref));
  const now = ctx.now().getTime();
  const input: Omit<BookingSyncInput, "cursor"> = {
    spaces: [...refs],
    from: new Date(now).toISOString(),
    to: new Date(now + 90 * 86_400_000).toISOString(),
  };
  /** Pages from a cursor to the end; `settled`: nothing changes, so each page is read twice. */
  const read = async (label: string, from: string | null, settled = false) => {
    const changes: BookingSyncPage["changes"] = [];
    let cursor = from;
    for (let n = 0; n < PAGES; n += 1) {
      const at = cursor;
      const page = await call(
        `${label}[${n}]`,
        () => system.sync(ctx, { ...input, cursor: at }),
        BookingSyncPageSchema,
        settled,
      );
      if (!page) return null;
      if (page.expired) problems.push(`${label}[${n}]: its own cursor has expired`);
      cursors.push(page.cursor);
      changes.push(...page.changes);
      for (const c of page.changes) {
        if (c.kind === "busy" && c.spaces.some((s) => !refs.has(s))) {
          problems.push(`${label}[${n}]: busy in a space that was not asked for`);
        }
      }
      if (!page.more) return { changes, cursor: page.cursor };
      if (page.cursor === cursor) {
        problems.push(`${label}[${n}]: the cursor does not move`);
        return null;
      }
      cursor = page.cursor;
    }
    problems.push(`${label}: more than ${PAGES} pages`);
    return null;
  };
  const all = await read("sync", null, true);
  const again = await read("sync again", null);
  const busy = (changes: BookingSyncPage["changes"]) =>
    JSON.stringify(
      changes.filter((c) => c.kind === "busy").sort((a, b) => (a.ref < b.ref ? -1 : 1)),
    );
  if (all && again && busy(all.changes) !== busy(again.changes)) {
    problems.push("sync: listing everything twice gives different times");
  }

  const requests = samples.bookings?.requests ?? [];
  if (!requests.length) problems.push("booking-system: no sample request given");
  for (const [i, request] of requests.entries()) {
    const ask = () =>
      call(`request[${i}]`, () => system.request(ctx, request), BookingAnswerSchema, false);
    const first = await ask();
    const second = await ask();
    if (!first || !second) continue;
    if (first.ref !== second.ref) problems.push(`request[${i}]: the same key booked twice`);
    const news = all ? await read(`sync after request[${i}]`, all.cursor) : null;
    const booked = new Set(
      (news?.changes ?? []).flatMap((c) =>
        c.kind === "answer" && c.key === request.key ? [c.ref] : [],
      ),
    );
    if (booked.size > 1) problems.push(`request[${i}]: one key has several bookings`);
    const cancel = (ref: string | null) =>
      call(
        `cancel[${i}]`,
        () => system.cancel(ctx, { key: request.key, ref }),
        BookingCancelSchema,
        false,
      );
    // Without the reference, as when the answer to the request was lost.
    await cancel(null);
    await cancel(first.ref);
  }
  const never = await call(
    "cancel.never",
    () => system.cancel(ctx, { key: "0199a000-0000-7000-8001-0000000000fe", ref: null }),
    BookingCancelSchema,
  );
  if (never && never.status !== "unknown") {
    problems.push("cancel: something never asked for is not unknown");
  }

  // A system that refuses, asks to wait, fails, or answers with something else.
  const failures: [number, string, IntegrationErrorCode][] = [
    [401, "{}", "credentials"],
    [429, "{}", "rate_limited"],
    [500, "", "unavailable"],
    [200, "<html>", "bad_answer"],
  ];
  for (const [status, body, expected] of failures) {
    const failing: PluginContext = {
      ...ctx,
      http: { request: () => Promise.resolve({ status, headers: {}, body }) },
      state: memoryState(),
      secretState: memoryState(),
    };
    const calls: [string, () => Promise<unknown>][] = [
      ["check", () => system.check(failing)],
      ["sync", () => system.sync(failing, { ...input, cursor: null })],
      ...(requests[0]
        ? [
            ["request", () => system.request(failing, requests[0]!)] as [
              string,
              () => Promise<unknown>,
            ],
          ]
        : []),
    ];
    for (const [label, run] of calls) {
      const answer = await callPlugin(
        () => integrationAnswer(run),
        integrationAnswerSchema(z.unknown()),
        suite.timeoutMs,
      );
      const got = !answer.ok ? answer.error : answer.value.ok ? "an answer" : answer.value.error;
      if (got !== expected) problems.push(`${label}: ${status} gives ${got}, not ${expected}`);
    }
  }
  return cursors;
}

export { DEFAULT_CLUB };

/** A context for a plugin's own scenario tests (memory state, fixed clock, fake remote). */
export function testContext(
  over: Partial<Omit<ConformanceSamples, "grants" | "checks">> & {
    network?: readonly string[];
  } = {},
): PluginContext {
  return {
    club: over.club ?? DEFAULT_CLUB,
    config: over.config ?? {},
    secrets: over.secrets ?? {},
    now: () => over.now ?? new Date("2026-11-18T12:00:00Z"),
    log: safeLogger(() => undefined),
    http: restrictedHttp(
      over.network ?? [],
      over.http ?? (() => Promise.resolve({ status: 503, headers: {}, body: "" })),
    ),
    state: memoryState(),
    secretState: memoryState(),
  };
}
