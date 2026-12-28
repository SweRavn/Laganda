// SPDX-License-Identifier: AGPL-3.0-only
// A plugin for a booking system that does not exist (P3.15 part D, ADR 0051
// and 0079): it proves the contract's `booking-system` capability against
// system.ts, over HTTP, as a plugin for a real one would. Never installed in
// production (`apps/api/src/plugins.ts`).

import {
  type BookingChange,
  definePlugin,
  IntegrationError,
  jsonAnswer,
  type PluginContext,
  type PluginHttpResponse,
} from "@laganda/plugin-api";
import { z } from "@laganda/shared";

import { TEXTS } from "./texts.ts";

export * from "./system.ts";

/** The names the fake system runs under: reserved for examples, so nobody ever answers there. */
export const FAKE_BOOKING_SUFFIX = ".fake-booking.example";

const TokenSchema = z.object({ token: z.string(), expiresIn: z.number() });
const SpacesSchema = z.object({
  spaces: z.array(z.object({ id: z.string(), name: z.string() })),
});
// Only what is needed is read: the system also sends names and titles.
const ChangesSchema = z.object({
  cursor: z.string(),
  more: z.boolean(),
  bookings: z.array(
    z.object({
      id: z.string(),
      spaces: z.array(z.string()),
      startsAt: z.string(),
      endsAt: z.string(),
      status: z.enum(["waiting", "confirmed", "declined", "cancelled"]),
      key: z.string().nullable(),
      own: z.boolean(),
    }),
  ),
});
const BookedSchema = z.object({
  id: z.string(),
  status: z.enum(["waiting", "confirmed", "declined", "cancelled"]),
});

const TOKEN = "token";
const url = (ctx: PluginContext, path: string) =>
  `https://${String(ctx.config.host).trim().toLowerCase()}/v1/${path}`;

async function logIn(ctx: PluginContext): Promise<string> {
  const response = await ctx.http.request(url(ctx, "token"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ apiKey: ctx.secrets.apiKey ?? "" }),
  });
  const { token, expiresIn } = jsonAnswer(response, TokenSchema, ctx.now());
  await ctx.secretState.set(TOKEN, {
    token,
    expiresAt: ctx.now().getTime() + (expiresIn - 60) * 1000,
  });
  return token;
}

/** A call with the token there is; a token that is no longer accepted is renewed once. */
async function call(
  ctx: PluginContext,
  method: "GET" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
): Promise<PluginHttpResponse> {
  const send = (token: string) =>
    ctx.http.request(url(ctx, path), {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const known = (await ctx.secretState.get(TOKEN)) as { token: string; expiresAt: number } | null;
  if (known && known.expiresAt > ctx.now().getTime()) {
    const response = await send(known.token);
    if (response.status !== 401) return response;
  }
  return send(await logIn(ctx));
}

const DONE = { done: true } as const;
const nothing = z.unknown();

export const fakeBooking = definePlugin({
  manifest: {
    id: "dev.laganda.fake-booking",
    version: "1.0.0",
    publisher: "Laganda",
    licence: "AGPL-3.0-only",
    pluginApi: "^1.6.0",
    capabilities: ["booking-system"],
    regions: ["SE", "NO"],
    data: ["bookingParty", "bookingPurpose"],
    config: [{ key: "host", type: "text", label: "host", required: true, maxLength: 200 }],
    secrets: ["apiKey"],
    integration: {
      hostSetting: { setting: "host", suffixes: [FAKE_BOOKING_SUFFIX] },
      syncMinutes: 15,
      webhooks: true,
    },
    texts: TEXTS,
  },
  bookingSystem: {
    check: async (ctx) => {
      await logIn(ctx);
      return DONE;
    },
    spaces: async (ctx) =>
      jsonAnswer(await call(ctx, "GET", "spaces"), SpacesSchema, ctx.now()).spaces.map(
        ({ id, name }) => ({ ref: id, name }),
      ),
    sync: async (ctx, { cursor, spaces, from, to }) => {
      const query = new URLSearchParams({ spaces: spaces.join(","), from, to });
      if (cursor) query.set("cursor", cursor);
      const response = await call(ctx, "GET", `changes?${query}`);
      if (response.status === 410 && cursor) {
        return { changes: [], cursor, more: false, expired: true };
      }
      const page = jsonAnswer(response, ChangesSchema, ctx.now());
      const changes = page.bookings.flatMap((b): BookingChange[] => {
        const busy: BookingChange =
          b.status === "confirmed" && b.spaces.length > 0
            ? {
                kind: "busy",
                ref: b.id,
                spaces: b.spaces,
                startsAt: b.startsAt,
                endsAt: b.endsAt,
                own: b.own,
              }
            : { kind: "free", ref: b.id };
        return b.key !== null && b.status !== "waiting"
          ? [busy, { kind: "answer", key: b.key, ref: b.id, status: b.status }]
          : b.key !== null
            ? []
            : [busy];
      });
      return { changes, cursor: page.cursor, more: page.more };
    },
    request: async (ctx, input) => {
      const { id, status } = jsonAnswer(
        await call(ctx, "PUT", `bookings/${input.key}`, {
          space: input.space,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          customer: [input.party?.clubName, input.party?.groupName].filter(Boolean).join(", "),
          customerNumber: input.party?.organisationNumber ?? null,
          purpose: input.purpose ?? null,
        }),
        BookedSchema,
        ctx.now(),
      );
      return { ref: id, status: status === "cancelled" ? "declined" : status };
    },
    cancel: async (ctx, { key }) => {
      const response = await call(ctx, "DELETE", `bookings/${key}`);
      if (response.status === 404) return { status: "unknown" };
      jsonAnswer(response, nothing, ctx.now());
      return { status: "cancelled" };
    },
    subscribe: async (ctx, input) => {
      if (!input.url.startsWith("https://")) throw new IntegrationError("bad_answer");
      jsonAnswer(await call(ctx, "PUT", "webhook", input), nothing, ctx.now());
      return DONE;
    },
    unsubscribe: async (ctx) => {
      jsonAnswer(await call(ctx, "DELETE", "webhook"), nothing, ctx.now());
      return DONE;
    },
  },
});
