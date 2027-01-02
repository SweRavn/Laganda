// SPDX-License-Identifier: AGPL-3.0-only
// The way on from the login pages when they cannot go on themselves (ADR
// 0005). Caddy leads here, because those pages do not know our address:
//   ?from=lost       an address that answers with an error: the login it
//                    belongs to is over. Started again by itself, once, when
//                    this browser has one on its way.
//   ?from=confirmed  the address was confirmed in a browser that has no login
//                    waiting: upstream's page ends there.
//   (nothing)        somebody pressed "start again".
// Nothing in the address says where to go: that comes from the login this
// browser started, or is the start page.

import type { NextRequest, NextResponse } from "next/server";

import {
  FLOW_COOKIE,
  LOGIN_AGAIN_COOKIE,
  loginAgainCookieOptions,
  SECOND_FACTOR_COOKIE,
  SESSION_COOKIE,
} from "../../../../server/cookies.ts";
import { redirectTo } from "../../../../server/http.ts";
import { loginPagePath, newestFlow, startAgainPath } from "../../../../server/login-flow.ts";
import { loadSession } from "../../../../server/sessions.ts";
import { isValkeyUnavailable } from "../../../../server/valkey.ts";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const from = request.nextUrl.searchParams.get("from");
  const cookie = (name: string) => request.cookies.get(name)?.value;
  try {
    const flow = await newestFlow(cookie(FLOW_COOKIE));
    // Logged in already, in another tab or before a step back: on to the page,
    // or to the one about the second factor when that is what was being added.
    if (await loadSession(cookie(SESSION_COOKIE)))
      return redirectTo(
        cookie(SECOND_FACTOR_COOKIE) !== undefined
          ? "/auth/second-factor/done"
          : (flow?.returnTo ?? "/"),
      );
    // Nothing begun here, or in the app, whose login cannot go on in a web page.
    if (!flow)
      return redirectTo(loginPagePath({ notice: from === "confirmed" ? "confirmed" : "stopped" }));
    const byItself = from === "lost" || from === "confirmed";
    if (byItself && cookie(LOGIN_AGAIN_COOKIE) !== undefined)
      return redirectTo(loginPagePath({ error: "stale" }, flow));
    const response = redirectTo(startAgainPath(flow, byItself));
    if (byItself) response.cookies.set(LOGIN_AGAIN_COOKIE, "1", loginAgainCookieOptions);
    return response;
  } catch (error) {
    if (!isValkeyUnavailable(error)) throw error;
    return redirectTo(loginPagePath({ error: "unavailable" }));
  }
}
