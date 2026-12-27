// SPDX-License-Identifier: AGPL-3.0-only
// The text for the authority, or for the people affected by a personal data
// breach (P3.31 part C, ADR 0091): a form POST (CSRF checked) asks the API,
// which needs a second factor and records the download. The text is passed on
// and never stored; failures go back with the problem's code.
import { BREACH_LETTERS, isUuid } from "@laganda/shared";
import { type NextRequest, NextResponse } from "next/server";

import { apiFetch } from "../../../../../../../../../server/api.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../../../../../server/csrf.ts";
import {
  formText,
  problem,
  redirectTo,
  siteOrigin,
} from "../../../../../../../../../server/http.ts";
import { problemCode } from "../../../../../../../../../server/problem-code.ts";
import { freshSession, loadSession } from "../../../../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string; breachId: string; letter: string }> },
): Promise<NextResponse> {
  const { clubId, breachId, letter: name } = await params;
  const letter = BREACH_LETTERS.find((l) => l === name);
  if (!isUuid(clubId) || !isUuid(breachId) || !letter) return problem("not-found");
  const form = await request.formData();
  const back = `/clubs/${clubId}/data-protection/breaches/${breachId}`;
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) return redirectTo(`/login?returnTo=${encodeURIComponent(back)}`);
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
  if (!session) return redirectTo(`/login?returnTo=${encodeURIComponent(back)}`);
  const res = await apiFetch(
    `/api/v1/clubs/${clubId}/privacy/breaches/${breachId}/letters/${letter}`,
    session.record,
    { forwardedFor: request.headers.get("x-forwarded-for") },
  );
  if (!res.ok) {
    const code = problemCode(res.status, await res.json().catch(() => null));
    return redirectTo(`${back}?error=${code}`);
  }
  const file = /filename="([a-z]+-\w+\.txt)"/.exec(
    res.headers.get("content-disposition") ?? "",
  )?.[1];
  return new NextResponse(await res.text(), {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="${file ?? `${letter}.txt`}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
