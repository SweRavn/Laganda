// SPDX-License-Identifier: AGPL-3.0-only
// The answer on a link about another match time (P3.42 part D). No session:
// the random key is for one team and one request. Only the page's own form is
// accepted.
import { AnswerPublicMatchMoveSchema } from "@laganda/shared";

import { apiFetch } from "../../../../server/api.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../server/http.ts";
import { answersOf } from "../../../../server/match-move-actions.ts";
import { isMatchMoveKey } from "../../../../server/match-move-public.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ key: string }> },
): Promise<Response> {
  if (request.headers.get("origin") !== siteOrigin()) return problem("forbidden", "csrf");
  const { key } = await params;
  if (!isMatchMoveKey(key)) return problem("not-found");
  const form = await request.formData();
  const input = AnswerPublicMatchMoveSchema.safeParse({
    answers: answersOf(form),
    name: formText(form, "name"),
    role: formText(form, "role"),
  });
  const back = (query: string) => redirectTo(`/match-move/${key}?${query}`);
  if (!input.success) return back("error=invalid");
  const res = await apiFetch(`/api/v1/public/match-moves/${key}`, null, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input.data),
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  await res.arrayBuffer();
  return back(res.ok ? "sent=1" : "error=failed");
}
