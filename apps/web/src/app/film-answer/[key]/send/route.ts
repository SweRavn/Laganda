// SPDX-License-Identifier: AGPL-3.0-only
// Yes or no on another club's link (P4.1 part A). No session: the random key is
// for one match. Only the page's own form is accepted.
import { AnswerPublicFilmAgreementSchema } from "@laganda/shared";

import { apiFetch } from "../../../../server/api.ts";
import { isFilmKey } from "../../../../server/film-public.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../server/http.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ key: string }> },
): Promise<Response> {
  if (request.headers.get("origin") !== siteOrigin()) return problem("forbidden", "csrf");
  const { key } = await params;
  if (!isFilmKey(key)) return problem("not-found");
  const form = await request.formData();
  const input = AnswerPublicFilmAgreementSchema.safeParse({
    answer: formText(form, "answer"),
    name: formText(form, "name"),
    role: formText(form, "role"),
  });
  const back = (error?: string) =>
    redirectTo(`/film-answer/${key}${error ? `?error=${error}` : ""}`);
  if (!input.success) return back("invalid");
  const res = await apiFetch(`/api/v1/public/film-agreements/${key}`, null, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input.data),
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  await res.arrayBuffer();
  return back(res.ok ? undefined : "failed");
}
