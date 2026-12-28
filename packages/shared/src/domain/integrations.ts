// SPDX-License-Identifier: AGPL-3.0-only
// Integrations (P3.15 part D, ADR 0051 as amended): a club's connection to a
// system outside through a plugin, and which outside spaces a place of the
// club's is (ADR 0079 decision 12). Credentials never appear here.
import { z } from "../zod.ts";
import { ClubPluginParamsSchema } from "./plugins.ts";

const instant = z.iso.datetime({ offset: true });
/** The outside system's own ID of a space. */
const externalRef = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,99}$/);

export const INTEGRATION_STATUSES = [
  /** Never connected, or disconnected. */
  "off",
  "active",
  "paused",
  /** The host has stopped it; it is connected again by hand. */
  "stopped",
] as const;
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];

export const INTEGRATION_STOP_REASONS = [
  /** The outside system refuses the credentials. */
  "credentials",
  /** It has failed too many times in a row. */
  "failures",
  /** The plugin's settings or secrets have changed. */
  "settings",
  /** The plugin was turned off. */
  "plugin",
] as const;
export type IntegrationStopReason = (typeof INTEGRATION_STOP_REASONS)[number];

/** Why a connection stops by itself after this many failed runs in a row (ADR 0051). */
export const INTEGRATION_FAILURES = 10;
export const INTEGRATION_RUN_RETENTION_DAYS = 90;

export const IntegrationConnectionSchema = z
  .object({
    pluginId: z.string(),
    /** One of INTEGRATION_STATUSES. */
    status: z.string(),
    /** One of INTEGRATION_STOP_REASONS, when it is stopped. */
    stopReason: z.string().nullable(),
    /** The last time everything went well. */
    lastSyncAt: instant.nullable(),
    /** While it is active. */
    nextSyncAt: instant.nullable(),
    /** credentials, rate_limited, unavailable or bad_answer; null: the last run went well. */
    lastError: z.string().nullable(),
    errorSince: instant.nullable(),
    syncMinutes: z.int(),
    /** The outside system tells when something has changed. */
    webhook: z.boolean(),
    /** What is sent out about the club: the data the plugin declares (`bookingParty`, …). */
    sends: z.array(z.string()),
    /** Hosts it is called at. */
    hosts: z.array(z.string()),
    /** The outside system's spaces when it was connected. */
    spaces: z.array(z.object({ ref: z.string(), name: z.string() })),
    /** The latest runs that did something or failed, newest first. */
    runs: z.array(
      z.object({
        startedAt: instant,
        /** `ok` or the error's code. */
        outcome: z.string(),
        received: z.int(),
        sent: z.int(),
      }),
    ),
  })
  .openapi("IntegrationConnection");
export type IntegrationConnection = z.infer<typeof IntegrationConnectionSchema>;

export const IntegrationParamsSchema = ClubPluginParamsSchema;
export const IntegrationActionSchema = z.object({}).strict().openapi("IntegrationAction");
export const IntegrationHookParamsSchema = z.object({ token: z.string().max(200) });

// --- A place in the outside system -------------------------------------------------

export const BookingSourceSchema = z
  .object({
    /** The connection whose system decides about the place; null: the club does. */
    connectionId: z.uuid().nullable(),
    /** The club's connected booking systems. */
    systems: z.array(
      z.object({
        connectionId: z.uuid(),
        pluginId: z.string(),
        name: z.string(),
        status: z.string(),
        spaces: z.array(z.object({ ref: z.string(), name: z.string() })),
      }),
    ),
    /** The place's spaces, and which outside space each one is. */
    spaces: z.array(
      z.object({ id: z.uuid(), name: z.string(), externalRef: z.string().nullable() }),
    ),
    /** Coming times booked here before it was connected: the outside system does not know them. */
    unknownThere: z.int(),
  })
  .openapi("BookingSource");
export type BookingSource = z.infer<typeof BookingSourceSchema>;

export const UpdateBookingSourceSchema = z
  .object({
    connectionId: z.uuid().nullable(),
    spaces: z
      .array(z.object({ id: z.uuid(), externalRef: externalRef.nullable() }).strict())
      .max(60)
      .default([]),
  })
  .strict()
  .refine((v) => v.connectionId === null || v.spaces.some((s) => s.externalRef !== null), {
    path: ["spaces"],
    message: "required",
  })
  .openapi("UpdateBookingSource");
export type UpdateBookingSourceInput = z.input<typeof UpdateBookingSourceSchema>;
