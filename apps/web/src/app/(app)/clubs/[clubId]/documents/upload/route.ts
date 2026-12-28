// SPDX-License-Identifier: AGPL-3.0-only
// Uploading to the file archive (P2.2, ADR 0049): the form posts the file
// here (session and CSRF checked, at most 25 MB) with its target: a folder
// (a new file), a file (a new version), an activity's or event's notice, or
// a voucher's receipt or a work's sheet music (P3.5, P3.23: a new file in the
// chosen folder, then attached to the voucher or the work). A group's files,
// one or several, go into the chosen folder or onto the group itself (ADR
// 0094: the API makes its folder).
// The server starts the upload in the API, puts the file to the pre-signed
// link and tells the API it is uploaded; the worker then scans it. The
// browser never talks to the storage, so the pages work without client
// JavaScript. Failures go back with the problem's detail code.

import { DOCUMENT_MAX_BYTES, documentContentType, isUuid } from "@laganda/shared";
import { type NextRequest, type NextResponse } from "next/server";

import { apiFetch } from "../../../../../../server/api.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../../../server/http.ts";
import { safeReturnTo } from "../../../../../../server/return-to.ts";
import { freshSession, loadSession } from "../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

const codeOf = (body: unknown, status: number): string => {
  const detail = (body as { detail?: unknown } | null)?.detail;
  const type = (body as { type?: string } | null)?.type ?? "";
  if (status === 403 && type.endsWith("#mfa-required")) return "mfa_required";
  return typeof detail === "string" && /^[a-z_]+$/.test(detail) ? detail : "failed";
};

const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;

/** Files sent at once to a group's page: the web server holds them while it sends them on. */
const FILES_MAX = 20;
const FILES_MAX_BYTES = 100 * 1024 * 1024;

type Session = Parameters<typeof apiFetch>[1];

/** One file to the storage and told of: the document's ID, or the code of what went wrong. */
async function sendFile(
  path: string,
  clubId: string,
  file: File,
  options: { name: string; notify: boolean; session: Session; forwardedFor: string | null },
): Promise<{ documentId: string } | { code: string }> {
  const { name, notify, session, forwardedFor } = options;
  if (file.size === 0) return { code: "invalid_input" };
  if (file.size > DOCUMENT_MAX_BYTES) return { code: "document_too_large" };
  const contentType = documentContentType(file.name);
  if (!contentType) return { code: "document_type_not_allowed" };
  const started = await apiFetch(path, session, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      fileName: file.name.slice(0, 200),
      size: file.size,
      ...(name ? { name } : {}),
      ...(notify ? { notify: true } : {}),
    }),
    forwardedFor,
  });
  const body = (await started.json().catch(() => null)) as {
    documentId?: unknown;
    versionId?: unknown;
    uploadUrl?: unknown;
  } | null;
  const { documentId, versionId, uploadUrl } = body ?? {};
  if (
    !started.ok ||
    typeof documentId !== "string" ||
    typeof versionId !== "string" ||
    typeof uploadUrl !== "string"
  ) {
    return { code: codeOf(body, started.status) };
  }
  // The storage unreachable is a failed upload, never an error page.
  const put = await fetch(uploadUrl, {
    method: "PUT",
    // fetch sends the buffer's length as content-length (signed in the link).
    headers: { "content-type": contentType },
    body: Buffer.from(await file.arrayBuffer()),
  }).catch(() => null);
  await put?.body?.cancel();
  if (!put?.ok) return { code: "document_upload_failed" };
  const uploaded = await apiFetch(
    `/api/v1/clubs/${clubId}/documents/${documentId}/versions/${versionId}/uploaded`,
    session,
    { method: "POST", forwardedFor },
  );
  if (!uploaded.ok) {
    return { code: codeOf(await uploaded.json().catch(() => null), uploaded.status) };
  }
  return { documentId };
}

/** Where the upload starts in the API, per target. */
function startPath(clubId: string, target: string, targetId: string): string | null {
  switch (target) {
    case "folder":
      return `/api/v1/clubs/${clubId}/folders/${targetId}/uploads`;
    case "document":
      return `/api/v1/clubs/${clubId}/documents/${targetId}/versions`;
    case "activity":
      return `/api/v1/activities/${targetId}/attachments/uploads`;
    case "event":
      return `/api/v1/events/${targetId}/attachments/uploads`;
    default:
      return null;
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string }> },
): Promise<NextResponse> {
  const { clubId } = await params;
  if (!isUuid(clubId)) return problem("not-found");
  const form = await request.formData();
  const back = safeReturnTo(formText(form, "back"), `/clubs/${clubId}/documents`);
  const fail = (code: string) => redirectTo(withParam(back, "error", code));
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
  const targetId = formText(form, "targetId");
  const target = formText(form, "target");
  const forwardedFor = request.headers.get("x-forwarded-for");
  // A receipt and sheet music go into a folder of the archive first (the folder's access applies).
  let folderId = formText(form, "folderId");
  const voucherId = target === "voucher" && isUuid(targetId) ? targetId : null;
  const groupId = formText(form, "groupId");
  const work =
    target === "work" && isUuid(targetId) && isUuid(groupId)
      ? {
          path: `/api/v1/groups/${groupId}/works/${targetId}`,
          documentIds: form.getAll("documentId").filter((d) => typeof d === "string" && isUuid(d)),
        }
      : null;
  // A group's own files (its "Files" page): on the group, or into the folder chosen there.
  const group = target === "group" && isUuid(targetId) ? targetId : null;
  const firstFolder = folderId === "new" && work ? groupId : null;
  let path =
    voucherId || work || group
      ? isUuid(folderId)
        ? startPath(clubId, "folder", folderId)
        : group
          ? `/api/v1/groups/${group}/files`
          : null
      : isUuid(targetId)
        ? startPath(clubId, target, targetId)
        : null;
  const files = form.getAll("file").filter((f): f is File => f instanceof File && f.name !== "");
  const [file] = files;
  if ((!path && !firstFolder) || !file) return fail("invalid_input");
  const options = {
    name: formText(form, "name").slice(0, 200),
    notify: formText(form, "notify") === "true",
    session: session.record,
    forwardedFor,
  };
  if (group && path) {
    // One after the other: each takes its place in the club's storage. One that
    // cannot be sent does not stop the others.
    const total = files.reduce((sum, f) => sum + f.size, 0);
    if (files.length > FILES_MAX || total > FILES_MAX_BYTES) return fail("documents_too_many");
    let sent = 0;
    let error: string | null = null;
    for (const one of files) {
      const result = await sendFile(path, clubId, one, {
        ...options,
        name: files.length === 1 ? options.name : "",
      });
      if ("code" in result) error ??= result.code;
      else sent++;
    }
    const to = isUuid(folderId) ? `/clubs/${clubId}/folders/${folderId}` : back;
    const done = sent > 0 ? withParam(to, "uploaded", String(sent)) : to;
    if (error === null) return redirectTo(done);
    return redirectTo(withParam(withParam(done, "of", String(files.length)), "error", error));
  }
  // Refused before a folder is made for it.
  if (file.size === 0) return fail("invalid_input");
  if (file.size > DOCUMENT_MAX_BYTES) return fail("document_too_large");
  if (!documentContentType(file.name)) return fail("document_type_not_allowed");
  if (firstFolder) {
    // Made with its first file, for the group to read.
    const made = await apiFetch(
      `/api/v1/clubs/${clubId}/groups/${firstFolder}/folders`,
      session.record,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: formText(form, "folderName").slice(0, 100) }),
        forwardedFor,
      },
    );
    const folder = (await made.json().catch(() => null)) as { id?: unknown } | null;
    if (!made.ok || typeof folder?.id !== "string") return fail(codeOf(folder, made.status));
    folderId = folder.id;
    path = startPath(clubId, "folder", folderId);
  }
  if (!path) return fail("invalid_input");

  const result = await sendFile(path, clubId, file, options);
  if ("code" in result) return fail(result.code);
  const { documentId } = result;
  if (voucherId) {
    const attached = await apiFetch(
      `/api/v1/clubs/${clubId}/accounting/vouchers/${voucherId}/attachments`,
      session.record,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ documentId }),
        forwardedFor,
      },
    );
    if (!attached.ok) {
      return fail(codeOf(await attached.json().catch(() => null), attached.status));
    }
  }
  if (work) {
    const attached = await apiFetch(work.path, session.record, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ documentIds: [...work.documentIds, documentId] }),
      forwardedFor,
    });
    if (!attached.ok) {
      return fail(codeOf(await attached.json().catch(() => null), attached.status));
    }
  }
  return redirectTo(withParam(back, "uploaded", "1"));
}
