// SPDX-License-Identifier: AGPL-3.0-only
// A link for the other club to answer whether the match may be filmed (P4.1):
// the API returns it once. As an invitation's link, it reaches the page in a
// short-lived cookie for that page, never in a URL.

import { isUuid } from "@laganda/shared";
import { type NextRequest, type NextResponse } from "next/server";

import { apiFetch } from "../../../server/api.ts";
import { CSRF_COOKIE, FILM_LINK_COOKIE, SESSION_COOKIE } from "../../../server/cookies.ts";
import { checkCsrf } from "../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../server/http.ts";
import { problemCode } from "../../../server/problem-code.ts";
import { freshSession, loadSession } from "../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const form = await request.formData();
  const activityId = formText(form, "activityId");
  if (!isUuid(activityId)) return problem("not-found");
  const page = `/activities/${activityId}/films`;
  const login = `/login?returnTo=${encodeURIComponent(page)}`;
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) return redirectTo(login);
  if (
    !checkCsrf({
      method: "POST",
      origin: request.headers.get("origin"),
      expectedOrigin: siteOrigin(),
      submitted: formText(form, "csrf"),
      cookie: request.cookies.get(CSRF_COOKIE)?.value ?? null,
      session: loaded.record.csrf,
    })
  ) {
    return problem("forbidden", "csrf");
  }
  const session = await freshSession(loaded);
  if (!session) return redirectTo(login);
  const res = await apiFetch(`/api/v1/activities/${activityId}/film-agreement`, session.record, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ team: null }),
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  const body = (await res.json().catch(() => null)) as { link?: unknown } | null;
  if (!res.ok || typeof body?.link !== "string") {
    return redirectTo(`${page}?error=${problemCode(res.status, body)}`);
  }
  const response = redirectTo(`${page}?created=1`);
  response.cookies.set(FILM_LINK_COOKIE, body.link, {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: page,
    maxAge: 300,
  });
  return response;
}
