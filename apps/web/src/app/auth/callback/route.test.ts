// SPDX-License-Identifier: AGPL-3.0-only
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { api, away, flows, grant, session } = vi.hoisted(() => ({
  api: vi.fn(),
  away: { valkey: false },
  flows: new Map<string, string>(),
  grant: vi.fn(),
  session: { record: null as object | null },
}));

vi.mock("../../../server/api.ts", () => ({ apiFetch: api }));
vi.mock("../../../server/config.ts", () => ({
  webConfig: () => ({ PUBLIC_WEB_URL: "https://club.example", AUTH_RATE_LIMIT_MAX: 10 }),
}));
vi.mock("../../../server/oidc.ts", () => ({
  client: { authorizationCodeGrant: grant },
  oidcClient: () => Promise.resolve({}),
}));
vi.mock("../../../server/rate-limit.ts", () => ({
  allowAuthRequest: () => Promise.resolve(true),
  clientIp: () => "192.0.2.1",
}));
vi.mock("../../../server/sessions.ts", () => ({
  createSession: () => Promise.resolve({ id: "new", csrf: "csrf" }),
  endSession: vi.fn(),
  loadSession: () => Promise.resolve(session.record),
}));
vi.mock("../../../server/valkey.ts", () => ({
  isValkeyUnavailable: (error: unknown) => String(error).includes("valkey"),
  valkey: () => ({
    get: (key: string) => Promise.resolve(flows.get(key) ?? null),
    getdel: (key: string) => {
      if (away.valkey) return Promise.reject(new Error("valkey"));
      const value = flows.get(key) ?? null;
      flows.delete(key);
      return Promise.resolve(value);
    },
  }),
}));

const { GET } = await import("./route.ts");

const FLOW = { verifier: "v", nonce: "n", returnTo: "/join?code=1", invitation: "secret" };
const KEY = "bff:auth-flow:s";
/** Where the login was going, in an address. */
const GOING = "returnTo=%2Fjoin%3Fcode%3D1&invitation=secret";
const AGAIN = "__Host-login-again=1";

async function back(query: string, ...cookies: string[]) {
  const request = new NextRequest(`https://club.example/auth/callback?${query}`, {
    headers: { cookie: cookies.join("; ") },
  });
  const response = await GET(request);
  return {
    to: response.headers.get("location")!.replace("https://club.example", ""),
    marked: response.cookies.get("__Host-login-again")?.value === "1",
    flows: response.cookies.get("__Host-auth-flow")?.value,
  };
}

beforeEach(() => {
  away.valkey = false;
  session.record = null;
  flows.clear();
  flows.set(KEY, JSON.stringify(FLOW));
  grant.mockResolvedValue({ access_token: "a", expiresIn: () => 60, claims: () => ({}) });
  api.mockResolvedValue(Response.json({ detail: "verified_email_required" }, { status: 401 }));
});

describe("the way back from the login", () => {
  it("starts again when this browser did not start it, or it was long ago", async () => {
    const again = { to: "/auth/login/start?again=1", marked: true };
    expect(await back("state=s&code=c")).toMatchObject(again);
    // Nothing of a login that somebody else may have started is taken over.
    expect(flows.has(KEY)).toBe(true);
    flows.clear();
    expect(await back("state=s&code=c", "__Host-auth-flow=s")).toMatchObject(again);
  });

  it("keeps the page and the invitation when the address was confirmed a moment ago", async () => {
    const again = { to: `/auth/login/start?${GOING}&again=1`, marked: true };
    expect(await back("state=s&code=c", "__Host-auth-flow=s")).toMatchObject(again);
    flows.set(KEY, JSON.stringify(FLOW));
    grant.mockRejectedValue(new Error("used"));
    expect(await back("state=s&code=c", "__Host-auth-flow=s")).toMatchObject(again);
  });

  it("does so once, and not for a refusal", async () => {
    expect(await back("state=s&code=c", AGAIN)).toMatchObject({
      to: "/login?error=state",
      marked: false,
    });
    expect((await back("state=s&code=c", "__Host-auth-flow=s", AGAIN)).to).toBe(
      `/login?error=verified_email_required&${GOING}`,
    );
    expect((await back("state=x&error=access_denied")).to).toBe("/login?error=state");
    flows.set(KEY, JSON.stringify(FLOW));
    api.mockResolvedValue(Response.json({ detail: "email_taken" }, { status: 409 }));
    expect((await back("state=s&code=c", "__Host-auth-flow=s")).to).toBe(
      `/login?error=email_taken&${GOING}`,
    );
  });

  it("does not go round for ever when the browser keeps no cookies", async () => {
    flows.set(KEY, JSON.stringify({ ...FLOW, again: true }));
    expect((await back("state=s&code=c")).to).toBe("/login?error=cookies");
  });

  it("leads on when the browser is logged in already (a step back to this address)", async () => {
    session.record = {};
    expect((await back("state=s&code=c")).to).toBe("/");
    flows.clear();
    expect((await back("state=s&code=c", "__Host-auth-flow=s")).to).toBe("/");
  });

  it("forgets this login and not the ones in other tabs", async () => {
    session.record = null;
    api.mockResolvedValue(Response.json({ detail: "email_taken" }, { status: 409 }));
    expect((await back("state=s&code=c", "__Host-auth-flow=other.s")).flows).toBe("other");
    flows.set(KEY, JSON.stringify(FLOW));
    expect((await back("state=s&code=c", "__Host-auth-flow=s")).flows).toBe("");
  });

  it("says so when the API or the session store is away, and keeps where one was going", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const answer of [
      () => Promise.reject(new Error("fetch failed")),
      () => Promise.resolve(new Response("", { status: 503 })),
    ]) {
      flows.set(KEY, JSON.stringify(FLOW));
      api.mockImplementation(answer);
      expect((await back("state=s&code=c", "__Host-auth-flow=s")).to).toBe(
        `/login?error=unavailable&${GOING}`,
      );
    }
    away.valkey = true;
    expect((await back("state=s&code=c", "__Host-auth-flow=s")).to).toBe(
      "/login?error=unavailable",
    );
    log.mockRestore();
  });
});
