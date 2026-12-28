// SPDX-License-Identifier: AGPL-3.0-only
// The other club wants the match's films away (P4.1 part A): its link's key
// goes with the request, so that they are hidden at once.
import { isFilmKey } from "../../../../server/film-public.ts";
import { sendFilmRemoval } from "../../../../server/film-removal.ts";
import { problem } from "../../../../server/http.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ key: string }> },
): Promise<Response> {
  const { key } = await params;
  return isFilmKey(key)
    ? sendFilmRemoval(request, `/film-answer/${key}`, { key })
    : problem("not-found");
}
