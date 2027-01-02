// SPDX-License-Identifier: AGPL-3.0-only
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { api, flows, grant } = vi.hoisted(() => ({
  api: vi.fn(),
  flows: new Map<string, string>(),
  grant: vi.fn(),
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
  loadSession: () => Promise.resolve(null),
}));
vi.mock("../../../server/valkey.ts", () => ({
  valkey: () => ({
    getdel: (key: string) => {
      const value = flows.get(key) ?? null;
      flows.delete(key);
      return Promise.resolve(value);
    },
  }),
}));
vi.mock("../login/start/route.ts", () => ({ flowKey: (state: string) => state }));

const { GET } = await import("./route.ts");

const FLOW = { verifier: "v", nonce: "n", returnTo: "/join?code=1", invitation: "secret" };
const AGAIN = "__Host-login-again=1";

async function back(query: string, ...cookies: string[]) {
  const request = new NextRequest(`https://club.example/auth/callback?${query}`, {
    headers: { cookie: cookies.join("; ") },
  });
  const response = await GET(request);
  return {
    to: response.headers.get("location")!.replace("https://club.example", ""),
    marked: response.cookies.get("__Host-login-again")?.value === "1",
  };
}

beforeEach(() => {
  flows.clear();
  flows.set("s", JSON.stringify(FLOW));
  grant.mockResolvedValue({ access_token: "a", expiresIn: () => 60, claims: () => ({}) });
  api.mockResolvedValue(Response.json({ detail: "verified_email_required" }, { status: 401 }));
});

describe("the way back from the login", () => {
  it("starts again when this browser did not start it, or it was long ago", async () => {
    expect(await back("state=s&code=c")).toEqual({ to: "/auth/login/start", marked: true });
    // Nothing of a login that somebody else may have started is taken over.
    expect(flows.has("s")).toBe(true);
    flows.clear();
    expect(await back("state=s&code=c", "__Host-auth-flow=s")).toEqual({
      to: "/auth/login/start",
      marked: true,
    });
  });

  it("keeps the page and the invitation when the address was confirmed a moment ago", async () => {
    const to = "/auth/login/start?returnTo=%2Fjoin%3Fcode%3D1&invitation=secret";
    expect(await back("state=s&code=c", "__Host-auth-flow=s")).toEqual({ to, marked: true });
    flows.set("s", JSON.stringify(FLOW));
    grant.mockRejectedValue(new Error("used"));
    expect(await back("state=s&code=c", "__Host-auth-flow=s")).toEqual({ to, marked: true });
  });

  it("does so once, and not for a refusal", async () => {
    expect(await back("state=s&code=c", AGAIN)).toEqual({
      to: "/login?error=state",
      marked: false,
    });
    expect((await back("state=s&code=c", "__Host-auth-flow=s", AGAIN)).to).toBe(
      "/login?error=verified_email_required",
    );
    expect((await back("state=x&error=access_denied")).to).toBe("/login?error=state");
    flows.set("s", JSON.stringify(FLOW));
    api.mockResolvedValue(Response.json({ detail: "email_taken" }, { status: 409 }));
    expect((await back("state=s&code=c", "__Host-auth-flow=s")).to).toBe(
      "/login?error=email_taken",
    );
  });
});
