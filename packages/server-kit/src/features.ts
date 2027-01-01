// SPDX-License-Identifier: AGPL-3.0-only
// Which of the installation's functions are on now (P3.46, ADR 0107), for the
// API and the worker. The console's choices are kept in memory and asked for
// with a plain, synchronous question: no request and no job reads them from
// the database. They are read again when another process says that they have
// changed, and every FEATURES_READ_SECONDS in case that message is lost.
//
// Ask when it is needed. A copy taken at construction is wrong after the
// first change: give services `() => features.isOn("forum")` (`Switch`).

import { randomUUID } from "node:crypto";

import {
  type FeatureChoices,
  FEATURES_CHANGED_CHANNEL,
  FEATURES_READ_SECONDS,
  type FeatureStates,
  hasConditions,
  INSTALLATION_FEATURES,
  type InstallationFeature,
  installationFeatureVariable,
  resolveFeatures,
} from "@laganda/shared";

/** On or off for good (seeds and tests), or a question asked each time. */
export type Switch = boolean | (() => boolean);
export const isSwitchedOn = (value: Switch): boolean =>
  typeof value === "function" ? value() : value;

type FeatureVariables = Record<ReturnType<typeof installationFeatureVariable>, boolean>;

/** What `.env` says: the one place that reads FEATURE_* (lint rule `laganda/no-feature-env`). */
export const featuresFromEnv = (config: FeatureVariables): FeatureStates =>
  Object.fromEntries(
    INSTALLATION_FEATURES.map((f) => [f, config[installationFeatureVariable(f)]]),
  ) as FeatureStates;

/** The part of an ioredis client that is used here. */
interface PubSub {
  status: string;
  duplicate(override: { lazyConnect: boolean }): PubSub;
  on(event: string, listener: (channel: string, message: string) => void): unknown;
  connect(): Promise<void>;
  subscribe(channel: string): Promise<unknown>;
  publish(channel: string, message: string): Promise<unknown>;
  quit(): Promise<unknown>;
}

interface Log {
  info(data: object, message: string): void;
  warn(data: object, message: string): void;
}

export interface InstallationFeaturesOptions {
  env: FeatureStates;
  /** The choices in the database; null without one (unit tests): `.env` is all there is. */
  read: (() => Promise<FeatureChoices>) | null;
  valkey?: PubSub | undefined;
  logger?: Log | undefined;
  /** Milliseconds; tests make them shorter. */
  readEveryMs?: number;
  /** Until the first answer of the database. */
  retryMs?: number;
  /** A read that has not answered by then has failed. */
  timeoutMs?: number;
}

export class InstallationFeatures {
  readonly env: FeatureStates;
  /** Which process says that something has changed: it has read it already. */
  private readonly id = randomUUID();
  private readonly options: InstallationFeaturesOptions;
  private readonly listeners: ((on: FeatureStates) => void)[] = [];
  private states: FeatureStates;
  /** False until the choices have been read once. */
  private known: boolean;
  private reading: Promise<void> | null = null;
  /** A change was told of while reading: what is on its way may be too old. */
  private again = false;
  private timer: NodeJS.Timeout | undefined;
  private subscriber: PubSub | undefined;
  private stopped = false;

  constructor(options: InstallationFeaturesOptions) {
    this.options = options;
    this.env = options.env;
    this.known = options.read === null;
    // Not known what the console says: what an assessment has conditions for waits.
    this.states = resolveFeatures(
      options.env,
      this.known
        ? {}
        : Object.fromEntries(INSTALLATION_FEATURES.filter(hasConditions).map((f) => [f, "off"])),
    );
  }

  isOn(feature: InstallationFeature): boolean {
    return this.states[feature];
  }

  /** Reads the choices and begins to listen. Never throws: without the database `.env` counts. */
  async start(): Promise<void> {
    if (!this.options.read) return;
    // Not waited for: without Valkey the process starts all the same.
    void this.listen();
    await this.refresh();
    this.schedule();
  }

  /** Listens and reads regularly no more; `changed` still counts here. */
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    const subscriber = this.subscriber;
    this.subscriber = undefined;
    await subscriber?.quit().catch(() => undefined);
    await this.reading;
  }

  /** Calls `listener` whenever something is turned on or off in this process. */
  onChange(listener: (on: FeatureStates) => void): void {
    this.listeners.push(listener);
  }

  /** After a choice has been committed: here at once, and the other processes are told. */
  async changed(): Promise<void> {
    await this.refresh();
    const { valkey } = this.options;
    if (valkey?.status === "ready") {
      await valkey.publish(FEATURES_CHANGED_CHANNEL, this.id).catch(() => undefined);
    }
  }

  /** What is read began after this call. */
  async refresh(): Promise<void> {
    if (this.reading) {
      this.again = true;
      return this.reading;
    }
    this.reading = (async () => {
      do {
        this.again = false;
        await this.readOnce();
      } while (this.again && !this.stopped);
    })().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  private async readOnce(): Promise<void> {
    let timeout: NodeJS.Timeout | undefined;
    try {
      const choices = await Promise.race([
        this.options.read!(),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(
            () => reject(new Error("no answer in time")),
            this.options.timeoutMs ?? 5_000,
          );
          timeout.unref();
        }),
      ]);
      this.adopt(choices);
    } catch (error) {
      // The last known stand counts, or what the constructor said.
      this.options.logger?.warn(
        { err: error, known: this.known },
        "could not read which functions are on",
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  private adopt(choices: FeatureChoices): void {
    const before = this.states;
    const after = resolveFeatures(this.env, choices);
    this.states = after;
    this.known = true;
    const changed = INSTALLATION_FEATURES.filter((f) => before[f] !== after[f]);
    if (changed.length === 0) return;
    this.options.logger?.info(
      { on: changed.filter((f) => after[f]), off: changed.filter((f) => before[f]) },
      "functions turned on or off",
    );
    for (const listener of this.listeners) listener(after);
  }

  private schedule(): void {
    if (this.stopped) return;
    const wait = this.known
      ? (this.options.readEveryMs ?? FEATURES_READ_SECONDS * 1000)
      : (this.options.retryMs ?? 2_000);
    this.timer = setTimeout(() => {
      void this.refresh().then(() => this.schedule());
    }, wait);
    this.timer.unref();
  }

  private async listen(): Promise<void> {
    const { valkey } = this.options;
    if (!valkey || this.subscriber) return;
    const subscriber = valkey.duplicate({ lazyConnect: true });
    subscriber.on("error", () => undefined);
    subscriber.on("message", (_channel, from) => {
      if (from !== this.id) void this.refresh();
    });
    // What was said while the connection was away.
    subscriber.on("ready", () => void this.refresh());
    this.subscriber = subscriber;
    try {
      await subscriber.connect();
      await subscriber.subscribe(FEATURES_CHANGED_CHANNEL);
      // What was said before it was heard.
      await this.refresh();
    } catch {
      // Without pub/sub they are still read regularly.
    }
  }
}
