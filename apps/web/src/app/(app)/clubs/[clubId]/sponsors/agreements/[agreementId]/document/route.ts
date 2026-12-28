// SPDX-License-Identifier: AGPL-3.0-only
// The signed agreement with a sponsor (P3.12): opening it through a link the
// API signs, and uploading it. The file is never in the archive's lists.

import { DOCUMENT_MAX_BYTES, documentContentType, isUuid } from "@laganda/shared";
import type { NextRequest, NextResponse } from "next/server";

import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../../../../../server/http.ts";
import { apiCaller } from "../../../../../../../../server/picture-upload.ts";
import { safeReturnTo } from "../../../../../../../../server/return-to.ts";
import { freshSession, loadSession } from "../../../../../../../../server/sessions.ts";
import { sendToSignedFile } from "../../../../../../../../server/signed-file.ts";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ clubId: string; agreementId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { clubId, agreementId } = await params;
  if (!isUuid(clubId) || !isUuid(agreementId)) return problem("not-found");
  return sendToSignedFile(
    request,
    `/api/v1/clubs/${clubId}/sponsor-agreements/${agreementId}/document`,
    `/clubs/${clubId}/sponsors`,
  );
}

export async function POST(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { clubId, agreementId } = await params;
  if (!isUuid(clubId) || !isUuid(agreementId)) return problem("not-found");
  const form = await request.formData();
  const back = safeReturnTo(formText(form, "back"), `/clubs/${clubId}/sponsors`);
  const login = `/login?returnTo=${encodeURIComponent(back)}`;
  const fail = (code: string) =>
    redirectTo(`${back}${back.includes("?") ? "&" : "?"}error=${encodeURIComponent(code)}`);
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
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("invalid_input");
  if (file.size > DOCUMENT_MAX_BYTES) return fail("document_too_large");
  const contentType = documentContentType(file.name);
  if (!contentType) return fail("document_type_not_allowed");
  const call = apiCaller(
    request,
    session.record,
    `/api/v1/clubs/${clubId}/sponsor-agreements/${agreementId}/document`,
  );
  const start = await call("POST", "", { fileName: file.name.slice(0, 200), size: file.size });
  const { documentId, versionId, uploadUrl } = (start.json ?? {}) as Record<string, unknown>;
  if (!start.ok || typeof uploadUrl !== "string") return fail(start.code);
  // The storage unreachable is a failed upload, never an error page.
  const put = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "content-type": contentType },
    body: Buffer.from(await file.arrayBuffer()),
  }).catch(() => null);
  await put?.body?.cancel();
  if (!put?.ok) return fail("document_upload_failed");
  const uploaded = await call("POST", "/uploaded", { documentId, versionId });
  return uploaded.ok ? redirectTo(back) : fail(uploaded.code);
}
