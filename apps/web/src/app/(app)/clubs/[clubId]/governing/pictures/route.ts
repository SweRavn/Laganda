// SPDX-License-Identifier: AGPL-3.0-only
// A picture for a governing document's text or a meeting's minutes (P3.28
// part C, ADR 0088): the text editor posts the image here and gets its ID for
// the text. `?activityId=` or `?eventId=`: for that meeting; else for a
// document. The text has it when it is saved with it. Session and CSRF
// checked; at most 10 MB.

import { isUuid } from "@laganda/shared";
import { type NextRequest, NextResponse } from "next/server";

import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../../server/csrf.ts";
import { formText, problem, siteOrigin } from "../../../../../../server/http.ts";
import { apiCaller, storePicture } from "../../../../../../server/picture-upload.ts";
import { freshSession, loadSession } from "../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string }> },
): Promise<NextResponse> {
  const { clubId } = await params;
  const of = (name: string) => request.nextUrl.searchParams.get(name);
  const [activityId, eventId] = [of("activityId"), of("eventId")];
  if ([clubId, activityId, eventId].some((id) => id !== null && !isUuid(id)))
    return problem("not-found");
  const form = await request.formData();
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) return problem("unauthenticated");
  if (
    !checkCsrf({
      method: "POST",
      origin: request.headers.get("origin"),
      expectedOrigin: siteOrigin(),
      submitted: formText(form, "csrf"),
      cookie: request.cookies.get(CSRF_COOKIE)?.value ?? null,
      session: loaded.record.csrf,
    })
  )
    return problem("forbidden", "csrf");
  const session = await freshSession(loaded);
  if (!session) return problem("unauthenticated");
  const documents = `/clubs/${clubId}/document-pictures`;
  const stored = await storePicture(
    apiCaller(request, session.record, "/api/v1"),
    activityId
      ? `/activities/${activityId}/agenda/pictures`
      : eventId
        ? `/events/${eventId}/agenda/pictures`
        : documents,
    form.get("file"),
    { uploads: documents },
  );
  return NextResponse.json("id" in stored ? { pictureId: stored.id } : { error: stored.error }, {
    status: "id" in stored ? 201 : 422,
    headers: { "cache-control": "no-store" },
  });
}
