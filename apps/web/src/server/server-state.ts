// SPDX-License-Identifier: AGPL-3.0-only
// Whether the server is up to date, and what there is to do about it, from what
// the API says about its version and about the rest of it (P3.26 parts E and
// E2). The page /ops/updates begins with this.
import type { MaintenanceAction, ServerMaintenance, ServerUpdates } from "@laganda/shared";

export type ServerTodo =
  | { what: "version"; version: string }
  | { what: "packages"; count: number; security: number }
  | { what: "unknownPackages" }
  | { what: "restartNeeded" | "restartAdvised" | "weekly" }
  | { what: "docker"; count: number };

export interface ServerSummary {
  /**
   * `versionOnly`: nothing to do as far as can be seen, which is the version
   * alone, because the server says nothing about the rest.
   */
  state: "working" | "unknown" | "held" | "todo" | "fine" | "versionOnly";
  todos: ServerTodo[];
}

export function serverSummary(updates: ServerUpdates, rest: ServerMaintenance): ServerSummary {
  const open = [updates.request, rest.request].some((r) => r !== null && r.finishedAt === null);
  if (open) return { state: "working", todos: [] };
  if (!updates.host.answers) return { state: "unknown", todos: [] };

  const todos: ServerTodo[] = [];
  const ready = updates.server.followsMain
    ? undefined
    : updates.releases.find((release) => release.status === "ready");
  if (ready) todos.push({ what: "version", version: ready.version });
  const known = rest.host.answers;
  const system = known ? rest.system : null;
  if (system) {
    const { packages } = system;
    if (!packages) todos.push({ what: "unknownPackages" });
    else if (packages.waiting > 0) {
      todos.push({ what: "packages", count: packages.waiting, security: packages.security });
    }
    if (system.restart === "needed") todos.push({ what: "restartNeeded" });
    if (system.restart === "advised") todos.push({ what: "restartAdvised" });
    if (packages && packages.docker > 0) todos.push({ what: "docker", count: packages.docker });
  }
  if (known && rest.weekly.state === "off") todos.push({ what: "weekly" });

  // Said before what waits: nothing of it can be done meanwhile.
  if (updates.host.onHold || (known && rest.hold !== "off")) return { state: "held", todos };
  if (todos.length > 0) return { state: "todo", todos };
  return { state: known && rest.host.turnedOn ? "fine" : "versionOnly", todos };
}

/** The steps the host tells of, in order (scripts/lib/server-maintenance.sh). */
export const STEPS_OF: Readonly<Record<MaintenanceAction, readonly string[]>> = {
  refresh: ["checking", "images", "services"],
  os_install: ["checking", "downloading", "installing", "health"],
  restart: ["checking", "restarting", "health"],
  weekly_on: ["checking"],
  weekly_off: ["checking"],
  hold: ["checking"],
  release: ["checking"],
};

/** The one of two opposite things that can be asked for as it is now. */
export const weeklyAction = (rest: ServerMaintenance): MaintenanceAction =>
  rest.weekly.state === "on" ? "weekly_off" : "weekly_on";
export const holdAction = (rest: ServerMaintenance): MaintenanceAction =>
  rest.hold === "off" ? "hold" : "release";
