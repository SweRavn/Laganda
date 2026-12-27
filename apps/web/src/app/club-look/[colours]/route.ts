// SPDX-License-Identifier: AGPL-3.0-only
// The style sheet with a club's colours for its members' pages, and its mark
// as a picture (P3.32, server/club-look.ts).
import { lookStylesheet, markFile } from "../../../server/club-look.ts";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ colours: string }> },
): Promise<Response> {
  const name = (await params).colours;
  const css = lookStylesheet(name);
  const body = css ?? markFile(name);
  if (!body) return new Response(null, { status: 404 });
  return new Response(body, {
    headers: {
      "content-type": css ? "text/css; charset=utf-8" : "image/svg+xml",
      // The address is the content: a day is short enough to change the rules here.
      "cache-control": "public, max-age=86400",
    },
  });
}
