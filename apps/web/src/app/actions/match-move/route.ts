// SPDX-License-Identifier: AGPL-3.0-only
// Asking other teams for another match time (P3.42 part D), and a new link for
// a team outside: the API answers with links once. As an invitation's link,
// they reach the page in a short-lived cookie for that page, never in a URL.
// The form's other buttons (search, one more row, what is in the way) store
// nothing: it comes back as it was typed, so that all of it works without
// JavaScript.

import { isUuid, type MatchMoveStatus } from "@laganda/shared";
import { type NextRequest, NextResponse } from "next/server";

import { apiFetch } from "../../../server/api.ts";
import { CSRF_COOKIE, MATCH_MOVE_LINKS_COOKIE, SESSION_COOKIE } from "../../../server/cookies.ts";
import { checkCsrf } from "../../../server/csrf.ts";
import { clearFormDraft, saveFormDraft } from "../../../server/form-drafts.ts";
import {
  ENHANCED_HEADER,
  formText,
  problem,
  redirectTo as redirectToPage,
  siteOrigin,
} from "../../../server/http.ts";
import { ASK_FORM, askOf, fieldsOf, rowsOf } from "../../../server/match-move-form.ts";
import { problemCode } from "../../../server/problem-code.ts";
import { freshSession, loadSession } from "../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const enhanced = request.headers.get(ENHANCED_HEADER) === "1";
  const redirectTo = (path: string) =>
    enhanced
      ? NextResponse.json({ redirect: path }, { headers: { "cache-control": "no-store" } })
      : redirectToPage(path);
  const form = await request.formData();
  const activityId = formText(form, "activityId");
  if (!isUuid(activityId)) return problem("not-found");
  const page = `/activities/${activityId}/move`;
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

  const moveId = formText(form, "moveId");
  const askId = formText(form, "askId");
  const newLink = isUuid(moveId) && isUuid(askId);
  let path = `/api/v1/activities/${activityId}/move`;
  let body: unknown;
  if (newLink) {
    path = `/api/v1/activities/${activityId}/moves/${moveId}/teams/${askId}/link`;
  } else {
    const fields = fieldsOf(form);
    const button = fields.get("do");
    if (button !== "ask") {
      if (button === "timerows" || button === "linkrows") {
        const first = Number(fields.get(button)) || 1;
        form.set(button, String(first + 1));
        form.set(button, String(rowsOf(fieldsOf(form), button, 1)));
      }
      await saveFormDraft(session.id, ASK_FORM, form);
      return redirectTo(`${page}?draft=1${button === "search" ? "#teams" : "#times"}`);
    }
    const input = askOf(fields, fields.get("timeZone"));
    if ("invalid" in input) {
      await saveFormDraft(session.id, ASK_FORM, form);
      const wrong = Object.entries(input.fields ?? {}).map(([name, code]) => `${name}:${code}`);
      const query = new URLSearchParams({
        error: input.invalid,
        invalid: ASK_FORM,
        fields: wrong.join(";"),
      });
      return redirectTo(`${page}?${query.toString()}`);
    }
    body = input;
  }
  const res = await apiFetch(path, session.record, {
    method: "POST",
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  const answer = (await res.json().catch(() => null)) as MatchMoveStatus | null;
  if (!res.ok || !answer?.move) {
    if (!newLink) await saveFormDraft(session.id, ASK_FORM, form);
    const code = res.status === 429 ? "rate_limited" : problemCode(res.status, answer);
    return redirectTo(`${page}?error=${code}`);
  }
  if (!newLink) await clearFormDraft(session.id, ASK_FORM);
  const links = Object.fromEntries(
    answer.move.teams.flatMap((team) => (team.link ? [[team.id, team.link]] : [])),
  );
  const response = redirectTo(`${page}?created=1`);
  if (Object.keys(links).length > 0) {
    response.cookies.set(MATCH_MOVE_LINKS_COOKIE, JSON.stringify(links), {
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      path: page,
      maxAge: 300,
    });
  }
  return response;
}
