// SPDX-License-Identifier: AGPL-3.0-only
// Sends a request to have a film taken down on (P4.1 part A). As the form for
// questions about personal data: no cookie, no script, so the API is told that
// the browser cannot solve a challenge and is stricter. What was written is
// never in the answer's address.
import { CreateFilmRemovalSchema, FilmRemovalReceiptSchema } from "@laganda/shared";

import { apiFetch } from "./api.ts";
import { formText, problem, redirectTo, siteOrigin } from "./http.ts";

/** `page`: where the form is. `about`: the club's address, or the other club's key. */
export async function sendFilmRemoval(
  request: Request,
  page: string,
  about: { club: string } | { key: string },
): Promise<Response> {
  if (request.headers.get("origin") !== siteOrigin()) return problem("forbidden", "csrf");
  const form = await request.formData();
  const back = (answer: string) => redirectTo(`${page}?${answer}#remove`);
  const input = CreateFilmRemovalSchema.safeParse({
    ...about,
    about: formText(form, "about").trim() || null,
    contact: formText(form, "contact"),
  });
  if (!input.success) return back("answer=invalid");
  const res = await apiFetch("/api/v1/public/film-removals", null, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input.data),
    forwardedFor: request.headers.get("x-forwarded-for"),
    challenge: "unavailable",
  });
  if (res.ok) {
    return back(`reference=${FilmRemovalReceiptSchema.parse(await res.json()).reference}`);
  }
  await res.arrayBuffer();
  return back(`answer=${res.status === 429 ? "many" : "failed"}`);
}
