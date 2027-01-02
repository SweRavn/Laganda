// SPDX-License-Identifier: AGPL-3.0-only
// Where Zitadel's pages lead when no login is waiting (defaultRedirectUri in
// infra/zitadel/laganda.json): back to our page about the second factor when
// that is what was being done. Otherwise home, or, for whoever is not logged in
// here (a new password chosen in another browser than the one that asked), to
// our login page, which says that it is done.
import type { NextRequest, NextResponse } from "next/server";

import { SECOND_FACTOR_COOKIE, SESSION_COOKIE } from "../../../../server/cookies.ts";
import { redirectTo } from "../../../../server/http.ts";
import { loginPagePath } from "../../../../server/login-flow.ts";
import { safeReturnTo } from "../../../../server/return-to.ts";
import { secondFactorPage } from "../../../../server/second-factor.ts";
import { loadSession } from "../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const returnTo = request.cookies.get(SECOND_FACTOR_COOKIE)?.value;
  if (returnTo === undefined) {
    const session = await loadSession(request.cookies.get(SESSION_COOKIE)?.value).catch(() => null);
    return redirectTo(session ? "/" : loginPagePath({ notice: "done" }));
  }
  const response = redirectTo(secondFactorPage(safeReturnTo(returnTo, "/me/profile")));
  response.cookies.delete({ name: SECOND_FACTOR_COOKIE, path: "/", secure: true });
  return response;
}
