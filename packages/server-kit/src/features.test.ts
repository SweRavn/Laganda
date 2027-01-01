// SPDX-License-Identifier: AGPL-3.0-only
import {
  type FeatureChoices,
  FEATURES_CHANGED_CHANNEL,
  type FeatureStates,
  INSTALLATION_FEATURES,
} from "@laganda/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import { InstallationFeatures } from "./features.ts";

const env = (on: boolean) =>
  Object.fromEntries(INSTALLATION_FEATURES.map((f) => [f, on])) as FeatureStates;

/** What two processes share: the stored choices, and a pub/sub that can lose what is said. */
function installation() {
  const listeners = new Set<(channel: string, message: string) => void>();
  const store = { choices: {} as FeatureChoices, reachable: true, silent: false, reads: 0 };
  const client = () => {
    const handlers: Record<string, (channel: string, message: string) => void> = {};
    return {
      status: "ready",
      duplicate: () => client(),
      on: (event: string, listener: (channel: string, message: string) => void) =>
        (handlers[event] = listener),
      connect: () => Promise.resolve(),
      subscribe: (channel: string) => {
        expect(channel).toBe(FEATURES_CHANGED_CHANNEL);
        return Promise.resolve(listeners.add(handlers.message!));
      },
      publish: (channel: string, message: string) => {
        if (!store.silent) for (const listener of listeners) listener(channel, message);
        return Promise.resolve();
      },
      quit: () => Promise.resolve(),
    };
  };
  const read = () => {
    store.reads += 1;
    return store.reachable
      ? Promise.resolve({ ...store.choices })
      : Promise.reject(new Error("no"));
  };
  return { store, read, valkey: client };
}

const running: InstallationFeatures[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(running.splice(0).map((f) => f.stop()));
});
async function process(
  shared: ReturnType<typeof installation>,
  states: FeatureStates,
  options: { timeoutMs?: number } = {},
) {
  const features = new InstallationFeatures({
    env: states,
    read: shared.read,
    valkey: shared.valkey(),
    ...options,
  });
  running.push(features);
  await features.start();
  return features;
}

describe("InstallationFeatures", () => {
  it("is as .env says without a choice, and without a database", async () => {
    const shared = installation();
    expect((await process(shared, env(false))).isOn("chat")).toBe(false);
    expect((await process(shared, env(true))).isOn("forum")).toBe(true);
    const alone = new InstallationFeatures({ env: env(true), read: null });
    await alone.start();
    expect(alone.isOn("forum")).toBe(true);
  });

  it("tells the other process at once, both ways, and asks no database for an answer", async () => {
    const shared = installation();
    const [one, two] = [await process(shared, env(false)), await process(shared, env(false))];
    const changes: boolean[] = [];
    two.onChange((on) => changes.push(on.forum));
    for (const choice of ["on", "off"] as const) {
      shared.store.choices = { forum: choice };
      await one.changed();
      expect(one.isOn("forum")).toBe(choice === "on");
      await vi.waitFor(() => expect(two.isOn("forum")).toBe(choice === "on"));
    }
    expect(changes).toEqual([true, false]);
    // Once in each process: the one that says it has read it already.
    const reads = shared.store.reads;
    await one.changed();
    await two.refresh();
    expect(shared.store.reads).toBe(reads + 2);
    const before = shared.store.reads;
    for (let i = 0; i < 1000; i += 1) one.isOn("forum");
    expect(shared.store.reads).toBe(before);
  });

  it("reads again within 20 seconds when the message is lost", async () => {
    vi.useFakeTimers();
    const shared = installation();
    const [one, two] = [await process(shared, env(false)), await process(shared, env(false))];
    shared.store.silent = true;
    shared.store.choices = { chat: "on" };
    await one.changed();
    expect(two.isOn("chat")).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(two.isOn("chat")).toBe(true);
  });

  it("keeps the last known while the database cannot be read", async () => {
    vi.useFakeTimers();
    const shared = installation();
    shared.store.choices = { forum: "on", chat: "off" };
    const features = await process(shared, env(false));
    shared.store.reachable = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect([features.isOn("forum"), features.isOn("chat")]).toEqual([true, false]);
    shared.store.choices = {};
    shared.store.reachable = true;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(features.isOn("forum")).toBe(false);
  });

  it("starts from .env without the database, but for functions with conditions", async () => {
    vi.useFakeTimers();
    const shared = installation();
    shared.store.reachable = false;
    const features = await process(shared, env(true));
    expect(features.isOn("chat")).toBe(true);
    for (const f of [
      "forum",
      "film",
      "my_training",
      "training_friends",
      "development_plans",
    ] as const) {
      expect(features.isOn(f), f).toBe(false);
    }
    // The first answer is waited for more eagerly than the later ones.
    shared.store.choices = { my_training: "off" };
    shared.store.reachable = true;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(features.isOn("forum")).toBe(true);
    expect([features.isOn("my_training"), features.isOn("training_friends")]).toEqual([
      false,
      false,
    ]);
  });

  it("starts although the database never answers", async () => {
    const shared = installation();
    shared.read = () => new Promise(() => undefined);
    const features = await process(shared, env(true), { timeoutMs: 20 });
    expect([features.isOn("chat"), features.isOn("forum")]).toEqual([true, false]);
  });

  it("does not settle for what was read before a change told of meanwhile", async () => {
    const shared = installation();
    const features = await process(shared, env(false));
    let answer: (choices: FeatureChoices) => void = () => undefined;
    const old = new Promise<FeatureChoices>((resolve) => (answer = resolve));
    const later = shared.read;
    const slow = vi.spyOn(
      (features as unknown as { options: { read: () => Promise<FeatureChoices> } }).options,
      "read",
    );
    slow.mockImplementationOnce(() => old).mockImplementation(later);
    const first = features.refresh();
    shared.store.choices = { chat: "on" };
    const second = features.changed();
    answer({});
    await Promise.all([first, second]);
    expect(features.isOn("chat")).toBe(true);
  });
});
