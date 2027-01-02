// SPDX-License-Identifier: AGPL-3.0-only
// The start of a login, and the way on from login pages that have none.
import { NextRequest, type NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { away, flows, session } = vi.hoisted(() => ({
  away: { provider: false, valkey: false },
  flows: new Map<string, string>(),
  session: { record: null as object | null },
}));
const gone = () => Promise.reject(new Error("valkey"));

vi.mock("../../../server/config.ts", () => ({
  oidcConfigured: () => true,
  webConfig: () => ({ PUBLIC_WEB_URL: "https://club.example", AUTH_RATE_LIMIT_MAX: 10 }),
}));
vi.mock("../../../server/oidc.ts", () => ({
  client: {
    buildAuthorizationUrl: (_: unknown, query: { state: string }) =>
      new URL(`https://auth.example/authorize?state=${query.state}`),
    calculatePKCECodeChallenge: () => Promise.resolve("challenge"),
    randomNonce: () => "nonce",
    randomPKCECodeVerifier: () => "verifier",
    randomState: () => "new",
  },
  redirectUri: () => "https://club.example/auth/callback",
  scopes: () => "openid",
  oidcClient: () => (away.provider ? Promise.reject(new Error("502")) : Promise.resolve({})),
}));
vi.mock("../../../server/rate-limit.ts", () => ({
  allowAuthRequest: () => Promise.resolve(true),
  clientIp: () => "192.0.2.1",
}));
vi.mock("../../../server/sessions.ts", () => ({
  loadSession: () => Promise.resolve(session.record),
}));
vi.mock("../../../server/valkey.ts", () => ({
  UNAVAILABLE_PATH: "/unavailable",
  isValkeyUnavailable: (error: unknown) => String(error).includes("valkey"),
  valkey: () => ({
    mget: (keys: string[]) =>
      away.valkey ? gone() : Promise.resolve(keys.map((key) => flows.get(key) ?? null)),
    set: (key: string, value: string) => {
      if (away.valkey) return gone();
      flows.set(key, value);
      return Promise.resolve("OK");
    },
  }),
}));

const start = await import("./start/route.ts");
const again = await import("./again/route.ts");
const done = await import("../second-factor/done/route.ts");

const FLOW = { verifier: "v", nonce: "n", returnTo: "/join/abc?x=1", invitation: "secret" };
const GOING = "returnTo=%2Fjoin%2Fabc%3Fx%3D1&invitation=secret";

async function ask(
  route: { GET: (request: NextRequest) => Promise<NextResponse> },
  query = "",
  ...cookies: string[]
) {
  const response = await route.GET(
    new NextRequest(`https://club.example/auth${query}`, {
      headers: { cookie: cookies.join("; ") },
    }),
  );
  return {
    to: response.headers.get("location")!.replace("https://club.example", ""),
    flows: response.cookies.get("__Host-auth-flow")?.value,
    marked: response.cookies.get("__Host-login-again")?.value === "1",
  };
}

beforeEach(() => {
  away.provider = false;
  away.valkey = false;
  session.record = null;
  flows.clear();
  flows.set("bff:auth-flow:old", JSON.stringify(FLOW));
});

describe("the start of a login", () => {
  it("leaves the logins in other tabs as they are, and forgets the oldest of many", async () => {
    expect(await ask(start, "", "__Host-auth-flow=old")).toMatchObject({
      to: "https://auth.example/authorize?state=new",
      flows: "new.old",
    });
    expect((await ask(start, "", "__Host-auth-flow=e.d.c.b.a")).flows).toBe("new.e.d.c.b");
  });

  it("says so when Zitadel does not answer, and keeps where one was going", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    away.provider = true;
    expect((await ask(start, `?${GOING}`)).to).toBe(`/login?error=unavailable&${GOING}`);
    log.mockRestore();
  });

  it("never leads to another site", async () => {
    await ask(start, "?returnTo=https%3A%2F%2Fevil.example%2F");
    expect(JSON.parse(flows.get("bff:auth-flow:new")!)).toMatchObject({ returnTo: "/" });
  });
});

describe("the way on from the login pages", () => {
  it("starts the login again that this browser had begun", async () => {
    expect(await ask(again, "", "__Host-auth-flow=gone.old")).toMatchObject({
      to: `/auth/login/start?${GOING}`,
      marked: false,
    });
  });

  it("does so by itself once, for an address whose login is over", async () => {
    expect(await ask(again, "?from=lost", "__Host-auth-flow=old")).toMatchObject({
      to: `/auth/login/start?${GOING}&again=1`,
      marked: true,
    });
    expect(
      (await ask(again, "?from=lost", "__Host-auth-flow=old", "__Host-login-again=1")).to,
    ).toBe(`/login?error=stale&${GOING}`);
    // The app's login, perhaps: one in a web page would not help it.
    expect((await ask(again, "?from=lost")).to).toBe("/login?notice=stopped");
  });

  it("says that the address is confirmed where no login waits for it", async () => {
    expect((await ask(again, "?from=confirmed")).to).toBe("/login?notice=confirmed");
    expect((await ask(again)).to).toBe("/login?notice=stopped");
  });

  it("leads on when one is logged in already, and back to adding a second factor", async () => {
    session.record = {};
    expect((await ask(again, "", "__Host-auth-flow=old")).to).toBe("/join/abc?x=1");
    expect((await ask(again, "?from=lost")).to).toBe("/");
    expect((await ask(again, "", "__Host-second-factor=%2Fme%2Fprofile")).to).toBe(
      "/auth/second-factor/done",
    );
  });

  it("says so when the session store is away", async () => {
    away.valkey = true;
    expect((await ask(again, "", "__Host-auth-flow=old")).to).toBe("/login?error=unavailable");
  });

  it("says that something is done to whoever is not logged in here (a new password)", async () => {
    expect((await ask(done)).to).toBe("/login?notice=done");
    session.record = {};
    expect((await ask(done)).to).toBe("/");
  });
});
