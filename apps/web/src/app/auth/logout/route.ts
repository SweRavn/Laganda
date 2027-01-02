// SPDX-License-Identifier: AGPL-3.0-only
// Logout (POST with the CSRF token): removes the session in Valkey, revokes
// the refresh token and ends the Zitadel session via its end-session page.

import { type NextRequest, NextResponse } from "next/server";

import { webConfig } from "../../../server/config.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../server/cookies.ts";
import { checkCsrf } from "../../../server/csrf.ts";
import {
  clearSessionCookies,
  formText,
  problem,
  redirectTo,
  siteOrigin,
  siteUrl,
} from "../../../server/http.ts";
import { loginPagePath } from "../../../server/login-flow.ts";
import { client, oidcClient } from "../../../server/oidc.ts";
import { endSession, loadSession } from "../../../server/sessions.ts";
import { isValkeyUnavailable, UNAVAILABLE_PATH } from "../../../server/valkey.ts";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  let session;
  try {
    session = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  } catch (error) {
    if (!isValkeyUnavailable(error)) throw error;
    return redirectTo(UNAVAILABLE_PATH);
  }
  const form = await request.formData();
  if (
    session &&
    !checkCsrf({
      method: "POST",
      origin: request.headers.get("origin"),
      expectedOrigin: siteOrigin(),
      submitted: formText(form, "csrf") || request.headers.get("x-csrf-token"),
      cookie: request.cookies.get(CSRF_COOKIE)?.value ?? null,
      session: session.record.csrf,
    })
  ) {
    // A page from before the last login, in another tab: said on our login page,
    // with the way on. Another site gets a plain refusal.
    return request.headers.get("origin") === siteOrigin()
      ? redirectTo(loginPagePath({ error: "logout" }))
      : problem("forbidden", "csrf");
  }

  let target = siteUrl("/");
  if (session) {
    await endSession(session);
    if (!session.record.devAuth && session.record.idToken && webConfig().AUTH_ISSUER) {
      try {
        target = client
          .buildEndSessionUrl(await oidcClient(), {
            id_token_hint: session.record.idToken,
            post_logout_redirect_uri: siteUrl("/"),
          })
          .toString();
      } catch {
        // No end-session endpoint: the local logout is done.
      }
    }
  }
  const response = NextResponse.redirect(target, 303);
  clearSessionCookies(response);
  return response;
}
