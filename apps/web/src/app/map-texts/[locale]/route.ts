// SPDX-License-Identifier: AGPL-3.0-only
// Which map file is served, and the map's words in one language (P3.30): the
// same for everyone, asked for when a map is opened.
import { localeOf } from "@laganda/i18n";
import { NextResponse } from "next/server";

import type { MapAnswer } from "../../../components/map/types.ts";
import { problem } from "../../../server/http.ts";
import { getCurrentMap } from "../../../server/installation.ts";
import { mapTexts } from "../../../server/map-texts.ts";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ locale: string }> },
): Promise<NextResponse> {
  const locale = localeOf((await params).locale);
  const map = locale && (await getCurrentMap())?.map;
  if (!map) return problem("not-found");
  const answer: MapAnswer = { path: map.path, words: await mapTexts(locale) };
  return NextResponse.json(answer, {
    // A new file, or a new version of the site, is used at once.
    headers: { "cache-control": "no-cache" },
  });
}
