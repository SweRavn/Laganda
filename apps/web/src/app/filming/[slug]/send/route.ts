// SPDX-License-Identifier: AGPL-3.0-only
// The form on the page behind the sign (P4.1 part A).
import { sendFilmRemoval } from "../../../../server/film-removal.ts";
import { problem } from "../../../../server/http.ts";
import { isSlug } from "../../../../server/public-pages.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  return isSlug(slug)
    ? sendFilmRemoval(request, `/filming/${slug}`, { club: slug })
    : problem("not-found");
}
