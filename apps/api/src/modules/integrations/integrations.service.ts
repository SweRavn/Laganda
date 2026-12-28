// SPDX-License-Identifier: AGPL-3.0-only
// Integrations (P3.15 part D, ADR 0051 as amended): a club's connection to a
// system outside through a plugin, and the job that keeps it in step.
//
// - This module owns the connections and when they run. What is fetched and
//   sent is the business of the module behind the plugin's capability, its
//   IntegrationHandler (bookings for `booking-system`).
// - Connecting asks the outside system first: a connection is active only
//   after it has accepted the club's credentials.
// - A call to the outside system never happens inside a transaction. What a
//   run writes is written page by page together with the cursor, only as
//   long as the run still has the connection's lease; locks are taken in one
//   order (the connection, then the handler's).
// - A run has an end in time and size, and goes on next time. One that fails
//   waits longer each time; refused credentials, or ten failures in a row,
//   stop the connection, and those who manage it are told once.
// - A webhook proves itself and moves the next run to now. What it says is
//   not read.

import { createHash, randomBytes, randomUUID } from "node:crypto";

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import {
  type Capability,
  integrationAnswer,
  integrationAnswerSchema,
  IntegrationError,
  integrationHosts,
  type Plugin,
  type PluginContext,
} from "@laganda/plugin-api";
import type { Logger } from "@laganda/server-kit";
import {
  type EntitlementFeature,
  INTEGRATION_FAILURES,
  type IntegrationConnection,
  type z,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import type { PluginCaller, PluginsService } from "../plugins/index.ts";
import * as repo from "./integrations.repository.ts";
import { newWebhookSecret, verifyWebhook } from "./webhook-signature.ts";

const JOB = "integrations:sync";
const HOOK_JOB = "integrations:hook";
const HOOK_SECRET = "webhook";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A pass starts no new runs after this long: the next minute's takes the rest. */
const PASS_MS = 50_000;
/** Runs at the same time, and of the same plugin. */
const AT_ONCE = 5;
const AT_ONCE_PER_PLUGIN = 2;
/** A run asks for nothing more after this long. A call takes at most ten seconds. */
const RUN_MS = 45_000;
const LEASE_MS = 3 * MINUTE;
/** A club without the feature is asked about again after this long. */
const NOT_ENTITLED_MS = 6 * 60 * MINUTE;
/** Webhooks lead to a run at most this often. */
const HOOK_EVERY_MS = MINUTE;
/** A webhook larger than this is not a hint. */
const HOOK_MAX_BYTES = 64 * 1024;
const RUNS_SHOWN = 5;

/** Calls the club's plugin; the outside system's refusals and failures are IntegrationErrors. */
export type IntegrationCall = <T>(
  fn: (plugin: Plugin, ctx: PluginContext) => Promise<T>,
  schema: z.ZodType<T>,
) => Promise<T>;

/** What a handler gets for one run. */
export interface IntegrationRun {
  connection: { id: string; clubId: string; pluginId: string };
  plugin: Plugin;
  call: IntegrationCall;
  /** How far it has come; saved with `save`, in the same transaction as what was received. */
  progress: repo.Progress;
  /** A transaction in the club while the run still has the connection. */
  inTx: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  save: (tx: Tx, progress: repo.Progress) => Promise<void>;
  /** The time is up: whatever is left waits for the next run (set `more`). */
  timeIsUp: () => boolean;
  now: () => Date;
  counts: { received: number; sent: number };
  /** There is more to do at once. */
  more: boolean;
}

/** What a capability does with a connection. */
export interface IntegrationHandler {
  capability: Capability;
  /** Without it, nothing is connected or kept in step. */
  feature: EntitlementFeature;
  /** Asks the outside system whether the credentials work, and for its spaces. */
  prepare: (call: IntegrationCall) => Promise<{ ref: string; name: string }[]>;
  subscribe: (call: IntegrationCall, to: { url: string; secret: string }) => Promise<void>;
  unsubscribe: (call: IntegrationCall) => Promise<void>;
  run: (run: IntegrationRun) => Promise<void>;
  /** The connection is about to be deleted; its row is locked. */
  disconnectedInTx: (tx: Tx, connection: { id: string; clubId: string }) => Promise<void>;
}

/** The run no longer has the connection: it was paused, changed or taken over. */
class LeaseLost extends Error {
  override readonly name = "LeaseLost";
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Minutes until the next try: doubled each time, at most a day, spread so that clubs do not come at once. */
export function backoffMs(
  failures: number,
  syncMinutes: number,
  retryAfterSeconds: number | null,
  random: () => number,
): number {
  const base = Math.min(syncMinutes * MINUTE * 2 ** Math.min(failures - 1, 10), DAY);
  return Math.max(base * (0.9 + 0.2 * random()), (retryAfterSeconds ?? 0) * 1000);
}

export class IntegrationsService {
  private readonly db: Database;
  private readonly deps: {
    plugins: PluginsService;
    entitlements: { has: (clubId: string, feature: EntitlementFeature) => Promise<boolean> };
    publicApiUrl: string;
    logger?: Logger;
  };
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly runMs: number;
  private readonly handlers = new Map<Capability, IntegrationHandler>();

  constructor(
    db: Database,
    deps: IntegrationsService["deps"],
    options: { now?: () => Date; random?: () => number; runMs?: number } = {},
  ) {
    this.db = db;
    this.deps = deps;
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
    this.runMs = options.runMs ?? RUN_MS;
    // Other credentials or another host: nothing is sent until somebody connects it again.
    deps.plugins.onSettings((tx, { clubId, pluginId, enabled }) =>
      repo.reset(tx, clubId, pluginId, enabled ? "settings" : "plugin"),
    );
  }

  register(handler: IntegrationHandler): void {
    this.handlers.set(handler.capability, handler);
  }

  private handlerOf(plugin: Plugin): IntegrationHandler | undefined {
    return plugin.manifest.capabilities.map((c) => this.handlers.get(c)).find(Boolean);
  }

  private async integrationInTx(
    tx: Tx,
    clubId: string,
    pluginId: string,
  ): Promise<{ plugin: Plugin; handler: IntegrationHandler }> {
    const plugin = await this.deps.plugins.installedForClubInTx(tx, clubId, pluginId);
    if (!plugin) throw new DomainError("plugin_not_installed");
    const handler = this.handlerOf(plugin);
    if (!plugin.manifest.integration || !handler) throw new DomainError("plugin_not_integration");
    return { plugin, handler };
  }

  // --- For the club -------------------------------------------------------------------

  state(context: TenantContext, pluginId: string): Promise<IntegrationConnection> {
    return this.db.withTenant(context, (tx) => this.stateInTx(tx, context.clubId, pluginId));
  }

  private async stateInTx(
    tx: Tx,
    clubId: string,
    pluginId: string,
  ): Promise<IntegrationConnection> {
    const { plugin } = await this.integrationInTx(tx, clubId, pluginId);
    const { manifest } = plugin;
    const row = await repo.connection(tx, clubId, pluginId);
    const runs = row ? await repo.latestRuns(tx, row.id, RUNS_SHOWN) : [];
    return {
      pluginId,
      status: row?.status ?? "off",
      stopReason: row?.stopReason ?? null,
      lastSyncAt: row?.lastSyncAt?.toISOString() ?? null,
      nextSyncAt: row?.status === "active" ? row.nextSyncAt.toISOString() : null,
      lastError: row?.lastError ?? null,
      errorSince: row?.errorSince?.toISOString() ?? null,
      syncMinutes: manifest.integration!.syncMinutes,
      webhook: row?.webhook ?? false,
      sends: [...manifest.data],
      hosts: integrationHosts(manifest, await this.deps.plugins.configInTx(tx, pluginId)),
      spaces: row?.remoteSpaces ?? [],
      runs: runs.map((r) => ({ ...r, startedAt: r.startedAt.toISOString() })),
    };
  }

  /** Calls the plugin as `caller`; what goes wrong is an IntegrationError, its code only. */
  private caller(caller: PluginCaller, pluginId: string): IntegrationCall {
    return async (fn, schema) => {
      const result = await this.deps.plugins.run(
        caller,
        pluginId,
        (plugin, ctx) => integrationAnswer(() => fn(plugin, ctx)),
        integrationAnswerSchema(schema),
      );
      if (!result.ok) {
        throw new IntegrationError(
          result.error === "plugin_timeout" ? "unavailable" : "bad_answer",
        );
      }
      if (!result.value.ok) {
        throw new IntegrationError(result.value.error, result.value.retryAfterSeconds);
      }
      return result.value.value;
    };
  }

  /**
   * Connects the club's plugin, for the first time or again: the outside
   * system accepts the credentials and says which spaces it has, or nothing
   * changes. Its webhook, if it has one, gets a new address and secret; when
   * that fails the connection works all the same, only slower.
   */
  async connect(context: TenantContext, pluginId: string): Promise<IntegrationConnection> {
    const { clubId } = context;
    const { plugin, handler } = await this.db.withTenant(context, async (tx) => {
      const found = await this.integrationInTx(tx, clubId, pluginId);
      if (!(await this.deps.plugins.enabledInTx(tx, pluginId))) {
        throw new DomainError("plugin_disabled");
      }
      return found;
    });
    const call = this.caller(context, pluginId);
    let spaces: { ref: string; name: string }[];
    try {
      spaces = await handler.prepare(call);
    } catch (error) {
      if (!(error instanceof IntegrationError)) throw error;
      throw new DomainError(
        error.code === "credentials" ? "integration_credentials" : "integration_unavailable",
      );
    }
    let hook: { token: string; secret: string } | null = null;
    if (plugin.manifest.integration!.webhooks) {
      const token = randomBytes(32).toString("base64url");
      const secret = newWebhookSecret();
      try {
        await handler.subscribe(call, { url: this.hookUrl(token), secret });
        hook = { token, secret };
      } catch (error) {
        if (!(error instanceof IntegrationError)) throw error;
      }
    }
    return this.db.withTenant(context, async (tx) => {
      if (!(await this.deps.plugins.enabledInTx(tx, pluginId))) {
        throw new DomainError("plugin_disabled");
      }
      const id = await repo.connect(tx, clubId, pluginId, {
        remoteSpaces: spaces.map(({ ref, name }) => ({ ref, name })),
        hookTokenHash: hook ? sha256(hook.token) : null,
        now: this.now(),
      });
      if (hook) {
        await this.deps.plugins.setHostSecretInTx(tx, clubId, pluginId, HOOK_SECRET, hook.secret);
      }
      await this.record(tx, "integration.connected", id, pluginId);
      return this.stateInTx(tx, clubId, pluginId);
    });
  }

  private hookUrl(token: string): string {
    return new URL(`/api/v1/integrations/hooks/${token}`, this.deps.publicApiUrl).toString();
  }

  private record(
    tx: Tx,
    action:
      | "integration.connected"
      | "integration.paused"
      | "integration.resumed"
      | "integration.stopped"
      | "integration.disconnected",
    id: string,
    pluginId: string,
  ): Promise<void> {
    return audit.record(tx, {
      action,
      resourceType: "integration_connection",
      resourceId: id,
      changedFields: [pluginId],
    });
  }

  private change(
    context: TenantContext,
    pluginId: string,
    fn: (tx: Tx, row: repo.ConnectionRow) => Promise<void>,
  ): Promise<IntegrationConnection> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.connection(tx, context.clubId, pluginId, { lock: true });
      if (!row) throw new DomainError("integration_off");
      await fn(tx, row);
      return this.stateInTx(tx, context.clubId, pluginId);
    });
  }

  /** Nothing is fetched or sent until it is resumed. */
  pause(context: TenantContext, pluginId: string): Promise<IntegrationConnection> {
    return this.change(context, pluginId, async (tx, row) => {
      if (row.status !== "active") return;
      await repo.halt(tx, row.id, "paused");
      await this.record(tx, "integration.paused", row.id, pluginId);
    });
  }

  resume(context: TenantContext, pluginId: string): Promise<IntegrationConnection> {
    return this.change(context, pluginId, async (tx, row) => {
      if (row.status === "stopped") throw new DomainError("integration_off");
      if (row.status !== "paused") return;
      await repo.resume(tx, row.id, this.now());
      await this.record(tx, "integration.resumed", row.id, pluginId);
    });
  }

  /** The job takes it within a minute, also one that waits after a failure. */
  syncNow(context: TenantContext, pluginId: string): Promise<IntegrationConnection> {
    return this.change(context, pluginId, async (tx, row) => {
      if (row.status === "paused") throw new DomainError("integration_paused");
      if (row.status !== "active") throw new DomainError("integration_off");
      await repo.syncNow(tx, row.id, this.now());
    });
  }

  /**
   * Deletes the connection with the club's credentials, what the plugin
   * remembers and the log of its runs, and turns the plugin off. The club's
   * own bookings stay (the handler).
   */
  async disconnect(context: TenantContext, pluginId: string): Promise<void> {
    const { clubId } = context;
    const { row, plugin, handler } = await this.db.withTenant(context, async (tx) => ({
      ...(await this.integrationInTx(tx, clubId, pluginId)),
      row: await repo.connection(tx, clubId, pluginId),
    }));
    if (!row) throw new DomainError("integration_off");
    if (row.webhook && plugin.manifest.integration!.webhooks) {
      try {
        await handler.unsubscribe(this.caller(context, pluginId));
      } catch (error) {
        // Its webhooks lead nowhere from now on, whether it knows it or not.
        if (!(error instanceof IntegrationError || error instanceof DomainError)) throw error;
      }
    }
    await this.db.withTenant(context, async (tx) => {
      const locked = await repo.connection(tx, clubId, pluginId, { lock: true });
      if (!locked) throw new DomainError("integration_off");
      await handler.disconnectedInTx(tx, { id: locked.id, clubId });
      await repo.remove(tx, locked.id);
      await this.record(tx, "integration.disconnected", locked.id, pluginId);
      await this.deps.plugins.forgetInTx(tx, clubId, pluginId);
    });
  }

  // --- For the handlers ------------------------------------------------------------------

  /** The club's connections of one capability. */
  async connectionsInTx(
    tx: Tx,
    clubId: string,
    capability: Capability,
  ): Promise<repo.ConnectionRow[]> {
    const found: repo.ConnectionRow[] = [];
    for (const row of await repo.connections(tx, clubId)) {
      const plugin = await this.deps.plugins.installedForClubInTx(tx, clubId, row.pluginId);
      if (plugin?.manifest.capabilities.includes(capability)) found.push(row);
    }
    return found;
  }

  nameOf(pluginId: string, locale: string): string {
    return this.deps.plugins.pluginName(pluginId, locale);
  }

  /** What is fetched for has changed: from the beginning, soon. Locks the connection. */
  startOverInTx(tx: Tx, connectionId: string): Promise<void> {
    return repo.startOver(tx, connectionId, this.now());
  }

  /** Something waits to be sent. */
  async wakeInTx(tx: Tx, connectionIds: readonly string[]): Promise<void> {
    const ids = [...new Set(connectionIds)];
    if (ids.length > 0) await repo.wake(tx, ids, this.now());
  }

  // --- Webhooks ---------------------------------------------------------------------------

  /**
   * An outside system says that something has changed. Whatever is wrong with
   * it, nothing happens and nothing is said.
   */
  async hook(
    token: string,
    headers: Readonly<Record<string, string | string[] | undefined>>,
    rawBody: Buffer,
  ): Promise<void> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token) || rawBody.length > HOOK_MAX_BYTES) return;
    const hash = sha256(token);
    const found = await this.db.withSystem(HOOK_JOB, {}, (tx) => repo.byHookToken(tx, hash));
    if (!found) return;
    const { clubId, pluginId } = found;
    await this.db.withSystem(HOOK_JOB, { clubId }, async (tx) => {
      const secret = await this.deps.plugins.hostSecretInTx(tx, clubId, pluginId, HOOK_SECRET);
      const now = this.now();
      const sentAt = secret === null ? null : verifyWebhook(headers, rawBody, secret, now);
      if (sentAt) await repo.hinted(tx, found.id, { sentAt, now, every: HOOK_EVERY_MS });
    });
  }

  // --- The job ----------------------------------------------------------------------------

  /** Runs the connections that are due, a few at a time; how many ran. */
  async syncDue(limit = 100): Promise<number> {
    const started = performance.now();
    const queue = await this.db.withSystem(JOB, {}, (tx) => repo.due(tx, this.now(), limit));
    const running = new Map<string, number>();
    let done = 0;
    const worker = async () => {
      while (performance.now() - started < PASS_MS) {
        const next = queue.findIndex((c) => (running.get(c.pluginId) ?? 0) < AT_ONCE_PER_PLUGIN);
        const [connection] = next === -1 ? [] : queue.splice(next, 1);
        // Those left belong to plugins that are busy: whoever runs one takes the next.
        if (!connection) return;
        const { pluginId } = connection;
        running.set(pluginId, (running.get(pluginId) ?? 0) + 1);
        try {
          if (await this.sync(connection.clubId, connection.id)) done += 1;
        } finally {
          running.set(pluginId, running.get(pluginId)! - 1);
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    return done;
  }

  /** One run of a connection that is due; false: somebody else has it, or it is not. */
  async sync(clubId: string, id: string): Promise<boolean> {
    const lease = randomUUID();
    const startedAt = this.now();
    // If this process dies, the run is due again when its lease is over.
    const until = new Date(startedAt.getTime() + LEASE_MS);
    const claimed = await this.db.withSystem(JOB, { clubId }, async (tx) => {
      const row = await repo.claim(tx, id, {
        lease,
        now: startedAt,
        until,
        next: until,
      });
      if (!row) return null;
      const plugin = await this.deps.plugins.installedForClubInTx(tx, clubId, row.pluginId);
      return { row, plugin, enabled: await this.deps.plugins.enabledInTx(tx, row.pluginId) };
    });
    if (!claimed) return false;
    const { row, plugin } = claimed;
    const handler = plugin ? this.handlerOf(plugin) : undefined;
    if (!plugin?.manifest.integration || !handler || !claimed.enabled) {
      // The plugin is no longer in the installation, or is turned off.
      await this.stop(clubId, row, lease, "plugin");
      return true;
    }
    if (!(await this.deps.entitlements.has(clubId, handler.feature))) {
      await this.withLease(clubId, id, lease, (tx) =>
        repo.postpone(tx, id, new Date(startedAt.getTime() + NOT_ENTITLED_MS)),
      ).catch(ignoreLost);
      return true;
    }

    const started = performance.now();
    const run: IntegrationRun = {
      connection: { id, clubId, pluginId: row.pluginId },
      plugin,
      call: this.caller({ system: JOB, clubId }, row.pluginId),
      progress: { cursor: row.cursor, fullStartedAt: row.fullStartedAt, fullAt: row.fullAt },
      inTx: (fn) => this.withLease(clubId, id, lease, fn),
      save: async (tx, progress) => {
        await repo.saveProgress(tx, id, progress);
        run.progress = progress;
      },
      timeIsUp: () => performance.now() - started > this.runMs,
      now: this.now,
      counts: { received: 0, sent: 0 },
      more: false,
    };
    let failed: { code: string; retryAfterSeconds: number | null } | null = null;
    try {
      await handler.run(run);
    } catch (error) {
      if (error instanceof LeaseLost) return true;
      if (error instanceof IntegrationError) {
        failed = { code: error.code, retryAfterSeconds: error.retryAfterSeconds };
      } else {
        // Ours, not theirs: logged as one, and tried again as slowly.
        failed = { code: "failed", retryAfterSeconds: null };
        this.deps.logger?.error({ err: error, connectionId: id, clubId }, "integration run failed");
      }
    }
    const { counts } = run;
    const { syncMinutes } = plugin.manifest.integration;
    await this.withLease(clubId, id, lease, async (tx) => {
      const endedAt = this.now();
      if (failed || counts.received + counts.sent > 0) {
        await repo.insertRun(tx, {
          clubId,
          connectionId: id,
          startedAt,
          endedAt,
          outcome: failed?.code ?? "ok",
          complete: !failed && !run.more,
          ...counts,
        });
      }
      if (!failed) {
        const spread = syncMinutes * MINUTE * (1 + 0.1 * this.random());
        await repo.finishWell(tx, id, {
          now: endedAt,
          planned: until,
          next: run.more ? endedAt : new Date(endedAt.getTime() + spread),
        });
        return;
      }
      const failures = row.failures + 1;
      await repo.finishBadly(tx, id, {
        now: endedAt,
        failures,
        error: failed.code,
        next: new Date(
          endedAt.getTime() +
            backoffMs(failures, syncMinutes, failed.retryAfterSeconds, this.random),
        ),
      });
      const reason =
        failed.code === "credentials"
          ? "credentials"
          : failures >= INTEGRATION_FAILURES
            ? "failures"
            : null;
      if (reason) await this.stopInTx(tx, clubId, row, reason);
    }).catch(ignoreLost);
    this.deps.logger?.info(
      { connectionId: id, clubId, outcome: failed?.code ?? "ok", ...counts },
      "integration run",
    );
    return true;
  }

  private async stopInTx(
    tx: Tx,
    clubId: string,
    row: repo.ConnectionRow,
    reason: "credentials" | "failures" | "plugin",
  ): Promise<void> {
    await repo.halt(tx, row.id, "stopped", reason);
    await this.record(tx, "integration.stopped", row.id, row.pluginId);
    await outbox.publish(tx, "integration.stopped", { clubId, connectionId: row.id });
  }

  private stop(
    clubId: string,
    row: repo.ConnectionRow,
    lease: string,
    reason: "plugin",
  ): Promise<void> {
    return this.withLease(clubId, row.id, lease, (tx) =>
      this.stopInTx(tx, clubId, row, reason),
    ).catch(ignoreLost);
  }

  private withLease<T>(
    clubId: string,
    id: string,
    lease: string,
    fn: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    return this.db.withSystem(JOB, { clubId }, async (tx) => {
      if (!(await repo.holdLease(tx, id, lease))) throw new LeaseLost();
      return fn(tx);
    });
  }
}

function ignoreLost(error: unknown): void {
  if (!(error instanceof LeaseLost)) throw error;
}
