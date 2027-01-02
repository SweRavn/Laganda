// SPDX-License-Identifier: AGPL-3.0-only
// POST /news/menu: what the menu beside the bell shows (P3.49, ADR 0112),
// fetched when it is opened. A POST, because opening it marks the news as
// seen. Without JavaScript the icon leads to /news, which does the same.

import { type NextRequest, NextResponse } from "next/server";

import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../server/cookies.ts";
import { checkCsrf, CSRF_HEADER } from "../../../../server/csrf.ts";
import { problem, siteOrigin } from "../../../../server/http.ts";
import { shownNews } from "../../../../server/news.ts";
import { loadSession } from "../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) return problem("unauthenticated");
  if (
    !checkCsrf({
      method: "POST",
      origin: request.headers.get("origin"),
      expectedOrigin: siteOrigin(),
      submitted: request.headers.get(CSRF_HEADER),
      cookie: request.cookies.get(CSRF_COOKIE)?.value ?? null,
      session: loaded.record.csrf,
    })
  ) {
    return problem("forbidden", "csrf");
  }
  return NextResponse.json(await shownNews(), {
    headers: { "cache-control": "private, no-store" },
  });
}
