// SPDX-License-Identifier: AGPL-3.0-only
// Zitadel redirects here with the authorization code. The code is exchanged
// (checking state, nonce and PKCE), the API is called once to resolve (or
// create) the person, and a new session is created: a fresh session ID on
// every login, so a planted (fixated) cookie is never reused.
//
// A login that cannot be finished here is started again, once: whoever opened
// the link in Zitadel's email in another tab or browser, or long after, is
// logged in at Zitadel by then and comes straight back. What cannot be helped
// that way ends on our login page, which says what happened (login-message.ts).

import { ACCOUNT_INVITATION_HEADER, MeResponseSchema } from "@laganda/shared";
import { type NextRequest, NextResponse } from "next/server";

import { apiFetch } from "../../../server/api.ts";
import { webConfig } from "../../../server/config.ts";
import {
  FLOW_COOKIE,
  flowCookieOptions,
  LOGIN_AGAIN_COOKIE,
  loginAgainCookieOptions,
  SESSION_COOKIE,
} from "../../../server/cookies.ts";
import { describeDevice } from "../../../server/device.ts";
import { redirectTo, setSessionCookies, siteUrl } from "../../../server/http.ts";
import {
  flowKey,
  flowStates,
  type LoginFlow,
  loginPagePath,
  startAgainPath,
  withoutFlow,
} from "../../../server/login-flow.ts";
import { client, oidcClient } from "../../../server/oidc.ts";
import { allowAuthRequest, clientIp } from "../../../server/rate-limit.ts";
import { createSession, endSession, loadSession } from "../../../server/sessions.ts";
import { isValkeyUnavailable, valkey } from "../../../server/valkey.ts";

export const dynamic = "force-dynamic";

/** What Zitadel gets to take in that an address was confirmed, before the login starts again. */
const CONFIRMED_WAIT_MS = 1_500;
/** An API that does not answer at all (being replaced) is said, not waited for. */
const API_WAIT_MS = 15_000;

/** This login is over; the ones in other tabs are not. */
function forget(request: NextRequest, response: NextResponse): NextResponse {
  const left = withoutFlow(
    request.cookies.get(FLOW_COOKIE)?.value,
    request.nextUrl.searchParams.get("state"),
  );
  if (left) response.cookies.set(FLOW_COOKIE, left, flowCookieOptions);
  else response.cookies.delete({ name: FLOW_COOKIE, path: "/", secure: true });
  return response;
}

function failed(request: NextRequest, reason: string, flow?: LoginFlow): NextResponse {
  const response = forget(request, redirectTo(loginPagePath({ error: reason }, flow)));
  response.cookies.delete({ name: LOGIN_AGAIN_COOKIE, path: "/", secure: true });
  return response;
}

/** Starts the login again, with what it was for when we know that; the second time it has failed. */
function again(request: NextRequest, reason: string, flow?: LoginFlow): NextResponse {
  // Zitadel's own refusal would only come back.
  if (request.cookies.has(LOGIN_AGAIN_COOKIE) || request.nextUrl.searchParams.has("error"))
    return failed(request, reason, flow);
  const response = forget(request, redirectTo(startAgainPath(flow, true)));
  response.cookies.set(LOGIN_AGAIN_COOKIE, "1", loginAgainCookieOptions);
  return response;
}

/** A login that this browser did not start, has finished, or has forgotten. */
async function notOurs(request: NextRequest, reason: string, state: string | null) {
  // A step back to this address, or the link in the email after all was done.
  if (await loadSession(request.cookies.get(SESSION_COOKIE)?.value)) return redirectTo("/");
  // Started again by itself already, and the browser kept no cookie of it:
  // without this it would go round for ever.
  if (state && !request.cookies.has(FLOW_COOKIE) && flowStates(state).length === 1) {
    const raw = await valkey().get(flowKey(state));
    if (raw && (JSON.parse(raw) as LoginFlow).again) return failed(request, "cookies");
  }
  return again(request, reason);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = webConfig();
  if (!(await allowAuthRequest(clientIp(request.headers), config.AUTH_RATE_LIMIT_MAX)))
    return failed(request, "rate_limited");
  let flow: LoginFlow | undefined;
  try {
    const state = request.nextUrl.searchParams.get("state");
    if (!state || !flowStates(request.cookies.get(FLOW_COOKIE)?.value).includes(state))
      return await notOurs(request, "state", state);
    const raw = await valkey().getdel(flowKey(state));
    if (!raw) return await notOurs(request, "expired", state);
    flow = JSON.parse(raw) as LoginFlow;
    return await finish(request, state, flow);
  } catch (error) {
    // The API or the session store is away for a moment. At Zitadel the person
    // is logged in, so the button on our page is all that is left to press.
    if (!(error instanceof AwayError) && !isValkeyUnavailable(error)) throw error;
    console.warn("login: the API or the session store did not answer");
    return failed(request, "unavailable", flow);
  }
}

/** The API did not answer, or not with an answer. */
class AwayError extends Error {}

async function finish(request: NextRequest, state: string, flow: LoginFlow): Promise<NextResponse> {
  const config = webConfig();
  let tokens;
  try {
    // The URL Zitadel redirected to, as the browser saw it (not the internal one).
    const callbackUrl = new URL(siteUrl(`/auth/callback${request.nextUrl.search}`));
    tokens = await client.authorizationCodeGrant(await oidcClient(config), callbackUrl, {
      pkceCodeVerifier: flow.verifier,
      expectedState: state,
      expectedNonce: flow.nonce,
      idTokenExpected: true,
    });
  } catch {
    return again(request, "token", flow);
  }

  const apiTokens = { accessToken: tokens.access_token, idToken: tokens.id_token ?? null };
  const me = await apiFetch("/api/v1/me", apiTokens, {
    headers: flow.invitation ? { [ACCOUNT_INVITATION_HEADER]: flow.invitation } : {},
    signal: AbortSignal.timeout(API_WAIT_MS),
  }).catch(() => {
    throw new AwayError();
  });
  if (me.status >= 500) throw new AwayError();
  if (me.status === 429) return failed(request, "rate_limited", flow);
  if (!me.ok) {
    const detail = ((await me.json().catch(() => ({}))) as { detail?: string }).detail;
    // Confirmed a moment ago, and the ID token did not know it yet.
    if (detail === "verified_email_required") {
      await new Promise((resolve) => setTimeout(resolve, CONFIRMED_WAIT_MS));
      return again(request, detail, flow);
    }
    // e.g. email_taken: the address belongs to another account (no merge by email).
    return failed(request, detail ?? `api_${me.status}`, flow);
  }
  const { personId } = MeResponseSchema.parse(await me.json());

  // Replace any session this browser had before.
  const previous = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (previous) await endSession(previous);

  const session = await createSession({
    personId,
    accessToken: tokens.access_token,
    idToken: tokens.id_token ?? null,
    refreshToken: tokens.refresh_token ?? null,
    expiresAt: Date.now() + (tokens.expiresIn() ?? 60) * 1000,
    idpSessionId:
      typeof tokens.claims()?.sid === "string" ? (tokens.claims()!.sid as string) : null,
    devAuth: false,
    device: describeDevice(request.headers.get("user-agent")),
  });
  const response = NextResponse.redirect(siteUrl(flow.returnTo), 303);
  setSessionCookies(response, session);
  return forget(request, response);
}
