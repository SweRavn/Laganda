// SPDX-License-Identifier: AGPL-3.0-only
// The rest of the server from the console (P3.26 part E2, ADR 0084). As for new
// versions, the API only writes a wish, here a name from a closed list, and the
// host (scripts/lib/server-maintenance.sh) checks everything again by itself.

import { type ActorContext, audit, type Database, operatorActions } from "@laganda/db";
import {
  HOST_SILENT_MINUTES,
  MAINTENANCE_ACTIONS,
  type MaintenanceAction,
  type MaintenanceBlock,
  type MaintenanceRequest,
  type RequestMaintenanceInput,
  RESTART_UPTIME_MINUTES,
  type ServerMaintenance,
} from "@laganda/shared";

import { DomainError, type DomainErrorCode } from "../../platform/domain/domain-error.ts";
import * as repo from "./server-maintenance.repository.ts";

const RUNS = 20;

/** What the one who asks is told when it cannot be done now. */
const REFUSED: Record<MaintenanceBlock, DomainErrorCode> = {
  under_way: "server_update_under_way",
  host_silent: "server_updates_silent",
  turned_off: "server_maintenance_off",
  on_hold: "server_updates_on_hold",
  held_on_server: "server_hold_on_server",
  already: "server_maintenance_already",
  weekly_not_installed: "server_weekly_not_installed",
  system_not_supported: "server_system_part_off",
  system_part_off: "server_system_part_off",
  too_soon: "server_restart_too_soon",
  docker_not_enabled: "server_restart_unsafe",
  service_not_enabled: "server_restart_unsafe",
  containers_not_restarting: "server_restart_unsafe",
  packages_unfinished: "server_restart_unsafe",
};

/** Why an action cannot be asked for, from what the host said last; null when it can. */
export function blockOf(
  action: MaintenanceAction,
  host: repo.HostMachine | null,
  requestIsOpen: boolean,
  now = Date.now(),
): MaintenanceBlock | null {
  if (requestIsOpen) return "under_way";
  if (!host || host.silent) return "host_silent";
  if (!host.turnedOn) return "turned_off";
  switch (action) {
    case "hold":
      return host.hold === "off" ? null : "already";
    case "release":
      return host.hold === "off" ? "already" : host.hold === "host" ? "held_on_server" : null;
    case "weekly_on":
    case "weekly_off":
      if (host.weekly === "not_installed") return "weekly_not_installed";
      return `weekly_${host.weekly}` === action ? "already" : null;
    case "refresh":
      return host.hold === "off" ? null : "on_hold";
    case "os_install":
    case "restart": {
      const { system } = host;
      if (!system) return "system_not_supported";
      if (system.part === "off") return "system_part_off";
      if (host.hold !== "off") return "on_hold";
      if (action === "os_install") return null;
      if (now - Date.parse(system.bootedAt) < RESTART_UPTIME_MINUTES * 60_000) return "too_soon";
      return system.restartBlockers[0] ?? null;
    }
  }
}

export class ServerMaintenanceService {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  read(operator: ActorContext): Promise<ServerMaintenance> {
    return this.db.withActor(operator, async (tx) => {
      const host = await repo.hostMachine(tx, HOST_SILENT_MINUTES);
      const request = await repo.currentRequest(tx);
      const runs = await repo.lastRuns(tx, RUNS);
      const open = request !== null && request.finishedAt === null;
      const actions = MAINTENANCE_ACTIONS.map((action) => {
        const blockedBy = blockOf(action, host, open);
        return [action, { available: blockedBy === null, blockedBy }];
      });
      return {
        host: {
          answers: host !== null && !host.silent,
          reportedAt: host?.reportedAt ?? null,
          turnedOn: host?.turnedOn ?? false,
          busy: host?.busy ?? null,
        },
        hold: host?.hold ?? "off",
        weekly: { state: host?.weekly ?? "not_installed", nextAt: host?.weeklyNextAt ?? null },
        system: host?.system ?? null,
        actions: Object.fromEntries(actions) as ServerMaintenance["actions"],
        request,
        runs,
      };
    });
  }

  request(
    operator: ActorContext,
    { action, reason }: RequestMaintenanceInput,
  ): Promise<MaintenanceRequest> {
    return this.db.withActor(operator, async (tx) => {
      // Two presses are one: the second gets the first one's answer.
      const open = await repo.currentRequest(tx);
      if (open && open.finishedAt === null) return sameOr(open, action);

      const block = blockOf(action, await repo.hostMachine(tx, HOST_SILENT_MINUTES), false);
      if (block) throw new DomainError(REFUSED[block]);

      const written = await repo.insertWork(tx, action);
      if (!written) {
        const other = await repo.currentRequest(tx);
        if (!other) throw new DomainError("server_update_under_way");
        return sameOr(other, action);
      }
      const event = {
        action: `platform.maintenance.${action}`,
        resourceType: "server_update_request",
        resourceId: written.id,
      } as const;
      await audit.record(tx, event);
      // The host does not see a request without this row and its reason.
      await operatorActions.record(tx, { ...event, reason });
      return written;
    });
  }
}

function sameOr(open: MaintenanceRequest, action: MaintenanceAction): MaintenanceRequest {
  if (open.action !== action || open.finishedAt !== null) {
    throw new DomainError("server_update_under_way");
  }
  return open;
}
