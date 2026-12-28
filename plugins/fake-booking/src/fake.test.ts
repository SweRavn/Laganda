// SPDX-License-Identifier: AGPL-3.0-only
// The fake booking system passes the conformance suite, and the suite finds
// what a booking plugin can do wrong.
import {
  type BookingRequestInput,
  definePlugin,
  type Plugin,
  type PluginContext,
  type PluginHttpRequest,
} from "@laganda/plugin-api";
import { checkConformance, testContext } from "@laganda/plugin-api/testing";
import { describe, expect, it } from "vitest";

import { fakeBooking, FakeBookingSystem, signedHeaders } from "./index.ts";

const NOW = new Date("2027-01-11T09:00:00Z");
const HOST = "norrby.fake-booking.example";
const KEY = "correct-horse-battery";
const request: BookingRequestInput = {
  key: "0199a000-0000-7000-8001-000000000001",
  space: "hall-2",
  startsAt: "2027-01-12T17:00:00.000Z",
  endsAt: "2027-01-12T18:30:00.000Z",
  party: { clubName: "IK Norrby", organisationNumber: null, groupName: "F12" },
  purpose: "training",
};

const httpOf = (system: FakeBookingSystem) => (url: string, init: PluginHttpRequest) => {
  const { pathname, search } = new URL(url);
  return system.handle({
    method: init.method ?? "GET",
    path: pathname + search,
    headers: init.headers ?? {},
    body: init.body ?? "",
  });
};
function samplesOf(system: FakeBookingSystem) {
  return {
    now: NOW,
    config: { host: HOST },
    secrets: { apiKey: KEY },
    http: httpOf(system),
    bookings: { requests: [request] },
  };
}
const systemOf = () => {
  const system = new FakeBookingSystem({ apiKey: KEY, now: () => NOW });
  system.fillWithSchool(200);
  return system;
};
const contextOf = (system: FakeBookingSystem): PluginContext =>
  testContext({ ...samplesOf(system), network: [HOST] });
const booking = fakeBooking.bookingSystem!;
const changed = (over: Partial<typeof booking>): Plugin =>
  definePlugin({ ...fakeBooking, bookingSystem: { ...booking, ...over } });

describe("the fake booking system", () => {
  it("passes the conformance suite", async () => {
    expect(await checkConformance(fakeBooking, samplesOf(systemOf()))).toEqual([]);
  });

  it("logs in again when its token is no longer accepted, and gives up on a wrong key", async () => {
    const system = systemOf();
    const ctx = contextOf(system);
    await booking.spaces(ctx);
    system.logOutAll();
    expect(await booking.spaces(ctx)).toHaveLength(3);
    system.changeKey("another");
    await expect(booking.spaces(ctx)).rejects.toMatchObject({ code: "credentials" });
  });

  it("starts over when the system no longer knows the cursor", async () => {
    const system = systemOf();
    const ctx = contextOf(system);
    const window = { spaces: ["hall"], from: NOW.toISOString(), to: "2027-03-01T00:00:00Z" };
    const { cursor } = await booking.sync(ctx, { ...window, cursor: null });
    system.restart();
    expect(await booking.sync(ctx, { ...window, cursor })).toMatchObject({
      expired: true,
      changes: [],
    });
  });

  it("leaves names and titles behind", async () => {
    const system = systemOf();
    const page = await booking.sync(contextOf(system), {
      spaces: ["hall-1"],
      from: NOW.toISOString(),
      to: "2027-02-01T00:00:00Z",
      cursor: null,
    });
    expect(page.changes.length).toBeGreaterThan(10);
    expect(JSON.stringify(page)).not.toContain("Somebody");
  });
});

describe("the conformance suite finds a booking plugin that", () => {
  const problems = async (over: Partial<typeof booking>) =>
    (await checkConformance(changed(over), samplesOf(systemOf()))).join("\n");

  it("books twice for one key", async () => {
    let n = 0;
    expect(
      await problems({
        request: async (ctx, input) => {
          const answer = await booking.request(ctx, input);
          n += 1;
          return { ...answer, ref: `N${n}` };
        },
      }),
    ).toContain("the same key booked twice");
  });

  it("keeps its token where it is not encrypted", async () => {
    expect(
      await problems({
        spaces: async (ctx) => {
          const spaces = await booking.spaces(ctx);
          await ctx.state.set("t", await ctx.secretState.get("token"));
          return spaces;
        },
      }),
    ).toContain("a secret or a token is in the state");
  });

  it("puts its token in a cursor", async () => {
    expect(
      await problems({
        sync: async (ctx, input) => ({
          changes: [],
          more: false,
          cursor: ((await ctx.secretState.get("token")) as { token: string } | null)?.token ?? "x",
          ...(input.cursor ? {} : {}),
        }),
      }),
    ).toContain("a secret or a token is in the state, a cursor or the log");
  });

  it("calls a refused key something else", async () => {
    expect(
      await problems({
        check: async (ctx) => {
          await booking.check(ctx).catch(() => undefined);
          return { done: true };
        },
      }),
    ).toContain("check: 401 gives an answer, not credentials");
  });
});

describe("the manifest's own host", () => {
  const problemsWith = (suffix: string) =>
    checkConformance(
      definePlugin({
        ...fakeBooking,
        manifest: {
          ...fakeBooking.manifest,
          integration: { hostSetting: { setting: "host", suffixes: [suffix] }, webhooks: true },
        },
      }),
    );

  it("cannot be under a suffix where anybody can register a name", async () => {
    for (const suffix of [".com", ".example", ".co.uk", ".github.io", ".nip.io"]) {
      expect(await problemsWith(suffix)).toEqual([
        `integration: anybody can register a name under ${suffix}`,
      ]);
    }
  });
});

it("signs its webhooks as Standard Webhooks says", () => {
  expect(signedHeaders("whsec_c2VjcmV0", "{}", NOW)).toMatchObject({
    "webhook-timestamp": "1799658000",
    "webhook-signature": expect.stringMatching(/^v1,[A-Za-z0-9+/]{43}=$/) as string,
  });
});
