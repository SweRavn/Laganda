// SPDX-License-Identifier: AGPL-3.0-only
// Uploading a sponsor's logo (P3.12), for a light or a dark background: as the
// club's own logo (look/[picture]); the worker checks, scans and resizes it.

import { isUuid } from "@laganda/shared";
import type { NextRequest, NextResponse } from "next/server";

import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../../../../server/http.ts";
import { apiCaller, storePicture } from "../../../../../../../server/picture-upload.ts";
import { freshSession, loadSession } from "../../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string; sponsorId: string }> },
): Promise<NextResponse> {
  const { clubId, sponsorId } = await params;
  if (!isUuid(clubId) || !isUuid(sponsorId)) return problem("not-found");
  const back = `/clubs/${clubId}/sponsors/${sponsorId}`;
  const login = `/login?returnTo=${encodeURIComponent(back)}`;
  const background = request.nextUrl.searchParams.get("background") === "dark" ? "dark" : "light";
  const form = await request.formData();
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
  const stored = await storePicture(
    apiCaller(request, session.record, `/api/v1/clubs/${clubId}`),
    `/sponsors/${sponsorId}/logo`,
    form.get("file"),
    { start: { background }, uploadedInBody: true },
  );
  return redirectTo(
    "id" in stored ? `${back}#logo` : `${back}?error=${encodeURIComponent(stored.error)}#logo`,
  );
}
