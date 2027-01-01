// SPDX-License-Identifier: AGPL-3.0-only
// What the operators choose in the console and every process has in memory
// (P3.46, P3.47): no request and no job reads it from the database. It is read
// again when another process says that it has changed, and every
// FEATURES_READ_SECONDS in case that message is lost.

import { randomUUID } from "node:crypto";

import { FEATURES_READ_SECONDS } from "@laganda/shared";

/** The part of an ioredis client that is used here. */
export interface PubSub {
  status: string;
  duplicate(override: { lazyConnect: boolean }): PubSub;
  on(event: string, listener: (channel: string, message: string) => void): unknown;
  connect(): Promise<void>;
  subscribe(channel: string): Promise<unknown>;
  publish(channel: string, message: string): Promise<unknown>;
  quit(): Promise<unknown>;
}

export interface SettingsLog {
  info(data: object, message: string): void;
  warn(data: object, message: string): void;
}

export interface InstallationSettingsOptions<Stored> {
  /** What is in the database; null without one (unit tests): `.env` is all there is. */
  read: (() => Promise<Stored>) | null;
  valkey?: PubSub | undefined;
  logger?: SettingsLog | undefined;
  /** Milliseconds; tests make them shorter. */
  readEveryMs?: number;
  /** Until the first answer of the database. */
  retryMs?: number;
  /** A read that has not answered by then has failed. */
  timeoutMs?: number;
}

export abstract class InstallationSettings<
  Stored,
  Options extends InstallationSettingsOptions<Stored>,
> {
  /** Which process says that something has changed: it has read it already. */
  private readonly id = randomUUID();
  protected readonly options: Options;
  private readonly channel: string;
  /** False until it has been read once. */
  protected known: boolean;
  private reading: Promise<void> | null = null;
  /** A change was told of while reading: what is on its way may be too old. */
  private again = false;
  private timer: NodeJS.Timeout | undefined;
  private subscriber: PubSub | undefined;
  private stopped = false;

  protected constructor(channel: string, options: Options) {
    this.channel = channel;
    this.options = options;
    this.known = options.read === null;
  }

  /** What was read counts from now on. */
  protected abstract adopt(stored: Stored): void;
  /** The last known stands, or what the constructor said. */
  protected abstract unread(error: unknown): void;

  /** Reads what is stored and begins to listen. Never throws: without the database `.env` counts. */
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

  /** After a choice has been committed: here at once, and the other processes are told. */
  async changed(): Promise<void> {
    await this.refresh();
    const { valkey } = this.options;
    if (valkey?.status === "ready") {
      await valkey.publish(this.channel, this.id).catch(() => undefined);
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
      const stored = await Promise.race([
        this.options.read!(),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(
            () => reject(new Error("no answer in time")),
            this.options.timeoutMs ?? 5_000,
          );
          timeout.unref();
        }),
      ]);
      this.adopt(stored);
      this.known = true;
    } catch (error) {
      this.unread(error);
    } finally {
      clearTimeout(timeout);
    }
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
      await subscriber.subscribe(this.channel);
      // What was said before it was heard.
      await this.refresh();
    } catch {
      // Without pub/sub they are still read regularly.
    }
  }
}
