// SPDX-License-Identifier: AGPL-3.0-only
// A copy of a plan to take along (P3.41), as a text file in the page's
// language: the API writes it, and nothing is kept on the way.
import { isUuid } from "@laganda/shared";
import { type NextRequest, NextResponse } from "next/server";
import { getLocale } from "next-intl/server";

import { apiFetch } from "../../../../../server/api.ts";
import { SESSION_COOKIE } from "../../../../../server/cookies.ts";
import { redirectTo } from "../../../../../server/http.ts";
import { freshSession, loadSession } from "../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ planId: string }> },
): Promise<NextResponse> {
  const { planId } = await params;
  if (!isUuid(planId)) return redirectTo("/");
  const back = `/development-plans/${planId}`;
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  const session = loaded ? await freshSession(loaded) : null;
  if (!session) return redirectTo(`/login?returnTo=${encodeURIComponent(back)}`);
  const res = await apiFetch(`/api/v1/development-plans/${planId}/download`, session.record, {
    headers: { "accept-language": await getLocale() },
    onBehalfOf: session.record.viewingAs ?? null,
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  if (!res.ok) return redirectTo(`${back}?error=failed`);
  return new NextResponse(await res.text(), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="plan-${planId}.txt"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
