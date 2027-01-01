// SPDX-License-Identifier: AGPL-3.0-only
// The rest of the server from the console, besides new versions (P3.26 part E2,
// ADR 0084): the services' security updates, the weekly run, a hold, the
// machine's packages and its restart. The API writes one of these names; the
// host checks it and decides (scripts/lib/server-maintenance.sh).
import { z } from "../zod.ts";
import { OperatorReasonSchema } from "./note.ts";
import { UPDATE_REFUSALS, UPDATE_RESULTS, UPDATE_STATES, UPDATE_STEPS } from "./server-updates.ts";

/** A closed list: none of them takes an argument. */
export const MAINTENANCE_ACTIONS = [
  /** The services' security updates now, as the weekly run makes them. */
  "refresh",
  "weekly_on",
  "weekly_off",
  /** Nothing is updated or restarted, until the release. */
  "hold",
  "release",
  /** The packages of Ubuntu or Debian that wait, without Docker's. */
  "os_install",
  /** The whole machine. */
  "restart",
] as const;
export type MaintenanceAction = (typeof MAINTENANCE_ACTIONS)[number];

/** A machine that started less than this long ago is not restarted again. */
export const RESTART_UPTIME_MINUTES = 30;

export const MAINTENANCE_STEPS = [
  ...UPDATE_STEPS,
  /** The services start again with their new images, one at a time. */
  "services",
  "downloading",
  "installing",
  "restarting",
  /** After an installation or a restart: does everything answer? */
  "health",
] as const;

/** Why the services would not come back by themselves after a restart. */
export const RESTART_BLOCKERS = [
  "docker_not_enabled",
  "service_not_enabled",
  "containers_not_restarting",
  /** A package is half installed: "install" again mends it. */
  "packages_unfinished",
] as const;

/** Why the host said no. */
export const MAINTENANCE_REFUSALS = [
  ...UPDATE_REFUSALS,
  "turned_off",
  "held_on_server",
  "weekly_not_installed",
  "system_part_off",
  "too_soon",
  /** Something did not answer already before the restart. */
  "unhealthy",
  ...RESTART_BLOCKERS,
] as const;

/** Why an action cannot be asked for right now, as far as this server knows. */
export const MAINTENANCE_BLOCKS = [
  /** A request is open, of this kind or an update of the version: one at a time. */
  "under_way",
  "host_silent",
  /** Not turned on, on the server (`sudo scripts/server-maintenance.sh on`). */
  "turned_off",
  "on_hold",
  /** The hold was set on the server itself, and is ended there. */
  "held_on_server",
  /** It is so already: on, off, on hold, not on hold. */
  "already",
  "weekly_not_installed",
  /** The machine has no apt. */
  "system_not_supported",
  /** Turned on for the services only. */
  "system_part_off",
  "too_soon",
  ...RESTART_BLOCKERS,
] as const;
export type MaintenanceBlock = (typeof MAINTENANCE_BLOCKS)[number];

const time = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative();

/** What the host writes about the machine (ops.host_machine.system). */
export const HostSystemSchema = z
  .object({
    /** As the system calls itself: "Ubuntu 24.04.1 LTS". */
    name: z.string(),
    /**
     * Root's part on the server: `off`, `on`, or `outdated`, which works but is
     * older than this version (`sudo scripts/server-maintenance.sh on` again).
     */
    part: z.enum(["off", "on", "outdated"]),
    /** Null when they could not be counted. */
    packages: z
      .object({
        waiting: count,
        /** Of those that wait. */
        security: count,
        /** Docker's own, beside those that wait: installed by hand only. */
        docker: count,
        /** What an ordinary update does not install: held, or given to a few machines first. */
        keptBack: count,
        /** When the machine last asked its sources. An installation asks again first. */
        listsAt: time.nullable(),
      })
      .nullable(),
    /**
     * `needed`: the system says so. `advised`: packages were installed from here
     * since the start, and what runs may still use the old ones.
     */
    restart: z.enum(["needed", "advised", "no"]),
    /** Packages were last installed, by anybody or by the machine itself. */
    lastInstalledAt: time.nullable(),
    bootedAt: time,
    /** What the machine does without being asked (unattended-upgrades). */
    byItself: z.object({
      installs: z.boolean(),
      restarts: z.boolean(),
      /** In the machine's own time, "04:30". */
      restartsAt: z.string().nullable(),
    }),
    restartBlockers: z.array(z.enum(RESTART_BLOCKERS)),
  })
  .openapi("HostSystem");
export type HostSystem = z.infer<typeof HostSystemSchema>;

export const MaintenanceRequestSchema = z
  .object({
    id: z.uuid(),
    /** `deploy`: an update of the version, asked for at /ops/server-updates. */
    action: z.enum(["deploy", ...MAINTENANCE_ACTIONS]),
    version: z.string().nullable(),
    state: z.enum(UPDATE_STATES),
    /** How far it came. */
    step: z.enum(MAINTENANCE_STEPS).nullable(),
    refusal: z.enum(MAINTENANCE_REFUSALS).nullable(),
    createdAt: time,
    /** The host's last word about it. */
    updatedAt: time,
    finishedAt: time.nullable(),
  })
  .openapi("MaintenanceRequest");
export type MaintenanceRequest = z.infer<typeof MaintenanceRequestSchema>;

const availability = z
  .object({
    available: z.boolean(),
    /** Why not; null when it is available. */
    blockedBy: z.enum(MAINTENANCE_BLOCKS).nullable(),
  })
  .openapi("MaintenanceAvailability");

export const ServerMaintenanceSchema = z
  .object({
    host: z.object({
      answers: z.boolean(),
      reportedAt: time.nullable(),
      /** On the server, by somebody with root there. */
      turnedOn: z.boolean(),
      /** What runs just now, also by hand or by itself: a request waits for it. */
      busy: z.enum(["update", "backup"]).nullable(),
    }),
    /** `host`: set on the server itself. */
    hold: z.enum(["off", "console", "host"]),
    weekly: z.object({
      state: z.enum(["on", "off", "not_installed"]),
      nextAt: time.nullable(),
    }),
    /** Null when nothing is known, or the machine has no apt. */
    system: HostSystemSchema.nullable(),
    actions: z.object({
      refresh: availability,
      weekly_on: availability,
      weekly_off: availability,
      hold: availability,
      release: availability,
      os_install: availability,
      restart: availability,
    } satisfies Record<MaintenanceAction, typeof availability>),
    /** The one that is open, whatever it is for; else the latest that is not for a version. */
    request: MaintenanceRequestSchema.nullable(),
    /** The latest, newest first, by hand and by itself too. */
    runs: z.array(
      z.object({
        action: z.enum(["deploy", ...MAINTENANCE_ACTIONS]),
        /** What ran; for `deploy`, what it was updated to. */
        version: z.string(),
        result: z.enum(UPDATE_RESULTS),
        finishedAt: time,
        /** A line from the server's log, in English. */
        detail: z.string().nullable(),
      }),
    ),
  })
  .openapi("ServerMaintenance");
export type ServerMaintenance = z.infer<typeof ServerMaintenanceSchema>;

export const RequestMaintenanceSchema = z
  .object({ action: z.enum(MAINTENANCE_ACTIONS), reason: OperatorReasonSchema })
  .strict()
  .openapi("RequestMaintenance");
export type RequestMaintenanceInput = z.infer<typeof RequestMaintenanceSchema>;
