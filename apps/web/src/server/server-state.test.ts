// SPDX-License-Identifier: AGPL-3.0-only
// The sentence at the top of /ops/updates: when the server is up to date, and
// what is listed when it is not.
import { MAINTENANCE_ACTIONS, type ServerMaintenance, type ServerUpdates } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { holdAction, serverSummary, STEPS_OF, weeklyAction } from "./server-state.ts";

const release = (version: string, status: "ready" | "testing" | "unsigned") => ({
  version,
  releasedAt: "2026-12-01T10:00:00.000Z",
  notes: "",
  migrations: 0,
  large: false,
  status,
  commit: null,
  readyFrom: null,
});
const updates = (more: Partial<ServerUpdates> = {}): ServerUpdates => ({
  host: { answers: true, onHold: false, reportedAt: "2026-12-28T10:00:00.000Z" },
  server: { version: "v1.0.0", followsMain: false, updatedAt: null, last: null },
  testServer: null,
  releases: [],
  approval: { on: false, keys: [] },
  request: null,
  ...more,
});
const free = { available: true, blockedBy: null };
const system = (more: Partial<NonNullable<ServerMaintenance["system"]>> = {}) => ({
  name: "Ubuntu 24.04.1 LTS",
  part: "on" as const,
  packages: { waiting: 0, security: 0, docker: 0, keptBack: 0, listsAt: null },
  restart: "no" as const,
  lastInstalledAt: null,
  bootedAt: "2026-12-20T10:00:00.000Z",
  byItself: { installs: true, restarts: false, restartsAt: null },
  restartBlockers: [],
  ...more,
});
const rest = (more: Partial<ServerMaintenance> = {}): ServerMaintenance => ({
  host: { answers: true, reportedAt: "2026-12-28T10:00:00.000Z", turnedOn: true, busy: null },
  hold: "off",
  weekly: { state: "on", nextAt: null },
  system: system(),
  actions: Object.fromEntries(
    MAINTENANCE_ACTIONS.map((a) => [a, free]),
  ) as ServerMaintenance["actions"],
  request: null,
  runs: [],
  ...more,
});
const work = (finishedAt: string | null) => ({
  id: "01234567-89ab-7def-8123-456789abcdef",
  action: "restart" as const,
  version: null,
  state: finishedAt ? ("ok" as const) : ("running" as const),
  step: null,
  refusal: null,
  createdAt: "2026-12-28T10:00:00.000Z",
  updatedAt: "2026-12-28T10:00:00.000Z",
  finishedAt,
});

describe("serverSummary", () => {
  it("is fine when nothing waits anywhere", () => {
    expect(serverSummary(updates(), rest())).toEqual({ state: "fine", todos: [] });
    // Versions that are still being tested, or cannot be used, are nothing to do.
    const waiting = updates({
      releases: [release("v1.2.0", "unsigned"), release("v1.1.0", "testing")],
    });
    expect(serverSummary(waiting, rest()).state).toBe("fine");
    // A request that is over does not count.
    expect(
      serverSummary(updates(), rest({ request: work("2026-12-28T10:05:00.000Z") })).state,
    ).toBe("fine");
  });

  it("lists everything there is to do, the version first", () => {
    const summary = serverSummary(
      updates({ releases: [release("v1.2.0", "testing"), release("v1.1.0", "ready")] }),
      rest({
        weekly: { state: "off", nextAt: null },
        system: system({
          restart: "needed",
          packages: { waiting: 7, security: 3, docker: 2, keptBack: 1, listsAt: null },
        }),
      }),
    );
    expect(summary).toEqual({
      state: "todo",
      todos: [
        { what: "version", version: "v1.1.0" },
        { what: "packages", count: 7, security: 3 },
        { what: "restartNeeded" },
        { what: "docker", count: 2 },
        { what: "weekly" },
      ],
    });
  });

  it("tells an advised restart and uncounted packages apart from what is needed", () => {
    const { todos } = serverSummary(
      updates(),
      rest({ system: system({ restart: "advised", packages: null }) }),
    );
    expect(todos).toEqual([{ what: "unknownPackages" }, { what: "restartAdvised" }]);
  });

  it("offers a test server no version", () => {
    const test = updates({
      server: { version: "sha-1", followsMain: true, updatedAt: null, last: null },
      releases: [release("v1.1.0", "ready")],
    });
    expect(serverSummary(test, rest()).state).toBe("fine");
  });

  it("says that something is under way before anything else", () => {
    expect(serverSummary(updates(), rest({ request: work(null), hold: "console" }))).toEqual({
      state: "working",
      todos: [],
    });
  });

  it("says that updates are paused, with what waits meanwhile", () => {
    const held = serverSummary(
      updates(),
      rest({ hold: "host", system: system({ restart: "needed" }) }),
    );
    expect(held).toEqual({ state: "held", todos: [{ what: "restartNeeded" }] });
    const old = updates({ host: { answers: true, onHold: true, reportedAt: null } });
    expect(serverSummary(old, rest()).state).toBe("held");
  });

  it("does not call a server up to date when it says nothing of the rest", () => {
    const silent = { answers: false, reportedAt: null, turnedOn: false, busy: null };
    expect(serverSummary(updates(), rest({ host: silent }))).toEqual({
      state: "versionOnly",
      todos: [],
    });
    // What it said long ago is not what waits now.
    const stale = rest({ host: silent, system: system({ restart: "needed" }), hold: "console" });
    expect(serverSummary(updates(), stale).state).toBe("versionOnly");
    const off = rest({ host: { answers: true, reportedAt: "x", turnedOn: false, busy: null } });
    expect(serverSummary(updates(), off).state).toBe("versionOnly");
    const nothing = updates({ host: { answers: false, onHold: false, reportedAt: null } });
    expect(serverSummary(nothing, rest()).state).toBe("unknown");
  });
});

describe("the buttons", () => {
  it("has steps for every action, beginning with the check", () => {
    for (const action of MAINTENANCE_ACTIONS) expect(STEPS_OF[action][0]).toBe("checking");
  });

  it("offers the opposite of how it is", () => {
    expect(weeklyAction(rest())).toBe("weekly_off");
    expect(weeklyAction(rest({ weekly: { state: "off", nextAt: null } }))).toBe("weekly_on");
    expect(weeklyAction(rest({ weekly: { state: "not_installed", nextAt: null } }))).toBe(
      "weekly_on",
    );
    expect(holdAction(rest())).toBe("hold");
    expect(holdAction(rest({ hold: "console" }))).toBe("release");
    expect(holdAction(rest({ hold: "host" }))).toBe("release");
  });
});
